// SPDX-License-Identifier: AGPL-3.0-only
// #2629 · 开发环境专用。现货多方询价参考 Talos 公开的 Spot block trading 案例（2026-12-29）。
// https://www.talos.com/insights/why-rfq-is-essential-in-institutional-crypto-markets
// 数量、时限、价格、可用做市商及择优限制均为本地实验条件，不是任何交易场所的协议。
import type { Order } from '@katanaview/ledger'
import { replay, verifyReceipt, type Receipt } from './gateway.ts'

export type RfqSymbol = 'BTC/USD' | 'ETH/USD'
export type RfqSide = 'buy' | 'sell'

export type RfqAction =
  | { type: 'read' }
  | { type: 'request'; symbol: RfqSymbol; side: RfqSide; qty: number; providers: string[]; ttlMs?: number }
  | { type: 'select' | 'execute'; request: string; quote: string }
  | { type: 'refresh' | 'cancel' | 'reconcile'; request: string }
  | { type: 'lock'; locked: boolean }
  | { type: 'advance'; ms: number }

export type RfqQuote = {
  id: string
  provider: string
  version: number
  bid: number
  ask: number
  qty: number
  expiresAt: number
  reason?: string
}

export type RfqFill = {
  id: string
  order: string
  price: number
  qty: number
  provider: string
  quote: string
  settlement: 'pending'
  at: number
}

export type RfqRequest = {
  id: string
  symbol: RfqSymbol
  qty: number
  side: RfqSide
  providers: string[]
  createdAt: number
  ttlMs: number
  quotes: RfqQuote[]
  selected?: string
  status: 'open' | 'selected' | 'pending' | 'filled' | 'expired' | 'cancelled'
  fill?: RfqFill
}

export type RfqEvent = {
  kind:
    | 'request'
    | 'delivery'
    | 'quote'
    | 'compare'
    | 'select'
    | 'execute'
    | 'submit'
    | 'fill'
    | 'audit'
    | 'handoff'
    | 'cancel'
    | 'refresh'
    | 'unknown'
    | 'lock'
  at: number
  request: string
  provider?: string
  quote?: string
  fill?: string
  [key: string]: string | number | boolean | undefined
}

export type RfqState = { now: number; requests: RfqRequest[]; events: RfqEvent[]; locked: boolean }
export type RfqDesk = { read(): RfqState; dispatch(action: RfqAction): Promise<RfqState>; close(): void }
export type RfqOptions = {
  now?: () => number
  checkpoint?: (point: 'selected' | 'pending' | 'sent' | 'submitted' | 'filled', request: RfqRequest) => void
  initial?: RfqState
}

type RfqStorage = {
  offset: number
  receipt(request: string): Receipt | undefined
  save(next: RfqState, offset: number, events: RfqEvent[], receipt?: Receipt): void
  close(): void
}

const messages = {
  quantity: /*i18n*/ { id: 'service.rfq.quantity', message: '数量不足' },
  expired: /*i18n*/ { id: 'service.rfq.expired', message: '已过期' },
  changed: /*i18n*/ { id: 'service.rfq.changed', message: '已更新' },
  cancelled: /*i18n*/ { id: 'service.rfq.cancelled', message: '已撤销' },
}

// 固定价差制造买卖方向相反的最优报价，容量 1 与 100 用于验收部分可报与整量可报。
const desks: Record<string, { bid: number; ask: number; capacity: number }> = {
  A: { bid: -2, ask: 6, capacity: 100 },
  B: { bid: -4, ask: 2, capacity: 100 },
  C: { bid: -6, ask: 8, capacity: 1 },
}

function requestOf(s: RfqState, id: string) {
  const r = s.requests.find((item) => item.id === id)
  if (!r) throw new Error('找不到该询价')
  return r
}

/** 模拟接收端只看到自己的询价条件。按应答方返回双边价格和实际可报数量。 */
function respond(message: {
  provider: string
  version: number
  symbol: RfqSymbol
  request: string
  qty: number
  side: RfqSide
  at: number
  expiresAt: number
}) {
  const { provider, request, version, symbol, expiresAt } = message
  const terms = desks[provider]
  const mid = (symbol === 'BTC/USD' ? 100000 : 3000) + version - 1
  const qty = Math.min(message.qty, terms.capacity)
  const q: RfqQuote = {
    id: request + '-' + provider + '-v' + version,
    provider,
    version,
    bid: mid + terms.bid,
    ask: mid + terms.ask,
    qty,
    expiresAt,
    ...(qty < message.qty ? { reason: messages.quantity.message } : {}),
  }
  return { delivery: { kind: 'delivery' as const, ...message }, q }
}

function collect(s: RfqState, r: RfqRequest) {
  const version = (r.quotes.at(-1)?.version ?? 0) + 1
  const expiresAt = s.now + r.ttlMs
  if (!Number.isSafeInteger(expiresAt)) throw new Error('报价有效期超出范围')
  const responses = r.providers.map((provider) =>
    respond({ at: s.now, request: r.id, provider, version, symbol: r.symbol, qty: r.qty, side: r.side, expiresAt }),
  )
  for (const response of responses) s.events.push(response.delivery)
  // 故意按发送顺序的反序应答，不能按数组位置推断报价方或最优价。
  const replies = responses.reverse().map(({ q }) => {
    r.quotes.push(q)
    s.events.push({
      kind: 'quote',
      at: s.now,
      request: r.id,
      quote: q.id,
      provider: q.provider,
      version,
      bid: q.bid,
      ask: q.ask,
      qty: q.qty,
      expiresAt,
    })
    return q
  })
  const eligible = replies.filter((q) => !q.reason)
  for (let i = 1; i < eligible.length; i++) {
    s.events.push({
      kind: 'compare',
      at: s.now,
      request: r.id,
      first: eligible[i - 1].id,
      second: eligible[i].id,
      version,
    })
  }
}

function start(s: RfqState, action: Extract<RfqAction, { type: 'request' }>) {
  const { symbol, qty, side, providers, ttlMs = 90_000 } = action
  if (!['BTC/USD', 'ETH/USD'].includes(symbol) || !['buy', 'sell'].includes(side))
    throw new Error('请选择现货品种和方向')
  if (!Number.isFinite(qty) || qty <= 0 || qty > 100 || Number(qty.toFixed(8)) !== qty) {
    throw new Error('数量须大于 0、不超过 100，最多八位小数')
  }
  if (
    !Array.isArray(providers) ||
    providers.length < 2 ||
    new Set(providers).size !== providers.length ||
    providers.some((p) => typeof p !== 'string' || !Object.hasOwn(desks, p))
  ) {
    throw new Error('请至少选择两家不同的模拟报价方')
  }
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw new Error('报价有效期无效')
  const id = 'RFQ-' + String(s.requests.length + 1).padStart(4, '0')
  const r: RfqRequest = { id, symbol, qty, side, providers, createdAt: s.now, ttlMs, quotes: [], status: 'open' }
  s.requests.push(r)
  s.events.push({
    kind: 'request',
    at: s.now,
    request: id,
    product: 'spot',
    multipleProviders: true,
    symbol,
    qty,
    side,
  })
  collect(s, r)
}

function eligibleQuote(r: RfqRequest, id: string) {
  const q = r.quotes.find((item) => item.id === id)
  if (!q) throw new Error('报价不属于该询价')
  if (q.reason) throw new Error('报价不可用：' + q.reason)
  if (r.quotes.some((other) => !other.reason && (r.side === 'buy' ? other.ask < q.ask : other.bid > q.bid))) {
    throw new Error('本次演练仅可选择最优有效报价')
  }
  return q
}

function expire(s: RfqState) {
  for (const r of s.requests) {
    if (r.status !== 'open' && r.status !== 'selected') continue
    if (r.quotes.at(-1)!.expiresAt > s.now) continue
    r.status = 'expired'
    delete r.selected
    for (const q of r.quotes) if (!q.reason) q.reason = messages.expired.message
  }
}

function receiptFill(r: RfqRequest, receipt: Receipt): RfqFill {
  verifyReceipt(r, receipt)
  return {
    id: receipt.trade.id,
    order: receipt.order.id,
    quote: receipt.quote,
    provider: receipt.provider,
    price: Number(receipt.trade.price),
    qty: Number(receipt.trade.qty),
    at: receipt.trade.time,
    settlement: 'pending',
  }
}

export function assembleRfqDesk(options: RfqOptions, storage: RfqStorage): RfqDesk {
  const now = options.now ?? Date.now
  let offset = storage.offset
  let state: RfqState = structuredClone(options.initial ?? { now: now(), requests: [], events: [], locked: false })
  let closed = false

  function read() {
    if (closed) throw new Error('询价服务已关闭')
    const view = structuredClone(state)
    view.now = Math.max(state.now, now() + offset)
    expire(view)
    return view
  }

  function save(next: RfqState, receipt?: Receipt, nextOffset = offset) {
    if (closed) throw new Error('询价服务已关闭')
    storage.save(next, nextOffset, next.events.slice(state.events.length), receipt)
    state = structuredClone(next)
    offset = nextOffset
  }

  function reconcile(s: RfqState, r: RfqRequest) {
    if (r.status === 'filled') return
    if (r.status !== 'pending') throw new Error('该询价无需核实')
    const receipt = storage.receipt(r.id)
    if (!receipt) {
      if (!s.events.some((e) => e.kind === 'unknown' && e.request === r.id)) {
        s.events.push({ kind: 'unknown', request: r.id, quote: r.selected, at: s.now })
        save(s)
      }
      return
    }
    const fill = receiptFill(r, receipt)
    r.status = 'filled'
    r.fill = fill
    const trace = {
      request: r.id,
      provider: fill.provider,
      quote: fill.quote,
      version: receipt.version,
      order: fill.order,
      account: receipt.trade.accountId,
      fill: fill.id,
      price: fill.price,
      qty: fill.qty,
      symbol: r.symbol,
      side: r.side,
    }
    s.events.push(
      { kind: 'fill', ...trace, at: fill.at },
      { kind: 'audit', ...trace, at: s.now },
      { kind: 'handoff', ...trace, at: s.now, settlement: fill.settlement },
    )
    save(s)
    options.checkpoint?.('filled', structuredClone(r))
  }

  async function run(action: RfqAction) {
    const s = read()
    switch (action.type) {
      case 'read':
        return s
      case 'advance': {
        const delta = action.ms
        if (!Number.isSafeInteger(delta) || delta < 0 || !Number.isSafeInteger(s.now + delta))
          throw new Error('时钟增量无效')
        s.now += delta
        expire(s)
        save(s, undefined, offset + delta)
        return read()
      }
      case 'lock':
        if (typeof action.locked !== 'boolean') throw new Error('交易锁参数无效')
        s.locked = action.locked
        s.events.push({ kind: 'lock', request: '*', at: s.now, locked: s.locked })
        save(s)
        return read()
      case 'request':
        start(s, action)
        save(s)
        return read()
    }
    const r = requestOf(s, action.request)
    if (action.type === 'reconcile') {
      reconcile(s, r)
      return read()
    }
    if (r.status === 'filled' || r.status === 'pending') {
      if (action.type === 'execute' && r.selected === action.quote) return s
      throw new Error('该询价已提交，请核对原回执')
    }
    if (r.status === 'cancelled') throw new Error('该询价已撤销')
    if (action.type === 'refresh' || action.type === 'cancel') {
      delete r.selected
      s.events.push({ kind: action.type, request: r.id, at: s.now })
      r.status = action.type === 'refresh' ? 'open' : 'cancelled'
      for (const q of r.quotes)
        if (!q.reason) q.reason = action.type === 'refresh' ? messages.changed.message : messages.cancelled.message
      if (action.type === 'refresh') collect(s, r)
      save(s)
      return read()
    }
    if (action.type !== 'select' && action.type !== 'execute') throw new Error('未知的询价操作')
    if (r.status === 'expired') throw new Error('报价已过期，请重新询价')
    const q = eligibleQuote(r, action.quote)
    const tag = { request: r.id, provider: q.provider, quote: q.id, version: q.version, at: s.now }
    if (action.type === 'select') {
      if (r.selected === q.id) return s
      r.status = 'selected'
      r.selected = q.id
      s.events.push({ kind: 'select', ...tag })
      save(s)
      options.checkpoint?.('selected', structuredClone(r))
      return read()
    }
    if (r.status !== 'selected' || r.selected !== q.id) throw new Error('请先选择并核对报价')
    if (s.locked) throw new Error('模拟交易已锁定')
    r.status = 'pending'
    s.events.push({ kind: 'execute', ...tag })
    save(s)
    options.checkpoint?.('pending', structuredClone(r))
    // 崩溃边界：先持久化确认，再进入网关。重启永远不会重发，仅允许按原询价核实。
    const receipt = await replay(r, q, s.now, s.locked, (order: Order) => {
      const submit: RfqEvent = {
        kind: 'submit',
        ...tag,
        account: order.accountId,
        order: order.id,
        side: order.side,
        price: order.price!,
        qty: order.qty,
      }
      s.events.push(submit)
      save(s)
      options.checkpoint?.('sent', structuredClone(r))
    })
    save(s, receipt)
    options.checkpoint?.('submitted', structuredClone(r))
    reconcile(s, r)
    return read()
  }

  let tail = Promise.resolve()
  return {
    read,
    dispatch(action) {
      const input = structuredClone(action)
      const result = tail.then(() => run(input))
      tail = result.then(
        () => {},
        () => {},
      )
      return result
    },
    close() {
      if (closed) return
      closed = true
      storage.close()
    },
  }
}

/** 静态演示只在内存中撮合，服务端演练使用 openRfqDesk 持久化。 */
export function createRfqDesk(options: RfqOptions = {}): RfqDesk {
  const receipts = new Map<string, Receipt>()
  return assembleRfqDesk(options, {
    offset: 0,
    receipt: (id) => receipts.get(id),
    save(_state, _offset, _events, receipt) {
      if (receipt) receipts.set(receipt.request, receipt)
    },
    close: () => receipts.clear(),
  })
}

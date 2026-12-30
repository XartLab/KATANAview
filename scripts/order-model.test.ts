// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, vi } from 'vite-plus/test'
import fc from 'fast-check'
import { clientOrderIdOf, createGateway, type GatewayResult, type OrderRequest } from '@katanaview/execution'
import { createFakeReplayPort, createVenueSpy, rawPrint } from '@katanaview/execution/testing'
import { createLedger, createMemoryPort, dec, DIRECT_EXCHANGES, type Order } from '@katanaview/ledger'
import { boot, SPOT } from '../packages/execution/src/testing/spot-venue.ts'
import { spotSellableOf } from '../src/panels/ledger-tables/spot-sellable.ts'
import type { Instrument } from '@katanaview/market/instruments'
import { orderContracts } from '../src/panels/kit/order/order-ticket-qty.ts'
import { paperRequest } from '../src/panels/order-ticket/paper-draft.ts'
import { permittedSize, verdict, type Market, type Offer } from '../packages/execution/src/testing/order-book-model.ts'
import { guard, lab, live, type Lab, type Seed } from './order-lab.ts'
import { exchangeLab, SIDES, TIMEOUT_MS, type Fate } from './order-lab-exchange.ts'

const markets: Market[] = [
  { ref: '600519.XSHG', kind: 'stock', min: 100, step: 100, band: 1 },
  { ref: '300059.XSHE', kind: 'stock', min: 100, step: 100, band: 2 },
  { ref: '688001.XSHG', kind: 'stock', min: 200, step: 1, band: 2 },
  { ref: '920992.BJSE', kind: 'stock', min: 100, step: 1, band: 3 },
  { ref: 'BTC-USDT.OKX', kind: 'spot', min: 10, step: 5, band: 1 },
  { ref: 'BTC-USDT-SWAP.OKX', kind: 'linear', min: 10, step: 5, band: 1 },
  { ref: 'BTC-USDT-SWAP.OKX', kind: 'linear', min: 10, step: 5, band: 1, hedge: true },
]
// ORDER_SHARD=2/4：起始状态和随机序列各取第 2 份，几个进程合起来跑满一遍（scripts/check-orders.mjs）。
const [shard, shards] = (process.env.ORDER_SHARD ?? '1/1').split('/').map(Number)
const mine = (index: number) => index % shards! === shard! - 1
const seeds = markets.flatMap((m) =>
  [0, 50, 100, 150, 200, 350].flatMap((long) =>
    (m.kind === 'stock' ? [...new Set([0, Math.min(long, 50), Math.min(long, 100)])] : [0]).map((today) => ({
      ...m,
      long,
      today,
      short: m.hedge ? 100 : 0,
    })),
  ),
)
const deep = process.env.npm_lifecycle_event === 'check:orders' || process.env.ORDER_DEEP === '1'
const runs = Number(process.env.ORDER_RUNS ?? (deep ? 500 : 40))

const mode = deep ? 'deep' : 'quick'
test.each([0.0025, 0.1 + 0.2, 0.0007])(`${mode} 现货逐笔余量 %s，面板换算后网关必收`, async (long) => {
  const ref = 'ETH-USDT.OKX'
  const l = await lab({ ref, kind: 'spot', min: 0.001, step: 0.001, band: 1, long, today: 0, short: 0 })
  try {
    const basis = {
      contractSize: '1',
      faceValue: '1',
      price: '1000',
      leverage: null,
      margin: false,
      minQty: '0.001',
      sellHolding: dec(String(long)),
    }
    for (const amount of ['1.6', '0.4', '1', '2.4', basis.sellHolding.times(1000).toFixed()]) {
      const want = dec(amount).div(1000)
      if (want.gt(basis.sellHolding)) continue
      const qty = orderContracts(amount, 'notional', basis, '0.001')
      const expected = want.eq(basis.sellHolding) ? long : Math.floor(Number(amount)) / 1000
      if (qty)
        expect(
          l.gateway.check({
            account: l.account,
            instrument: ref,
            type: 'limit',
            side: 'sell',
            price: '1000',
            qty: qty.toFixed(),
          }),
          `持仓 ${long} 金额 ${amount} 卖 ${qty.toFixed()}`,
        ).toMatchObject({ ok: true })
      expect(qty?.toNumber() ?? 0).toBe(expected)
    }
  } finally {
    l.dispose()
  }
})

test.each(['挂回改量', '跨对改量', '跨对新挂', '跨对平仓'])(`${mode} 现货%s，全部活动卖单不能超卖`, async (action) => {
  for (const frozen of [0, 2])
    for (const first of [1, 4, 6]) {
      const env = await boot()
      const { gateway, end, place, snapshot, orders } = env
      const account = env.account()
      const qty = (n: number) => String(n / 10)
      const check = (replace?: string, amount = 0) => {
        const total = orders()
          .filter((o) => live(o) && o.side === 'sell' && o.id !== replace)
          .reduce((sum, o) => sum.plus(o.qty).minus(o.filledQty), dec(qty(amount)))
        expect(total.toNumber(), `${action} 冻结 ${frozen}/10，首单 ${first}/10`).toBeLessThanOrEqual(1)
      }
      try {
        end(place({ side: 'buy' }), 'filled')
        snapshot('1')
        if (frozen) {
          place({ side: 'sell', type: 'limit', price: '110', qty: qty(frozen) })
          // 冻结快照尚未到达时，已发的限价卖单仍占用本金。
          const pending = gateway.check({
            account,
            instrument: 'C1BTC',
            side: 'sell',
            type: 'stop',
            stopPrice: '90',
            qty: '0.9',
          })
          expect(pending).toMatchObject({ ok: false, code: 'position' })
        }
        snapshot(qty(10 - frozen))
        const stop = { side: 'sell', type: 'stop', stopPrice: '90' } as const
        const id = place({ ...stop, qty: qty(first) })
        check()
        let amend = id
        let cap = 10 - frozen
        if (action === '挂回改量') {
          expect(gateway.sellSpot(account, SPOT, 'ui', qty(cap), [id])).toMatchObject({ ok: true })
          end(id, 'canceled')
          check()
          end(env.sent.at(-1)!.id, 'rejected')
          check()
          const restored = env.hung()[0]!
          expect(restored.qty).toBe(qty(first))
          amend = restored.id
        } else {
          cap -= first
          if (action === '跨对平仓') {
            gateway.sellSpot(account, 'C1BTC', 'ui', qty(cap + 1), [])
            check()
            expect(env.sent.at(-1)!.id).toBe(id)
            gateway.sellSpot(account, 'C1BTC', 'ui', qty(cap), [])
            expect(env.sent.at(-1)).toMatchObject({ type: 'market', qty: qty(cap) })
            check()
            continue
          }
          const second = { ...stop, account, instrument: 'C1BTC' }
          if (action === '跨对新挂') {
            const result = gateway.place({ ...second, qty: qty(cap + 1) }, 'ui')
            check()
            expect(result).toMatchObject({ ok: false, code: 'position' })
          }
          amend = place({ ...second, qty: qty(cap - 1) })
          check()
        }
        for (const n of [cap + 1, cap]) {
          const result = gateway.amend(amend, { qty: qty(n) }, 'ui')
          // 场所异步确认，获准发送的新量在回报前就必须满足上限。
          if (result.ok) check(amend, n)
          expect(result).toMatchObject(n === cap ? { ok: true } : { ok: false, code: 'position' })
        }
        if (action === '挂回改量') expect(env.hung()[0]!.exit).toBe(orders().find((o) => o.id === id)!.exit)
      } finally {
        gateway.dispose()
      }
    }
})

// 主线允许的操作单独验证，不能让改单与重新申报共用一个错误判据。
test.each(['减量', '改价'])(`${mode} 主线对照 有整仓止损时%s、撤单、平仓`, async (action) => {
  for (const m of markets.filter((m) => !m.hedge)) {
    const l = await lab({ ...m, long: 3 * m.min, today: m.kind === 'stock' ? m.min : 0, short: 0 })
    const { gateway: g, account } = l
    try {
      const sell = {
        account,
        instrument: m.ref,
        side: 'sell',
        type: 'limit',
        price: '10.5',
        qty: String(2 * m.min),
      } as const
      const placed = g.place(sell, 'ui')
      if (!placed.ok) throw Error(JSON.stringify(placed))
      expect(g.setProtection(account, m.ref, { stopLoss: '9.5' }, 'ui')).toMatchObject({ ok: true })
      const patch = action === '减量' ? { qty: String(m.min) } : { price: '10.8' }
      const result = g.amend(placed.id!, patch, 'ui')
      expect(result.ok, `${m.ref} ${JSON.stringify(result)}`).toBe(true)
      expect(g.cancel(placed.id!, 'ui')).toMatchObject({ ok: true })
      if (m.kind === 'stock') l.next()
      expect(g.close(account, m.ref, 'ui'), m.ref).toMatchObject({ ok: true })
    } finally {
      l.dispose()
    }
  }
})

test(`${mode} 主线对照 父单各成交阶段面板与网关双向一致`, async () => {
  for (const m of markets.filter((m) => m.kind !== 'linear').reverse()) {
    for (const filled of [0, m.min, 2 * m.min]) {
      const l = await lab({ ...m, long: 3 * m.min, today: m.kind === 'stock' ? m.min : 0, short: 0 })
      const { gateway: g, account, data } = l
      try {
        const base = { account, instrument: m.ref, type: 'limit', qty: String(2 * m.min) } as const
        const buy = g.place({ ...base, side: 'buy', price: '9.8', stopLoss: '9' }, 'ui')
        if (!buy.ok) throw Error(JSON.stringify(buy))
        if (filled) l.print(9.7, filled, 'sell')
        l.settle()
        expect(Number(l.ledger.orderById(buy.id!)!.filledQty)).toBe(filled)
        const panel = spotSellableOf({
          account: data.accounts.get(account),
          instrument: m.ref,
          spec: data.instruments.get(m.ref),
          held: String(l.book.long),
          fills: [...data.trades.values()],
          orders: [...data.orders.values()],
          instrumentOf: () =>
            ({
              ref: m.ref,
              venue: m.ref.split('.')[1],
              category: 'stocks',
              board: 'main',
              product: 'spot',
            }) as Instrument,
          now: l.clock(),
        })!
        for (let n = m.min; n <= l.book.long + m.min; n += m.min) {
          const result = g.place({ ...base, side: 'sell', price: '10.5', qty: String(n) }, 'ui')
          expect(result.ok, `${m.ref} 父成交 ${filled} 面板 ${panel.qty} 卖 ${n}`).toBe(n <= Number(panel.qty))
          if (result.ok) expect(g.cancel(result.id!, 'ui').ok).toBe(true)
        }
      } finally {
        l.dispose()
      }
    }
  }
})

test(`${mode} 主线对照 平仓失败按有效保护和剩仓取小`, async () => {
  for (const bought of [4, 6, 10])
    for (const extra of [0, 2])
      for (const sold of [0, 1, 3]) {
        if (bought + extra > 10) continue
        const e = await boot()
        const qty = (n: number) => String(n / 10)
        try {
          if (extra) e.end(e.place({ side: 'buy', qty: qty(extra) }), 'filled')
          const id = e.place({ side: 'buy', type: 'limit', price: '100', stopLoss: '90' })
          e.end(id, bought === 10 ? 'filled' : 'canceled', true, qty(bought))
          e.snapshot(qty(bought + extra))
          const stop = e.hung()[0]!
          expect(e.gateway.close(e.account(), SPOT, 'ui')).toMatchObject({ ok: true })
          e.end(stop.id, 'canceled')
          expect(e.sent.at(-1)).toMatchObject({ type: 'market', qty: qty(bought + extra) })
          e.end(e.sent.at(-1)!.id, sold ? 'canceled' : 'rejected', true, qty(sold))
          expect(
            e.hung().map((o) => o.qty),
            `父成交 ${bought}/10 原仓 ${extra}/10 平 ${sold}/10`,
          ).toEqual([qty(Math.min(bought, bought + extra - sold))])
        } finally {
          e.gateway.dispose()
        }
      }
})

test(`${mode} 主线对照 改单在途只挡同一单再次修改`, async () => {
  const e = await boot()
  try {
    const buy = () => e.place({ side: 'buy', type: 'stop', stopPrice: '110' })
    const id = buy()
    const change = () => e.gateway.amend(id, { stopPrice: '115' }, 'ui')
    expect(e.gateway.amend(id, { qty: '0.5' }, 'ui').ok).toBe(true)
    e.report({ orders: [], fills: [], settled: [id] })
    expect(change()).toMatchObject({ ok: false, message: { message: '上一次修改还没确认' } })
    expect(e.gateway.amend(buy(), { qty: '0.5' }, 'ui').ok).toBe(true)
    e.report({
      orders: [{ orderId: id, state: 'working', qty: '0.5', filledQty: '0', avgPrice: null, endedAt: null }],
      fills: [],
    })
    expect(change().ok).toBe(true)
  } finally {
    e.gateway.dispose()
  }
})

type Action = (
  | { op: '挂'; offer: Offer; pair?: boolean }
  | { op: '改价' | '改量' | '改触发'; id: string; value: number }
  | { op: '撤' | '半成' | '全成'; id: string }
  | { op: '保护' | '附件'; id?: string; tp: number | null; sl: number | null }
  | { op: '平仓' | '反手' | '跨日' }
) & { fail?: number }
const label = (a: Action) =>
  [
    a.op,
    'id' in a ? a.id : '',
    'offer' in a
      ? JSON.stringify(a.offer) + (a.pair ? ' 带11/9' : '')
      : 'value' in a
        ? a.value
        : 'tp' in a
          ? `${a.tp}/${a.sl}`
          : '',
    a.fail ? `场所拒第${a.fail}笔` : '',
  ]
    .filter(Boolean)
    .join(' ')
const num = (v?: number | null) => (v == null ? null : String(v))
function request(s: Seed, l: Lab, o: Offer): OrderRequest {
  return {
    account: l.account,
    instrument: s.ref,
    side: o.side,
    qty: String(o.qty),
    type: o.stop === undefined ? 'limit' : 'stop_limit',
    price: num(o.price),
    stopPrice: num(o.stop),
    reduceOnly: o.reduce,
  }
}
function choices(s: Seed, l: Lab, wide: boolean): Action[] {
  const a: Action[] = []
  const { long, short, today } = l.book
  const live = l.orders(),
    plain = live.filter((o) => !guard(o)),
    exits = live.filter(guard)
  const prices = [9 - s.band, 10 - s.band, 10, 10 + s.band, 11 + s.band]
  const quantities = s.kind === 'stock' ? [50, 100, 150, 200, 350] : [1, 5, 10, 11, 50, 100]
  const q = s.min
  if (live.length < 3) {
    if (!live.length && !s.hedge) a.push({ op: '挂', offer: { side: 'buy', qty: q, price: 10 }, pair: true })
    for (const side of ['buy', 'sell'] as const) {
      const add = (qty: number, price = 10, stop?: number, reduce?: boolean, fail?: number) =>
        a.push({ op: '挂', offer: { side, qty, price, stop, reduce }, fail })
      add(q)
      if (side === 'buy') {
        add(q, 10, 10 + s.band)
        add(q, 10, undefined, undefined, 1)
      }
      if (s.kind !== 'stock' && (side === 'sell' || s.hedge)) add(q, 10, undefined, true)
      if (!wide && side === 'sell' && s.kind === 'stock' && long % 100 === 50) add(50)
      if (wide) {
        for (const n of quantities) if (n !== q) add(n)
        for (const p of prices) {
          if (p !== 10) add(q, p)
          if (side !== 'buy' || p !== 10 + s.band) add(q, 10, p)
        }
        if (s.kind !== 'stock')
          for (const n of [q, 100, 350]) if (side !== 'sell' || n !== q) add(n, 10, undefined, true)
      }
    }
  }
  for (const o of live) {
    const id = o.id
    for (const op of ['全成', '半成'] as const) if (op !== '半成' || +o.qty - +o.filledQty >= 2) a.push({ op, id })
    if (guard(o)) continue
    a.push({ op: '撤', id })
    if (o.type === 'market') continue
    for (const value of prices) {
      if (o.price !== null && value !== +o.price) a.push({ op: '改价', id, value })
      if (o.stopPrice !== null && value !== +o.stopPrice) a.push({ op: '改触发', id, value })
    }
    for (const value of wide ? quantities : [q * 2, s.kind === 'stock' ? 50 : 5])
      if (value !== +o.qty && value > +o.filledQty) a.push({ op: '改量', id, value })
  }
  const protect = (o?: Order) => {
    const id = o?.id,
      op = o ? '附件' : '保护',
      direction = (o ? o.side === 'buy' : long > 0) ? 1 : -1
    const existing = exits.filter((e) => (o ? e.parentId === id : e.exit?.protection))
    const base = Number(o?.price ?? l.last),
      step = existing.length ? 0.5 : 1
    const tp = Number((base + step * direction).toFixed(2)),
      sl = Number((base - step * direction).toFixed(2))
    const add = (t: number | null, b: number | null, fail?: number) => {
      if (live.length - existing.length + Number(!!t) + Number(!!b) <= 3) a.push({ op, id, tp: t, sl: b, fail })
    }
    add(tp, null)
    add(null, sl)
    add(tp, sl)
    add(tp, sl, 2)
    if (existing.length) {
      add(null, null)
      add(null, sl, 1)
      add(tp, null, 1)
    }
    if (wide)
      for (const p of prices) {
        if ((p - base) * direction > 0) add(p, null)
        if ((p - base) * direction < 0) add(null, p)
      }
  }
  for (const o of plain) if (o.price !== null && !o.reduceOnly && (o.side === 'buy' || s.kind === 'linear')) protect(o)
  if (long || short) {
    if (!s.hedge && !exits.some((o) => !o.exit?.protection)) protect()
    if (!s.hedge || live.length + Number(!!long) + Number(!!short) <= 3) a.push({ op: '平仓' }, { op: '平仓', fail: 1 })
    a.push({ op: '反手' })
  }
  if (today || live.length) a.push({ op: '跨日' })
  return [...new Map(a.map((x) => [label(x), x])).values()]
}
function execute(s: Seed, l: Lab, a: Action) {
  const { gateway: g, account } = l
  return l.run(
    a.fail ?? 0,
    (): GatewayResult => {
      switch (a.op) {
        case '挂':
          return g.place({ ...request(s, l, a.offer), ...(a.pair ? { takeProfit: '11', stopLoss: '9' } : {}) }, 'ui')
        case '改价':
          return g.amend(a.id, { price: String(a.value) }, 'ui')
        case '改量':
          return g.amend(a.id, { qty: String(a.value) }, 'ui')
        case '改触发':
          return g.amend(a.id, { stopPrice: String(a.value) }, 'ui')
        case '撤':
          return g.cancel(a.id, 'ui')
        case '保护':
          return g.setProtection(account, s.ref, { takeProfit: num(a.tp), stopLoss: num(a.sl) }, 'ui')
        case '附件':
          return g.setBrackets(a.id!, { takeProfit: num(a.tp), stopLoss: num(a.sl) }, 'ui')
        case '平仓':
          return g.close(account, s.ref, 'ui')
        case '反手':
          return g.reverse(account, s.ref, 'ui')
        case '跨日':
          l.next()
          break
        case '全成':
        case '半成': {
          const o = l.ledger.orderById(a.id)!
          const left = +o.qty - +o.filledQty
          const side = o.side === 'sell' ? 'buy' : 'sell'
          const price = Number((Number(o.price ?? o.stopPrice ?? 10) + (o.side === 'buy' ? -0.01 : 0.01)).toFixed(2))
          if (o.stopPrice !== null && +o.stopPrice !== price) l.print(+o.stopPrice, 0, side)
          l.print(price, a.op === '半成' ? Math.floor(left / 2) : left, side)
        }
      }
      return { ok: true }
    },
    a.op === '平仓',
  )
}
function snapshot(l: Lab, existing?: Set<string>) {
  const { orders, trades, cashflows, accounts, instruments } = l.data
  return {
    orderIds: new Set(orders.keys()),
    audit: [...l.data.intents.values(), ...l.data.batches.values()].map((item) => JSON.stringify(item)),
    ledger: JSON.stringify([
      [...orders.values()].filter(
        (o) => !existing || existing.has(o.id) || o.state !== 'rejected' || +o.filledQty !== 0,
      ),
      ...[trades, cashflows, accounts, instruments].map((x) => [...x.values()]),
    ]),
    venue: JSON.stringify(l.venue()),
    protection: JSON.stringify(l.orders().filter(guard)),
  }
}
const counts = new Map<string, number>()
const hits = new Map<string, { n: number; text: string }>()
function count(key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1)
}
async function replay(s: Seed, path: Action[]) {
  const l = await lab(s)
  for (const a of path) {
    execute(s, l, a)
    l.settle()
  }
  return l
}
async function check(s: Seed, l: Lab, path: Action[], a: Action) {
  await l.ledger.flush()
  const before = snapshot(l),
    rows = l.rows(),
    panelBalance =
      s.kind === 'stock'
        ? Number(l.panelBalance())
        : a.op === '挂' && a.offer.side === 'buy'
          ? l.book.short
          : l.book.long,
    { long, short, today } = l.book
  const errors: string[] = []
  function fail(key: string, detail: string) {
    const text = `${s.ref}${s.hedge ? ' 双向' : ''} 多${s.long} 空${s.short} 今${s.today} | ${[...path, a].map(label).join(' → ')} | ${detail}`
    const group = `${key} ${s.kind}${s.hedge ? '-hedge' : ''} ${a.op}`
    if ((hits.get(group)?.n ?? Infinity) > path.length) hits.set(group, { n: path.length, text })
    errors.push(`${key} ${text}`)
  }
  count(a.op)
  count(s.ref)
  count(`深度${path.length + 1}`)
  count(`持仓${long}今日${today}`)
  let expected: string | null = null,
    direct: boolean | undefined,
    panel: boolean | undefined
  if (a.op === '挂') {
    expected = verdict(s, l.book, rows, a.offer)
    const { price, qty, side, reduce, stop } = a.offer
    if (!stop && !a.fail) {
      const context = {
        account: l.account,
        instrument: s.ref,
        tickSize: '0.01',
        qtyStep: String(s.step),
        contractSize: '1',
        ...(s.kind === 'stock'
          ? { min: String(s.min), balance: String(panelBalance) }
          : {
              minQty: String(s.min),
              ...(reduce || (s.kind === 'spot' && side === 'sell') ? { balance: String(panelBalance) } : {}),
            }),
      }
      const cost = qty * (price ?? 10)
      const draft = {
        side,
        type: 'limit' as const,
        contracts: qty,
        price,
        reduceOnly: !!reduce,
        ...(a.pair ? { takeProfit: 11, stopLoss: 9 } : {}),
        triggerPrice: 'last' as const,
        leverage: 1,
        sizing: {
          contracts: qty,
          baseQuantity: qty,
          notional: cost,
          margin: cost,
          openFee: 0,
          closeFee: 0,
          cost,
          breakeven: price ?? 10,
        },
      }
      const built = paperRequest(draft, context)
      panel = typeof built !== 'string'
      if (typeof built !== 'string' && Number(built.qty) !== qty) fail('P6 qty', '票据改写数量')
    }
  } else if ('value' in a) {
    const old = rows.find((r) => r.id === a.id)!
    const final = { ...old, [a.op === '改量' ? 'qty' : a.op === '改价' ? 'price' : 'stop']: a.value }
    expected = verdict(s, l.book, rows, final, old)
    // 已成交部分无法直接重挂。买单总量与未成交量的手数口径不同。
    if (final.qty > old.qty && (!old.filled || old.side === 'sell') && !rows.some((o) => o.parent === old.id)) {
      const twin = await replay(s, path)
      try {
        if (!twin.gateway.cancel(old.id, 'ui').ok) throw Error('P2 cancel')
        // 重挂会重新占用可卖量，只有增量才必须与重新申报一致。
        direct = twin.gateway.place(request(s, twin, { ...final, qty: final.qty - old.filled }), 'ui').ok
      } finally {
        twin.dispose()
      }
    }
  } else if ('tp' in a && a.tp !== null && s.kind === 'stock' && Math.abs(a.tp - 10) > s.band) expected = 'price-band'
  else if (a.op === '平仓' && today) expected = 'T+1'
  else if (a.op === '反手' && (s.kind !== 'linear' || s.hedge)) expected = '不可反手'
  let outcome
  try {
    outcome = execute(s, l, a)
  } catch (error) {
    fail('P1 异常', String(error))
    return { errors, terminal: true }
  }
  const { result, injected } = outcome
  const trades = l.settle()
  if (injected) {
    count('场所拒单')
    expected = '场所拒单'
  }
  const actual = result.ok ? '收' : result.message.id
  const after = snapshot(l, before.orderIds)
  count('P1')
  if (result.ok !== (expected === null))
    fail(`P1 ${expected ?? '应收'} ${actual}`, `规则 ${expected ?? '收'}，网关 ${actual}`)
  if (direct !== undefined) {
    count('P2')
    if (direct !== result.ok) fail(`P2 ${actual}`, `直挂 ${direct}，改单 ${actual}`)
  }
  if (!result.ok) {
    count('P3拒绝')
    if (before.audit.some((item) => !after.audit.includes(item))) fail('P3 audit', '已有审计被删除或改写')
    for (const k of ['ledger', 'venue'] as const)
      if (before[k] !== after[k]) fail(`P3 ${k}`, `拒绝 ${actual} 后 ${k} 改变，场所 ${before.venue} → ${after.venue}`)
    if (before.protection !== '[]' && (a.op === '保护' || a.op === '附件')) {
      count('P5')
      if (before.protection !== after.protection)
        fail('P5', `拒绝 ${actual} 后原保护改变 ${before.venue} → ${after.venue}`)
    }
  }
  count('P3在场')
  const venue = l
    .venue()
    .map((r) => JSON.stringify(r.slice(0, 6)))
    .sort()
  const ledger = l
    .orders()
    .map((o) => JSON.stringify([o.id, o.state, o.qty, o.filledQty, String(o.price), String(o.stopPrice)]))
    .sort()
  if (ledger.join() !== venue.join()) fail('P3在场', `台账 ${ledger} 场所 ${venue}`)
  let available = long - today,
    cover = short
  for (const t of trades) {
    const order = l.ledger.orderById(t.orderId ?? '')
    count('成交' + order?.state)
    const sale = t.side === 'sell'
    if (s.hedge && t.positionSide !== (sale === !!order?.reduceOnly ? 'long' : 'short'))
      fail('P4方向', String(t.positionSide))
    if ((order?.reduceOnly || (sale && s.kind !== 'linear')) && +t.qty > (sale ? available : cover))
      fail('P4超减', `可减 ${sale ? available : cover}，成交 ${t.qty}`)
    const n = +t.qty
    const closed = Math.min(n, sale ? available : cover)
    if (sale) {
      available -= closed
      cover += n - closed
    } else {
      cover -= closed
      if (s.kind !== 'stock') available += n - closed
    }
  }
  if (s.kind !== 'linear' && l.book.short > 0) fail('P4超卖', JSON.stringify(l.book))
  if (a.op === '平仓' && !a.fail && !today && !rows.length) {
    count('P4平仓')
    const pending = l
      .orders()
      .filter((o) => o.type === 'market')
      .reduce((n, o) => n + Number(o.qty), 0)
    if (!result.ok || pending !== long + short) fail('P4平仓', `应平 ${long + short}，挂出 ${pending}，${actual}`)
  }
  if (panel !== undefined) {
    count('P6')
    if (!['T+1', 'reserved', 'price-band'].includes(expected ?? '') && panel !== result.ok) fail('P6 gateway', actual)
    if (a.op === '挂' && panel !== permittedSize(s, a.offer, panelBalance))
      fail(`P6 ${actual}`, `草稿 ${panel}，网关 ${actual}`)
  }
  return {
    errors,
    terminal: false,
    expand: a.op === '跨日' || a.op === '半成' || a.op === '全成' || before.venue !== after.venue || trades.length > 0,
  }
}

async function enumerate(s: Seed, path: Action[], limit: number) {
  const base = await replay(s, path)
  const actions = choices(s, base, false)
  if (!path.length)
    for (const probe of choices(s, base, true)) {
      if (actions.some((x) => label(x) === label(probe))) continue
      const branch = await lab(s)
      try {
        await check(s, branch, path, probe)
      } finally {
        branch.dispose()
      }
    }
  base.dispose()
  for (const a of actions) {
    const l = await replay(s, path)
    let expand = false
    try {
      const step = await check(s, l, path, a)
      if (step.terminal) continue
      expand = !!step.expand
    } finally {
      l.dispose()
    }
    if (expand && path.length + 1 < limit) await enumerate(s, [...path, a], limit)
  }
}

async function checkAutoStops(market: Market) {
  for (const unit of ['ticks', 'percent'] as const)
    for (const mode of ['保本', '追踪', '组合'] as const) {
      const l = await lab({ ...market, long: 100, short: 0, today: 0 })
      try {
        const autoStop = {
          ...(mode === '保本'
            ? {}
            : { trailing: { unit, distance: unit === 'ticks' ? '10' : '1', step: unit === 'ticks' ? '2' : '0.2' } }),
          ...(mode === '追踪' ? {} : { breakeven: { unit: 'ticks' as const, after: '5', offset: '1' } }),
        }
        const apply = (price: string) =>
          l.gateway.setProtection(l.account, market.ref, { stopLoss: price, takeProfit: '12', autoStop }, 'ui')
        expect(apply('9.9')).toMatchObject({ ok: true })
        let floor = 990,
          done = false
        for (const cents of [1001, 1004, 1006, 1005, 1016, 1014, 1017, 1024]) {
          l.print(cents / 100, 100, 'unknown')
          const candidate = 990 + Math.floor((cents - 1000) / 10) * 2
          if (mode !== '保本' && candidate > floor) floor = candidate
          if (!done && mode !== '追踪' && cents >= 1005) {
            done = true
            floor = Math.max(floor, 1001)
          }
          const sl = l.orders().find((o) => o.type === 'stop')!
          expect(Number(sl.stopPrice)).toBe(floor / 100)
          expect(!!sl.exit?.breakevenDone).toBe(done)
          const before = [l.venue(), l.orders()]
          const rejected = l.run(2, () =>
            l.gateway.setProtection(l.account, market.ref, { takeProfit: '13', stopLoss: '9', autoStop: null }, 'ui'),
          )
          expect(rejected.injected).toBe(true)
          expect(rejected.result.ok).toBe(false)
          expect([l.venue(), l.orders()]).toEqual(before)
        }
        l.print(floor / 100, 100, 'unknown')
        expect(l.settle().map((t) => t.qty)).toEqual(['100'])
      } finally {
        l.dispose()
      }
    }
}
test(
  deep ? 'deep order model' : 'quick order model',
  async () => {
    expect(Number.isSafeInteger(runs) && runs > 0, 'ORDER_RUNS').toBe(true)
    await checkSlices(markets[5]!)
    for (const source of ['paper', 'replay'] as const) await checkVenueSlices(markets[5]!, source)
    await checkVenueSlices(markets[4]!, 'bar')
    await checkAutoStops(markets[4]!)
    for (const market of markets.filter((m) => m.kind !== 'stock')) {
      const l = await lab({ ...market, long: 7, short: market.hedge ? 3 : 0, today: 0 })
      try {
        expect(l.gateway.close(l.account, market.ref, 'ui').ok).toBe(true)
        l.print(10, 100, 'unknown')
        l.settle()
        expect(
          l.ledger
            .derive()
            .positions(l.account)
            .filter((row) => Number(row.qty) !== 0),
        ).toEqual([])
        expect(l.orders()).toEqual([])
      } finally {
        l.dispose()
      }
    }
    for (const s of seeds.filter((_, index) => mine(index))) {
      const full = s.long === 150 && !s.today
      const representative = full && s.ref === markets[0].ref
      await enumerate(s, [], deep || representative ? 3 : full ? 2 : 1)
    }
    const commands = fc.commands(
      [
        fc.nat().map((index) => {
          let description = String(index)
          return {
            check: (model: { terminal: boolean }) => !model.terminal,
            async run(model: { path: Action[]; seed: Seed; terminal: boolean; errors: string[] }, l: Lab) {
              const actions = choices(model.seed, l, true)
              const a = actions[index % actions.length]
              description = label(a)
              const step = await check(model.seed, l, model.path, a)
              model.path.push(a)
              model.errors.push(...step.errors)
              model.terminal = step.terminal
            },
            toString: () => description,
          }
        }),
      ],
      { maxCommands: 12, size: 'max' },
    )
    const property = fc.asyncProperty(fc.constantFrom(...seeds), commands, async (seed, cmds) => {
      const real = await lab(seed)
      const model = { path: [] as Action[], seed, terminal: false, errors: [] as string[] }
      try {
        await fc.asyncModelRun(() => ({ model, real }), cmds)
      } finally {
        real.dispose()
      }
      count('随机长度' + model.path.length)
      if (model.errors.length) throw Error(model.errors.join('\n'))
    })
    let result:
      | Pick<fc.RunDetails<unknown[]>, 'seed' | 'counterexamplePath' | 'numShrinks' | 'errorInstance'>
      | undefined
    for (let i = 0; i < runs; i++) {
      if (!mine(i)) continue
      const trial = await fc.check(property, { numRuns: 1, seed: 3490 + i, endOnFailure: !!result })
      if (trial.failed && !result) result = trial
    }
    console.log('覆盖', JSON.stringify(Object.fromEntries(counts)))
    for (const [key, v] of hits) console.log('反例', key, v.text)
    if (result) console.log('缩减', result.seed, result.counterexamplePath, result.numShrinks, result.errorInstance)
    for (const k of [
      '深度3',
      '改量',
      '改价',
      '改触发',
      '撤',
      '跨日',
      '反手',
      '保护',
      '附件',
      'P1',
      'P2',
      'P3在场',
      'P3拒绝',
      'P4平仓',
      'P5',
      'P6',
      '成交partial',
      '成交filled',
      '场所拒单',
    ])
      expect(counts.get(k), k).toBeGreaterThan(0)
    expect(!!result || hits.size > 0, '发现订单反例，见覆盖输出').toBe(false)
  },
  deep ? 1800000 : 60000,
)

function checkParent(parent: Order, market: Market, reduceOnly: boolean, filled: number, state: Order['state']) {
  expect(Number(parent.filledQty)).toBeLessThanOrEqual(Number(parent.qty))
  expect(parent).toMatchObject({ state, qty: '30', filledQty: String(filled) })
  expect(!!parent.reduceOnly).toBe(reduceOnly)
  const piece = parent.slice?.piece
  if (!piece) throw Error(`父单 ${parent.id} 没有挂出过一份`)
  expect(Number(piece.qty)).toBeGreaterThanOrEqual(market.min)
  expect(Number(piece.qty) % market.step).toBe(0)
  expect(Number(piece.filledQty)).toBeLessThanOrEqual(Number(piece.qty))
  const outstanding = piece.open ? Number(piece.qty) - Number(piece.filledQty) : 0
  expect(filled + outstanding).toBeLessThanOrEqual(Number(parent.qty))
  if (!live(parent)) expect(piece.open).toBe(false)
}

async function checkSlices(market: Market) {
  for (const reduceOnly of [false, true])
    for (const blocked of ['lock', 'risk', 'none'] as const)
      for (const partial of [0, 5, 10])
        for (const end of ['stop', 'estop', 'next'] as const) {
          const l = await lab({ ...market, long: reduceOnly ? 40 : 0, today: 0, short: 0 })
          try {
            const g = l.gateway
            const price = reduceOnly ? '11' : '9'
            const order: OrderRequest = {
              account: l.account,
              instrument: market.ref,
              side: reduceOnly ? 'sell' : 'buy',
              type: 'limit',
              qty: '30',
              price,
              reduceOnly,
              slice: { kind: 'twap', szLimit: '11', pxLimit: price, timeInterval: '1', pxSpread: '1' },
            }
            if (blocked === 'lock') g.setLocked(true)
            if (blocked === 'risk') {
              // 一份 10 张在 200 以内，父单 30 张超过限额。
              expect(
                g.risk.action({
                  type: 'limit.set',
                  confirmed: true,
                  limit: {
                    kind: 'grossExposure',
                    accountId: l.account,
                    value: '200',
                    action: 'reduceOnly',
                    lossThreshold: null,
                  },
                }).ok,
              ).toBe(true)
              if (!reduceOnly) expect(g.check({ ...order, qty: '10', slice: undefined }).ok).toBe(true)
            }
            const result = g.place(order, 'ui')
            if (blocked !== 'none' && !reduceOnly) {
              expect(result).toMatchObject({ ok: false, code: blocked === 'lock' ? 'locked' : 'risk' })
              expect(l.orders()).toEqual([])
              continue
            }
            if (!result.ok || !result.id) throw Error(JSON.stringify(result))
            const id = result.id
            const parent = () => l.data.orders.get(id)!
            expect(l.orders().map((o) => o.id)).toEqual([id])
            expect(parent().state).toBe('working')
            // 行情仍在限价外，首份按 5 张步长从 11 向下取到 10。
            l.print(10, 100, 'unknown')
            checkParent(parent(), market, reduceOnly, 0, 'working')
            expect(parent().slice?.piece?.qty).toBe('10')
            const cross = (amount: number) => l.print(reduceOnly ? 12 : 8, amount, reduceOnly ? 'buy' : 'sell')
            if (partial) cross(partial)
            checkParent(parent(), market, reduceOnly, partial, partial ? 'partial' : 'working')
            expect(l.orders().map((o) => o.id)).toEqual([id])
            if (blocked === 'none' && partial) {
              expect(g.reverse(l.account, market.ref, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
              checkParent(parent(), market, reduceOnly, partial, 'partial')
            }
            expect(g.amend(id, { price: '10' }, 'ui').ok).toBe(false)
            expect(g.amend(id, { qty: '20' }, 'ui').ok).toBe(false)
            // 旧客户端即使夹带暂停或重设总量指令，也不能改变场所父单。
            const pause = { sliceAction: 'pause', price }
            const resize = { sliceAction: 'resize', qty: '20' }
            expect(g.amend(id, pause, 'ui').ok).toBe(false)
            expect(g.amend(id, resize, 'ui').ok).toBe(false)
            if (end === 'stop') expect(g.cancel(id, 'ui').ok).toBe(true)
            if (end === 'estop') {
              g.setLocked(true)
              // 锁住时全撤保留只减仓单，明确停止这张父单则直接撤。
              const stopped = reduceOnly ? g.cancel(id, 'ui') : g.cancelAll(l.account, market.ref, 'ui')
              expect(stopped.ok).toBe(true)
              g.setLocked(false)
            }
            if (end !== 'next') checkParent(parent(), market, reduceOnly, partial, 'canceled')
            // 模拟盘每笔推进 100 ms，跨过三个派单间隔，撤掉的父单也收到相同行情。
            for (let i = 0; i < 32; i++) cross(100)
            if (end === 'next') checkParent(parent(), market, reduceOnly, 30, 'filled')
            else checkParent(parent(), market, reduceOnly, partial, 'canceled')
            expect(l.orders()).toEqual([])
            expect(l.data.orders.size).toBe(1)
            l.settle()
            const filled = end === 'next' ? 30 : partial
            expect(l.book.long).toBe(reduceOnly ? 40 - filled : filled)
          } finally {
            l.dispose()
          }
        }
}

async function checkVenueSlices(market: Market, source: 'paper' | 'replay' | 'bar') {
  const start = Date.UTC(2025, 2, 10, 2)
  let serial = 0
  const newId = () => `slice${++serial}`
  const ledger = createLedger({ open: async () => createMemoryPort(), now: () => start + 11 * 60000, newId })
  await ledger.ready
  const replay = createFakeReplayPort()
  const spy = createVenueSpy()
  const gateway = createGateway({
    ledger,
    newId,
    replay: replay.port,
    paper: {
      feed: {
        now: () => replay.port.current()?.time ?? start,
        tape: (ref, push, onState) => replay.port.tape(1, ref, push, (state) => onState?.(state === null), start),
      },
      rules: {
        market: (ref) => (ref === market.ref ? 'crypto' : null),
        ashare: () => {
          throw Error('合约不应走 A 股规则')
        },
        settled: () => null,
        sealed: () => null,
      },
    },
    decorateVenue: spy.decorate,
    storage: { getItem: () => null, setItem: () => {} },
    riskPollMs: 0,
    specFor: () => ({
      ref: market.ref,
      kind: source === 'bar' ? 'spot' : 'linear',
      base: 'BTC',
      quote: 'USDT',
      tickSize: '0.01',
      contractSize: '1',
      minQty: String(market.min),
      qtyStep: String(market.step),
    }),
  })
  try {
    if (source === 'bar') replay.barsOnly(market.ref)
    replay.start(1, start)
    const opened =
      source === 'paper'
        ? gateway.openPaperAccount({ name: '模拟', market: 'crypto', initialCash: '100000' })
        : gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: market.ref })
    if (!opened.ok || !opened.id) throw Error(JSON.stringify(opened))
    const order: OrderRequest = {
      account: opened.id,
      instrument: market.ref,
      side: 'buy',
      type: 'limit',
      price: '10',
      qty: '30',
    }
    if (source === 'bar') {
      const placed = gateway.place(
        {
          ...order,
          slice: { kind: 'twap', szLimit: '10', pxLimit: '10', timeInterval: '300', pxSpread: '0' },
        },
        'ui',
      )
      if (!placed.ok || !placed.id) throw Error(JSON.stringify(placed))
      // 同一根穿价两次，间隔内再穿也不能借用下一期额度。
      for (const minute of [0, 1, 5, 6, 10]) {
        const time = start + minute * 60000
        replay.feedBars(market.ref, [{ time, end: time + 60000, open: 10, high: 12, low: 9, close: 11, volume: 400 }])
        const filled = (1 + Math.floor(minute / 5)) * 10
        checkParent(ledger.orderById(placed.id)!, market, false, filled, filled === 30 ? 'filled' : 'partial')
      }
      return
    }
    const iceberg = { kind: 'smart_iceberg', szLimit: '10', lmtOrderNumber: '2', aggressiveness: 'radical' } as const
    const feed = (ms: number, price: number, amount: number) =>
      replay.feed(market.ref, [rawPrint(start + ms, price, amount)])
    gateway.check(order)
    feed(100, 11, 100)
    expect(gateway.place({ ...order, slice: { ...iceberg, szLimit: '9' } }, 'ui').ok).toBe(false)
    expect(gateway.place({ ...order, qty: '31', slice: iceberg }, 'ui').ok).toBe(false)
    expect(spy.calls.submit).toEqual([])
    const placed = gateway.place({ ...order, slice: { ...iceberg, pxLimit: '10' } }, 'ui')
    if (!placed.ok || !placed.id) throw Error(JSON.stringify(placed))
    const id = placed.id
    const parent = () => ledger.orderById(id)!
    feed(200, 11, 100)
    checkParent(parent(), market, false, 0, 'working')
    feed(300, 8, 5)
    checkParent(parent(), market, false, 5, 'partial')
    expect(gateway.cancel(id, 'ui').ok).toBe(true)
    checkParent(parent(), market, false, 5, 'canceled')
    feed(5000, 7, 100)
    checkParent(parent(), market, false, 5, 'canceled')
    expect(spy.calls.submit).toHaveLength(1)
    expect(spy.calls.submit[0]).toMatchObject({ id, slice: { method: iceberg } })
    expect(spy.calls.cancel).toEqual([id])
  } finally {
    gateway.dispose()
    ledger.close()
  }
}

// ---- 真交易所的场所：丢回执、回报迟到重复乱序、断线后补发（#3585、#3522） ----

type Exchange = (typeof DIRECT_EXCHANGES)[number]
type NetStep =
  /** exits 有值就随单带止盈止损，值是止盈止损那两张路上的遭遇。 */
  | { do: 'place'; type: 'limit' | 'market' | 'stop'; fate: Fate; exits?: Fate }
  | { do: 'wait'; ms: number }
  | { do: 'offline' }
  | { do: 'online'; resend: boolean }
  | { do: 'cancel'; which: number }
  | { do: 'fill'; which: number }

function netSteps(windowMs: number): fc.Arbitrary<NetStep[]> {
  const orNull = (max: number) => fc.option(fc.integer({ min: 0, max }), { freq: 2 })
  const fate = fc.record({
    lands: orNull(windowMs - 1),
    reply: orNull(200),
    givesUp: fc.integer({ min: 1, max: TIMEOUT_MS }),
    push: fc.integer({ min: 0, max: 3_000 }),
    pushes: fc.integer({ min: 0, max: 3 }),
  })
  const place = fc.oneof<fc.Arbitrary<NetStep>[]>(
    fc.record({
      do: fc.constant('place' as const),
      type: fc.constantFrom('limit' as const, 'market' as const, 'stop' as const),
      fate,
    }),
    fc.record({
      do: fc.constant('place' as const),
      type: fc.constantFrom('limit' as const, 'market' as const),
      fate,
      exits: fate,
    }),
  )
  const which = fc.nat({ max: 5 })
  const step = fc.oneof<fc.WeightedArbitrary<NetStep>[]>(
    { weight: 4, arbitrary: place },
    {
      weight: 4,
      arbitrary: fc.record({ do: fc.constant('wait' as const), ms: fc.integer({ min: 1, max: windowMs }) }),
    },
    { weight: 1, arbitrary: fc.record({ do: fc.constant('offline' as const) }) },
    { weight: 1, arbitrary: fc.record({ do: fc.constant('online' as const), resend: fc.boolean() }) },
    { weight: 1, arbitrary: fc.record({ do: fc.constant('cancel' as const), which }) },
    { weight: 1, arbitrary: fc.record({ do: fc.constant('fill' as const), which }) },
  )
  return fc.array(step, { minLength: 2, maxLength: 14, size: 'max' })
}

/**
 * 四条性质：交易所里有的单，台账不记「未送达」；分不清的报待核实；同一个意图只发一次；最后台账和交易所对得上。
 */
async function playNet(provider: Exchange, steps: NetStep[], reached: (what: string) => void) {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 30) })
  let fate: Fate = { lands: 0, reply: 0, givesUp: 1, push: 0, pushes: 1 }
  /** 入场单成交以后才发的止盈止损用这个。 */
  let exits: Fate | null = null
  const l = await exchangeLab(
    provider,
    () => {
      const now = fate
      if (exits) fate = exits
      return now
    },
    reached,
  )
  const asked: string[] = []
  const heldOf = (id: string) => l.book.find((item) => item.clientId === clientOrderIdOf(id))
  const unverified = (id: string) => l.unverified().some((item) => item.orderId === id)
  const check = () => {
    for (const id of l.orders.keys()) {
      const order = l.orders.get(id)
      const missing = order?.comment?.includes('未送达') === true
      expect(missing && heldOf(id), '交易所里有的单记成了未送达').toBeFalsy()
      const lostAt = l.book.lost.get(clientOrderIdOf(id))
      // 状态推到界面这边最多慢这么一会儿
      if (order && live(order) && lostAt !== undefined && Date.now() - lostAt > 100 && !heldOf(id))
        expect(unverified(id), '没有回话的单没有报待核实').toBe(true)
    }
  }
  try {
    await vi.advanceTimersByTimeAsync(50)
    for (const step of steps) {
      if (step.do === 'place') {
        fate = step.fate
        exits = step.exits ?? null
        const placed = await l.place(step.type, step.exits !== undefined)
        if (placed.ok) asked.push(placed.id!)
        else expect(l.book.net.up, JSON.stringify(placed.message)).toBe(false)
      } else if (step.do === 'wait') await vi.advanceTimersByTimeAsync(step.ms)
      else if (step.do === 'offline') l.offline()
      else if (step.do === 'online') l.online(step.resend)
      else if (step.do === 'cancel') {
        const id = asked[step.which]
        if (id && unverified(id)) reached('待核实时撤单')
        if (id) void l.cancel(id)
      } else {
        const held = l.book.orders[step.which]
        if (held?.kind === 'order') l.book.end(held, 'filled')
      }
      await vi.advanceTimersByTimeAsync(1)
      check()
    }
    // 连回来，等过所有时限
    await vi.advanceTimersByTimeAsync(100)
    l.online()
    await vi.advanceTimersByTimeAsync(l.side.windowMs * 2 + 30_000)
    // 这一份才报来的成交会再发出止盈止损，它们也要等过时限
    l.online()
    await vi.advanceTimersByTimeAsync(l.side.windowMs * 2 + 30_000)
    check()
    const legs = [...l.orders.values()].filter(guard)
    const own = [...asked, ...legs.map((order) => order.id)].map(clientOrderIdOf)
    expect(
      [...l.book.sent.keys()].filter((id) => !own.includes(id)),
      '发过的号都是用户下的，或随单带的止盈止损',
    ).toEqual([])
    // 自己发出去的止盈止损：台账写着挂着的，交易所里就要真有（没发的、随入场单一起的不在这里）
    for (const order of legs)
      if (live(order) && l.book.sent.has(clientOrderIdOf(order.id)))
        expect(heldOf(order.id)?.state, `台账写着挂着的${order.type === 'limit' ? '止盈' : '止损'}`).toBe('working')
    expect(
      [...l.book.sent.values()].every((n) => n === 1),
      '每张只发一次',
    ).toBe(true)
    expect(l.unverified(), '最后没有待核实的').toEqual([])
    expect(asked.map((id) => ({ id, state: l.orders.get(id)?.state }))).toEqual(
      asked.map((id) => ({ id, state: heldOf(id)?.state ?? 'rejected' })),
    )
  } finally {
    l.close()
    vi.useRealTimers()
  }
}

// pnpm check:orders --replay okx 3585 <路径>：只重放那一个反例
const [replayOn, replaySeed, replayPath] = (process.env.ORDER_REPLAY ?? '').split(' ')

test.each(DIRECT_EXCHANGES)(
  `${mode} order model %s 丢回执、迟到、重复、乱序、断线补发`,
  async (provider) => {
    if (replayOn && replayOn !== provider) return
    const seen = new Map<string, number>()
    const reached = (what: string) => void seen.set(what, (seen.get(what) ?? 0) + 1)
    const { windowMs } = SIDES[provider]
    // 最要紧的几种每次都先走到：连接一断就知道没回话、交易所压着时限才收下；旧推送排在成交后面；断线后补发
    const lost = { lands: windowMs - 1, reply: null, givesUp: 5, push: 0, pushes: 0 }
    const examples: [NetStep[]][] = [
      ...(['limit', 'market', 'stop'] as const).map((type): [NetStep[]] => [[{ do: 'place', type, fate: lost }]]),
      [
        [
          { do: 'place', type: 'limit', fate: { lands: 0, reply: 0, givesUp: 5, push: 500, pushes: 3 } },
          { do: 'wait', ms: 600 },
          { do: 'fill', which: 0 },
          { do: 'wait', ms: 2_000 },
          { do: 'offline' },
          { do: 'online', resend: true },
        ],
      ],
    ]
    const property = fc.asyncProperty(netSteps(windowMs), (steps) => playNet(provider, steps, reached))
    const result = await fc.check(property, {
      examples,
      ...(replayOn
        ? { seed: Number(replaySeed), path: replayPath, endOnFailure: true }
        : { seed: 3585 + shard!, numRuns: examples.length + Math.ceil((runs * 10) / shards!) }),
    })
    console.log('覆盖', provider, JSON.stringify(Object.fromEntries(seen)))
    if (result.failed)
      throw Error(
        [
          `重放：pnpm check:orders --replay ${provider} ${result.seed} ${result.counterexamplePath}`,
          `步骤：${JSON.stringify(result.counterexample?.[0])}`,
          String(result.errorInstance),
        ].join('\n'),
      )
    if (replayOn) return
    for (const what of [
      '丢回执、收下了',
      '丢回执、没收下',
      '查过没有、随后才收下',
      '重复推送',
      '乱序推送',
      '断线后补发',
      '待核实时撤单',
    ])
      expect(seen.get(what), what).toBeGreaterThan(0)
  },
  deep ? 600_000 : 60_000,
)

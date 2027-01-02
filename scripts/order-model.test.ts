// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, vi } from 'vite-plus/test'
import fc from 'fast-check'
import { clientOrderIdOf, createGateway, createVenueReports, type GatewayResult, type OrderRequest } from '@katanaview/execution'
import { createFakeReplayPort, createVenueSpy, rawPrint } from '@katanaview/execution/testing'
import { createLedger, createMemoryPort, dec, DIRECT_EXCHANGES, utcClock, type Order } from '@katanaview/ledger'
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

// ============================================================================
// 下单五条底线（由离线 AnTT 形式化模型生成的确定性 / 有界穷举动作序列）
// 对应追踪票 #4021 与离线模型：ReduceOnly / RejectPurity / Idempotency / LockNoIncrease / FillConservation
// ============================================================================

const FIVE_LINES_START = 1_741_572_000_000

/** 账户全量数值快照：用于底线 #2（拒单无副作用）严格逐项比对。 */
function numericSnapshot(l: Lab) {
  const derived = l.ledger.derive()
  const summary = derived.summary(l.account)
  const positions = derived
    .positions(l.account)
    .map((row) => ({ instrument: row.instrument, leg: row.leg, qty: row.qty, avgPrice: row.avgPrice }))
    .sort((a, b) => `${a.instrument}:${a.leg}`.localeCompare(`${b.instrument}:${b.leg}`))
  const orders = l.orders()
    .map((o) => ({
      id: o.id,
      state: o.state,
      side: o.side,
      type: o.type,
      qty: o.qty,
      filledQty: o.filledQty,
      price: o.price,
      stopPrice: o.stopPrice,
    }))
    .sort((a, b) => a.id.localeCompare(b.id))
  const trades = l.ledger
    .queryAll({ kind: 'trades' })
    .filter((t) => t.accountId === l.account)
    .map((t) => ({ id: t.id, qty: t.qty, price: t.price, fees: t.fees }))
    .sort((a, b) => a.id.localeCompare(b.id))
  return {
    balance: summary?.balance ?? null,
    closedPnl: summary?.closedPnl ?? [],
    fees: summary?.fees ?? [],
    cashflows: summary?.cashflows ?? [],
    positions,
    orders,
    trades,
  }
}

/** 校验底线 #5（三账守恒）：balance = cashflows + realizedPnl - totalFees，且持仓与累计手续费精确对账。 */
function assertThreeBookConservation(
  ledger: ReturnType<typeof createLedger>,
  accountId: string,
  instrument: string,
  currency: string,
  expectedBalance: string,
  expectedPos: string,
  expectedFees: string,
  label: string,
) {
  const derived = ledger.derive()
  const summary = derived.summary(accountId)
  const cashflowTotal = ledger
    .queryAll({ kind: 'cashflows' })
    .filter((c) => c.accountId === accountId && c.currency === currency)
    .reduce((acc, c) => acc.plus(dec(c.amount)), dec('0'))
  expect(summary, `${label}: summary present`).not.toBeNull()
  const bal = dec(summary!.balance)
  const rpnl = dec(summary!.closedPnl.find((b) => b.currency === currency)?.amount ?? '0')
  const fees = dec(summary!.fees.find((b) => b.currency === currency)?.amount ?? '0')
  expect(bal.eq(cashflowTotal.plus(rpnl).minus(fees)), `${label}: balance == cashflows + realizedPnl - fees`).toBe(true)
  expect(bal.eq(dec(expectedBalance)), `${label}: balance ${bal.toFixed()} == ${expectedBalance}`).toBe(true)
  expect(fees.eq(dec(expectedFees)), `${label}: fees ${fees.toFixed()} == ${expectedFees}`).toBe(true)
  const pos = derived
    .positions(accountId)
    .filter((p) => p.instrument === instrument)
    .reduce((acc, p) => acc.plus(dec(p.qty)), dec('0'))
  expect(pos.eq(dec(expectedPos)), `${label}: position ${pos.toFixed()} == ${expectedPos}`).toBe(true)
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]]
  const out: T[][] = []
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)]
    for (const tail of permutations(rest)) out.push([items[i]!, ...tail])
  }
  return out
}

// ----------------------------------------------------------------------------
// 底线 #1：标了只减仓的单，任何先后顺序下都不会加仓或反向开仓（ReduceOnly.antt）
// ----------------------------------------------------------------------------
test('五条底线 #1（只减仓）：永续净仓/双向仓全排列执行与准入拦截不加仓、不反手', async () => {
  const ref = 'BTC-USDT-SWAP.OKX'

  // 1a. 多仓 +100 上，三种只减仓单（限价 40、止损 30、市价 30）按 3!=6 种全排列先后下单与撮合
  type StepKind = 'limit' | 'stop' | 'market'
  for (const orderSeq of permutations<StepKind>(['limit', 'stop', 'market'])) {
    const l = await lab({ ref, kind: 'linear', min: 10, step: 5, band: 1, long: 100, today: 0, short: 0 })
    try {
      let prevLong = dec('100')
      for (const kind of orderSeq) {
        const req: OrderRequest =
          kind === 'limit'
            ? { account: l.account, instrument: ref, side: 'sell', type: 'limit', price: '10.5', qty: '40', reduceOnly: true }
            : kind === 'stop'
              ? { account: l.account, instrument: ref, side: 'sell', type: 'stop', stopPrice: '9.5', qty: '30', reduceOnly: true }
              : { account: l.account, instrument: ref, side: 'sell', type: 'market', qty: '30', reduceOnly: true }
        const res = l.gateway.place(req, 'ui')
        expect(res.ok, `排列 ${orderSeq.join('>')} 下 ${kind} 应通过`).toBe(true)
        // 触发并成交当前这一笔
        if (kind === 'limit') l.print(10.6, 500)
        else if (kind === 'stop') l.print(9.4, 500)
        else l.print(10, 500)
        const net = dec(l.ledger.derive().positions(l.account).find((p) => p.instrument === ref)?.qty ?? '0')
        expect(net.gte(0), `排列 ${orderSeq.join('>')} 不得反手开空: ${net.toFixed()}`).toBe(true)
        expect(net.lte(prevLong), `排列 ${orderSeq.join('>')} 不得加仓: ${net.toFixed()} <= ${prevLong.toFixed()}`).toBe(true)
        prevLong = net
      }
      expect(prevLong.eq(0), `排列 ${orderSeq.join('>')} 最终净平至 0`).toBe(true)
      // 归零后再挂任何方向只减仓必拒
      expect(
        l.gateway.place({ account: l.account, instrument: ref, side: 'sell', type: 'market', qty: '10', reduceOnly: true }, 'ui'),
      ).toMatchObject({ ok: false, code: 'position' })
      expect(
        l.gateway.place({ account: l.account, instrument: ref, side: 'buy', type: 'market', qty: '10', reduceOnly: true }, 'ui'),
      ).toMatchObject({ ok: false, code: 'position' })
    } finally {
      l.dispose()
    }
  }

  // 1b. 同笔超量、同向挂单占位后超量、带止盈止损、改单扩量均被只减仓闸门拦下；成交时多单竞争余量也被撮合截断不反手
  const l = await lab({ ref, kind: 'linear', min: 10, step: 5, band: 1, long: 100, today: 0, short: 0 })
  try {
    // 单笔超量
    expect(
      l.gateway.place({ account: l.account, instrument: ref, side: 'sell', type: 'limit', price: '11', qty: '105', reduceOnly: true }, 'ui'),
    ).toMatchObject({ ok: false, code: 'position' })
    // 只减仓不允许带止盈止损
    expect(
      l.gateway.place(
        { account: l.account, instrument: ref, side: 'sell', type: 'limit', price: '11', qty: '20', reduceOnly: true, stopLoss: '12' },
        'ui',
      ),
    ).toMatchObject({ ok: false, code: 'invalid' })
    // 同向占位：先挂 60，再挂 50（60+50 > 100）必拒；改单把 60 改成 105 必拒
    const first = l.gateway.place(
      { account: l.account, instrument: ref, side: 'sell', type: 'limit', price: '11', qty: '60', reduceOnly: true },
      'ui',
    )
    expect(first.ok).toBe(true)
    expect(
      l.gateway.place({ account: l.account, instrument: ref, side: 'sell', type: 'limit', price: '11.5', qty: '50', reduceOnly: true }, 'ui'),
    ).toMatchObject({ ok: false, code: 'position' })
    expect(l.gateway.amend(first.id!, { qty: '105' }, 'ui')).toMatchObject({ ok: false, code: 'position' })
    // 挂一张只减仓止损 100（市价平仓不与只减仓止损抢额度），随后普通市价卖 100 先平仓，再触发止损价 9 -> 撮合按剩余可平量截断为 0，绝不反手开空
    const stop = l.gateway.place(
      { account: l.account, instrument: ref, side: 'sell', type: 'stop', stopPrice: '9', qty: '40', reduceOnly: true },
      'ui',
    )
    expect(stop.ok).toBe(true)
    expect(l.gateway.place({ account: l.account, instrument: ref, side: 'sell', type: 'market', qty: '100' }, 'ui').ok).toBe(true)
    l.print(10, 500)
    l.print(8.5, 500)
    l.print(12, 500)
    const finalNet = dec(l.ledger.derive().positions(l.account).find((p) => p.instrument === ref)?.qty ?? '0')
    expect(finalNet.eq(0), `平仓后只减仓挂单与止损均不得反手，实得 ${finalNet.toFixed()}`).toBe(true)
  } finally {
    l.dispose()
  }

  // 1b2. 盘中仓位缩减/归零时，挂着的只减仓单在撮合前自动压量（capTo）与自动撤单（left <= 0）
  const cap = await lab({ ref, kind: 'linear', min: 10, step: 5, band: 1, long: 100, today: 0, short: 0 })
  try {
    const ro = cap.gateway.place({ account: cap.account, instrument: ref, side: 'sell', type: 'limit', price: '11', qty: '80', reduceOnly: true }, 'ui')
    expect(ro.ok).toBe(true)
    // 先市价平掉 60，剩余多仓 40（价格 10 未触及限价 11）
    expect(cap.gateway.place({ account: cap.account, instrument: ref, side: 'sell', type: 'market', qty: '60' }, 'ui').ok).toBe(true)
    cap.print(10, 500)
    cap.print(10, 100)
    const afterPartial = cap.ledger.queryAll({ kind: 'orders' }).find((o) => o.id === ro.id)
    expect(afterPartial?.state).toBe('working')
    expect(afterPartial?.qty, '仓位缩至 40 后只减仓挂单数量应自动压到 40').toBe('40')
    // 再市价平掉剩余 40，仓位归零，只减仓挂单应自动撤掉
    expect(cap.gateway.place({ account: cap.account, instrument: ref, side: 'sell', type: 'market', qty: '40' }, 'ui').ok).toBe(true)
    cap.print(10, 500)
    cap.print(10, 100)
    const afterFlat = cap.ledger.queryAll({ kind: 'orders' }).find((o) => o.id === ro.id)
    expect(afterFlat?.state, '仓位归零后只减仓挂单应自动撤单').toBe('canceled')
  } finally {
    cap.dispose()
  }

  // 1c. 双向持仓（hedge）与 A 股 T+1 可卖量约束
  const h = await lab({ ref, kind: 'linear', min: 10, step: 5, band: 1, long: 100, today: 0, short: 100, hedge: true })
  try {
    expect(
      h.gateway.place({ account: h.account, instrument: ref, side: 'sell', type: 'limit', price: '11', qty: '105', reduceOnly: true }, 'ui'),
    ).toMatchObject({ ok: false, code: 'position' })
    expect(
      h.gateway.place({ account: h.account, instrument: ref, side: 'buy', type: 'limit', price: '9', qty: '105', reduceOnly: true }, 'ui'),
    ).toMatchObject({ ok: false, code: 'position' })
    expect(
      h.gateway.place({ account: h.account, instrument: ref, side: 'sell', type: 'market', qty: '100', reduceOnly: true }, 'ui').ok,
    ).toBe(true)
    expect(
      h.gateway.place({ account: h.account, instrument: ref, side: 'buy', type: 'market', qty: '100', reduceOnly: true }, 'ui').ok,
    ).toBe(true)
    h.print(10, 500)
    const rows = h.ledger.derive().positions(h.account).filter((r) => dec(r.qty).abs().gt(0))
    expect(rows).toEqual([])
  } finally {
    h.dispose()
  }

  const a = await lab({ ref: '600519.XSHG', kind: 'stock', min: 100, step: 100, band: 1, long: 200, today: 100, short: 0 })
  try {
    // 今日买入 100 不可卖，仅可卖 100
    expect(
      a.gateway.place({ account: a.account, instrument: '600519.XSHG', side: 'sell', type: 'limit', price: '10', qty: '200', reduceOnly: true }, 'ui'),
    ).toMatchObject({ ok: false })
    expect(
      a.gateway.place({ account: a.account, instrument: '600519.XSHG', side: 'sell', type: 'limit', price: '10', qty: '100', reduceOnly: true }, 'ui').ok,
    ).toBe(true)
    // 已有 100 在途卖单，再卖 100 必拒
    expect(
      a.gateway.place({ account: a.account, instrument: '600519.XSHG', side: 'sell', type: 'limit', price: '10', qty: '100', reduceOnly: true }, 'ui'),
    ).toMatchObject({ ok: false })
  } finally {
    a.dispose()
  }
})

// ----------------------------------------------------------------------------
// 底线 #2：被拒的单，不改账户里任何一个数（RejectPurity.antt）
// ----------------------------------------------------------------------------
test('五条底线 #2（拒单无副作用）：覆盖全部拒单码（invalid/position/margin/ashare/locked/risk/actor/ended/unknown/venue）账户数值零变化', async () => {
  // 2a. 永续账户：遍历各类拒单并逐一深比账户数值快照
  const l = await lab({ ref: 'BTC-USDT-SWAP.OKX', kind: 'linear', min: 10, step: 5, band: 1, long: 50, today: 0, short: 0 })
  try {
    const assertPureReject = (label: string, run: () => GatewayResult, expectCode?: string) => {
      const before = numericSnapshot(l)
      const res = run()
      expect(res.ok, `${label} 应被拒绝`).toBe(false)
      if (expectCode) expect((res as { code?: string }).code, `${label} 拒单码`).toBe(expectCode)
      expect(numericSnapshot(l), `${label} 拒单不得改变账户任何数值`).toEqual(before)
    }

    // invalid: 数量 0 / 负数量 / 非步长 / 限价无价 / 止损方向错
    assertPureReject('qty=0', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'market', qty: '0' }, 'ui'), 'invalid')
    assertPureReject('qty<0', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'market', qty: '-10' }, 'ui'), 'invalid')
    assertPureReject('bad step', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '10', qty: '13' }, 'ui'), 'invalid')
    assertPureReject('missing price', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', qty: '10' }, 'ui'), 'invalid')
    assertPureReject('zero price', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '0', qty: '10' }, 'ui'), 'invalid')
    assertPureReject('negative price', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '-5', qty: '10' }, 'ui'), 'invalid')
    // position: 只减仓超量
    assertPureReject('reduceOnly oversell', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'sell', type: 'limit', price: '11', qty: '60', reduceOnly: true }, 'ui'), 'position')
    // margin: 远超可用保证金的名义下单（触发 margin-rules.ts / marginBlock）
    assertPureReject('margin insufficient', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '10', qty: '5000000000' }, 'ui'), 'margin')
    // actor: 非法调用方
    assertPureReject('bad actor', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'market', qty: '10' }, 'agent' as unknown as 'ui'), 'actor')
    // unknown: 不存在的账户 / 订单
    assertPureReject('unknown account', () =>
      l.gateway.place({ account: 'no-such-account', instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'market', qty: '10' }, 'ui'), 'account')
    assertPureReject('unknown order amend', () => l.gateway.amend('no-such-order', { qty: '20' }, 'ui'), 'unknown')
    // venue: 注入场所拒单
    assertPureReject('venue reject', () =>
      l.run(1, () => l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '9.5', qty: '10' }, 'ui'), true).result, 'venue')
    // ended: 已撤单后再改单/撤单
    const placed = l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '9.5', qty: '10' }, 'ui')
    expect(placed.ok).toBe(true)
    expect(l.gateway.cancel(placed.id!, 'ui').ok).toBe(true)
    assertPureReject('amend ended', () => l.gateway.amend(placed.id!, { price: '9.4' }, 'ui'), 'ended')
    assertPureReject('cancel ended', () => l.gateway.cancel(placed.id!, 'ui'), 'ended')
    // locked: 上锁后开仓
    l.gateway.setLocked(true)
    assertPureReject('locked place', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '9.5', qty: '10' }, 'ui'), 'locked')
    assertPureReject('locked reverse', () => l.gateway.reverse(l.account, 'BTC-USDT-SWAP.OKX', 'ui'), 'locked')
    l.gateway.setLocked(false)
    // risk: 触发风控限额后加仓
    l.gateway.risk.action({
      type: 'limit.set',
      limit: { kind: 'grossExposure', accountId: l.account, value: '600', action: 'reduceOnly', lossThreshold: null },
      confirmed: true,
    })
    assertPureReject('risk grossExposure', () =>
      l.gateway.place({ account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '10', qty: '20' }, 'ui'), 'risk')
  } finally {
    l.dispose()
  }

  // 2b. A 股拒单纯净性：涨跌停外价格、非 100 股买单、T+1 超卖
  const a = await lab({ ref: '600519.XSHG', kind: 'stock', min: 100, step: 100, band: 1, long: 100, today: 100, short: 0 })
  try {
    const cases: [string, OrderRequest][] = [
      ['ashare bad lot', { account: a.account, instrument: '600519.XSHG', side: 'buy', type: 'limit', price: '10', qty: '150' }],
      ['ashare over limitUp', { account: a.account, instrument: '600519.XSHG', side: 'buy', type: 'limit', price: '15', qty: '100' }],
      ['ashare under limitDown', { account: a.account, instrument: '600519.XSHG', side: 'sell', type: 'limit', price: '5', qty: '100' }],
      ['ashare T+1 oversell', { account: a.account, instrument: '600519.XSHG', side: 'sell', type: 'limit', price: '10', qty: '100' }],
    ]
    for (const [label, req] of cases) {
      const before = numericSnapshot(a)
      const res = a.gateway.place(req, 'ui')
      expect(res.ok, label).toBe(false)
      expect(numericSnapshot(a), `${label} 账户数值零变化`).toEqual(before)
    }
  } finally {
    a.dispose()
  }
})

// ----------------------------------------------------------------------------
// 底线 #3：同一个单号，重发、迟到、重复推送、乱序最多算一张单（Idempotency.antt）
// ----------------------------------------------------------------------------
test('五条底线 #3（单号幂等）：引擎同 clientOrderId 重发与直连交易所重复/乱序/迟到推送最多算一张单', async () => {
  // 3a. 引擎同 clientOrderId 在 working / partial / canceled / filled 全阶段重发，永远返回同一单号、总单数不增
  const l = await lab({ ref: 'BTC-USDT-SWAP.OKX', kind: 'linear', min: 10, step: 5, band: 1, long: 0, today: 0, short: 0 })
  try {
    const req: OrderRequest = { account: l.account, instrument: 'BTC-USDT-SWAP.OKX', side: 'buy', type: 'limit', price: '10', qty: '20' }
    const callA = { instance: 'strat-a', state: 'running', clientOrderId: 'cid-idem-1' }
    const r1 = l.gateway.place(req, 'engine', callA)
    expect(r1.ok).toBe(true)
    const totalOrders = () => l.ledger.queryAll({ kind: 'orders' }).filter((o) => o.accountId === l.account).length
    const countAfterFirst = totalOrders()
    // working 重发
    expect(l.gateway.place(req, 'engine', callA)).toEqual({ ok: true, id: r1.id })
    expect(totalOrders()).toBe(countAfterFirst)
    // partial 重发
    l.print(9.9, 10)
    expect(l.gateway.place(req, 'engine', callA)).toEqual({ ok: true, id: r1.id })
    expect(totalOrders()).toBe(countAfterFirst)
    // filled 后重发
    l.print(9.9, 50)
    expect(l.gateway.place(req, 'engine', callA)).toEqual({ ok: true, id: r1.id })
    expect(totalOrders()).toBe(countAfterFirst)
    expect(l.gateway.engineOrderId(l.account, 'strat-a', 'cid-idem-1')).toBe(r1.id)
    // canceled 后重发
    const callCancel = { instance: 'strat-a', state: 'running', clientOrderId: 'cid-idem-cancel' }
    const rc = l.gateway.place({ ...req, price: '9.2' }, 'engine', callCancel)
    expect(rc.ok).toBe(true)
    expect(l.gateway.cancel(rc.id!, 'engine', callCancel).ok).toBe(true)
    const countAfterCancel = totalOrders()
    expect(l.gateway.place({ ...req, price: '9.2' }, 'engine', callCancel)).toEqual({ ok: true, id: rc.id })
    expect(totalOrders()).toBe(countAfterCancel)
    // 另一实例用同一 clientOrderId 不得串单
    const rOther = l.gateway.place({ ...req, price: '9.2' }, 'engine', { instance: 'strat-b', state: 'running', clientOrderId: 'cid-idem-1' })
    expect(rOther.ok).toBe(true)
    expect(rOther.id).not.toBe(r1.id)
  } finally {
    l.dispose()
  }

  // 3b. 直连交易所（okx / binance）：重复推送、迟到旧态、成交后迟到 working、断线补发均最多算一张单
  for (const provider of DIRECT_EXCHANGES) {
    const { windowMs } = SIDES[provider]
    await playNet(
      provider,
      [
        { do: 'place', type: 'limit', fate: { lands: 0, reply: 0, givesUp: 5, push: 500, pushes: 3 } },
        { do: 'wait', ms: 600 },
        { do: 'fill', which: 0 },
        { do: 'wait', ms: 2_000 },
        { do: 'offline' },
        { do: 'online', resend: true },
        { do: 'place', type: 'limit', fate: { lands: windowMs - 1, reply: null, givesUp: 5, push: 0, pushes: 0 } },
      ],
      () => {},
    )
  }

  // 3c. 台账成交幂等（trades.ts dedupeKey）：同一 exchangeTradeId（execId）重复推送 3 次最多计入 1 笔成交
  const d = await lab({ ref: 'BTC-USDT-SWAP.OKX', kind: 'linear', min: 10, step: 5, band: 1, long: 0, today: 0, short: 0 })
  try {
    const rw = d.ledger.claimAdapter('proof-idem')
    for (let i = 0; i < 3; i++) {
      rw({
        type: 'trade.add',
        account: d.account,
        trades: [
          {
            instrument: 'BTC-USDT-SWAP.OKX',
            side: 'buy',
            qty: '5',
            price: '100',
            time: FIVE_LINES_START + 1,
            dedupeKey: 'exec-dup-999',
            fees: [{ currency: 'USDT', amount: '0.5' }],
          },
        ],
      })
    }
    const dedupedTrades = d.ledger.queryAll({ kind: 'trades' }).filter((t) => t.accountId === d.account)
    expect(dedupedTrades.length, '同一 dedupeKey 重复推送最多计入 1 笔成交').toBe(1)
    expect(d.ledger.derive().positions(d.account).find((row) => row.instrument === 'BTC-USDT-SWAP.OKX')?.qty).toBe('5')
  } finally {
    d.dispose()
  }

  // 3d. 回报状态单调性、终态不可逆、同批乱序去重与成交号 tradeByExec 去重（venue-reports.ts）
  let t = FIVE_LINES_START
  const vrLedger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => t })
  await vrLedger.ready
  const vrWrite = vrLedger.claimAdapter('adapter:okx')
  const spec = { ref: 'BTC-USDT-SWAP.OKX', kind: 'linear' as const, base: 'BTC', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '1', allowShort: true }
  const identity = { provider: 'okx' as const, ref: 'okx:proof-1:demo', env: 'demo' as const, name: 'OKX Proof', currency: 'USDT' }
  const reports = createVenueReports({
    ledger: vrLedger,
    write: vrWrite,
    ensureSpec: (r) => (r === spec.ref ? (vrWrite({ type: 'instrument.upsert', spec }), spec) : null),
    transaction: (fn) => fn(),
    now: () => t,
    log: { debug() {}, info() {}, warn() {}, error() {} },
    changed: () => {},
  })
  reports.snapshot(identity, {
    at: ++t,
    orders: [
      { exchangeOrderId: 'ex-mono-1', instrument: spec.ref, side: 'buy', type: 'limit', state: 'working', qty: '10', price: '100', filledQty: '0', avgPrice: null, createdAt: t, updatedAt: t },
    ],
    fills: [],
    positions: [],
  })
  reports.update(identity, {
    at: ++t,
    orders: [
      { exchangeOrderId: 'ex-mono-1', instrument: spec.ref, side: 'buy', type: 'limit', state: 'partial', qty: '10', price: '100', filledQty: '4', avgPrice: '100', createdAt: t - 1, updatedAt: t },
    ],
    fills: [],
  })
  const getEx = (exId: string) => vrLedger.queryAll({ kind: 'orders' }).find((o) => o.exchangeOrderId === exId)
  expect(getEx('ex-mono-1')).toMatchObject({ state: 'partial', filledQty: '4' })
  // 乱序迟到 working(0) 不得把 partial(4) 写回去
  reports.update(identity, {
    at: ++t,
    orders: [
      { exchangeOrderId: 'ex-mono-1', instrument: spec.ref, side: 'buy', type: 'limit', state: 'working', qty: '10', price: '100', filledQty: '0', avgPrice: null, createdAt: t - 2, updatedAt: t },
    ],
    fills: [],
  })
  expect(getEx('ex-mono-1'), '乱序 working 不得回退 partial').toMatchObject({ state: 'partial', filledQty: '4' })
  // partial(4) -> filled(10) 必须推进（partial 不是终态）
  reports.update(identity, {
    at: ++t,
    orders: [
      { exchangeOrderId: 'ex-mono-1', instrument: spec.ref, side: 'buy', type: 'limit', state: 'filled', qty: '10', price: '100', filledQty: '10', avgPrice: '100', createdAt: t - 3, updatedAt: t },
    ],
    fills: [
      { execId: 'exec-vr-1', exchangeOrderId: 'ex-mono-1', instrument: spec.ref, side: 'buy', qty: '10', price: '100', time: t, fee: { currency: 'USDT', amount: '-1' }, liquidity: 'taker' },
    ],
  })
  expect(getEx('ex-mono-1'), 'partial 必须可推进至 filled').toMatchObject({ state: 'filled', filledQty: '10' })
  // 终态后迟到的 canceled 不得改写终态
  reports.update(identity, {
    at: ++t,
    orders: [
      { exchangeOrderId: 'ex-mono-1', instrument: spec.ref, side: 'buy', type: 'limit', state: 'canceled', qty: '10', price: '100', filledQty: '10', avgPrice: '100', createdAt: t - 4, updatedAt: t },
    ],
    fills: [
      { execId: 'exec-vr-1', exchangeOrderId: 'ex-mono-1', instrument: spec.ref, side: 'buy', qty: '10', price: '100', time: t, fee: { currency: 'USDT', amount: '-1' }, liquidity: 'taker' },
    ],
  })
  expect(getEx('ex-mono-1'), '终态 filled 不可被迟到 canceled 覆盖').toMatchObject({ state: 'filled', filledQty: '10' })
  // 单批同 exchangeOrderId 乱序（filled 在前、旧 working 在后）取更靠后状态
  reports.update(identity, {
    at: ++t,
    orders: [
      { exchangeOrderId: 'ex-batch-2', instrument: spec.ref, side: 'buy', type: 'limit', state: 'filled', qty: '5', price: '100', filledQty: '5', avgPrice: '100', createdAt: t, updatedAt: t },
      { exchangeOrderId: 'ex-batch-2', instrument: spec.ref, side: 'buy', type: 'limit', state: 'working', qty: '5', price: '100', filledQty: '0', avgPrice: null, createdAt: t, updatedAt: t },
    ],
    fills: [],
  })
  expect(getEx('ex-batch-2'), '同批乱序重复回报保留 filled').toMatchObject({ state: 'filled', filledQty: '5' })
  // execId 重复推送最多 1 笔，且 fillsState / tradeByExec 命中已入账记录
  expect(vrLedger.queryAll({ kind: 'trades' }).length).toBe(1)
  const vrAcc = vrLedger.queryAll({ kind: 'accounts' })[0]!.id
  expect(vrLedger.tradeByExec(vrAcc, spec.ref, 'exec-vr-1')?.qty).toBe('10')

  // 3e. 改单在途入口拦截（gateway.ts amending.has）：在途期间哪怕携带非法数量，也须先按「上一次修改还没确认」拦截
  const b = await boot()
  try {
    const id = b.place({ side: 'buy', type: 'stop', stopPrice: '110' })
    expect(b.gateway.amend(id, { qty: '0.5' }, 'ui').ok).toBe(true)
    b.report({ orders: [], fills: [], settled: [id] })
    expect(b.gateway.amend(id, { qty: '-1' }, 'ui')).toMatchObject({ ok: false, code: 'venue', message: { id: 'execution.venue.amendPending' } })
  } finally {
    b.gateway.dispose()
  }
})

// ----------------------------------------------------------------------------
// 底线 #4：急停或上锁以后，不会再多出加仓的单（LockNoIncrease.antt）
// ----------------------------------------------------------------------------
test('五条底线 #4（急停/上锁禁加仓）：手动锁、存储不可读锁、风控只减仓/风控锁、急停全矩阵下绝不多出加仓单', async () => {
  const ref = 'BTC-USDT-SWAP.OKX'
  const countIncreasing = (l: Lab) =>
    l.orders().filter((o) => live(o) && !o.reduceOnly && l.gateway.protection(o.id) === null).length

  // 4a. 手动锁（setLocked(true)）：覆盖 place/amend/reverse/cancel(止损)/setBrackets(撤止损/松止损)/setLeverage(加杠杆)
  const l = await lab({ ref, kind: 'linear', min: 10, step: 5, band: 1, long: 50, today: 0, short: 0 })
  try {
    const entry = l.gateway.place(
      { account: l.account, instrument: ref, side: 'buy', type: 'limit', price: '9', qty: '20', stopLoss: '8' },
      'ui',
    )
    expect(entry.ok).toBe(true)
    const protStop = l.gateway.setProtection(l.account, ref, { stopLoss: '9' }, 'ui')
    expect(protStop.ok).toBe(true)
    l.gateway.setLocked(true)
    const incBefore = countIncreasing(l)
    // 所有加仓/扩风险动作必拒
    expect(l.gateway.place({ account: l.account, instrument: ref, side: 'buy', type: 'limit', price: '9.5', qty: '10' }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(l.gateway.place({ account: l.account, instrument: ref, side: 'sell', type: 'market', qty: '60' }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(l.gateway.place({ account: l.account, instrument: ref, side: 'sell', type: 'limit', price: '11', qty: '10', stopLoss: '12' }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(l.gateway.amend(entry.id!, { qty: '30' }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(l.gateway.reverse(l.account, ref, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(l.gateway.cancel(protStop.id!, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(l.gateway.setBrackets(entry.id!, { stopLoss: null }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(l.gateway.setBrackets(entry.id!, { stopLoss: '7' }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(l.gateway.setLeverage(l.account, ref, 50, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    // 纯减仓放行，且不增加加仓单数量
    expect(l.gateway.place({ account: l.account, instrument: ref, side: 'sell', type: 'limit', price: '11', qty: '20', reduceOnly: true }, 'ui').ok).toBe(true)
    expect(countIncreasing(l)).toBeLessThanOrEqual(incBefore)
  } finally {
    l.dispose()
  }

  // 4b. 风控只减仓（dailyLoss -> reduceOnly）与风控锁（dailyLoss -> lock）：自动撤掉在场加仓单并拦截新加仓与扩量改单
  for (const action of ['reduceOnly', 'lock'] as const) {
    const r = await lab({ ref, kind: 'linear', min: 10, step: 5, band: 1, long: 100, today: 0, short: 0 })
    try {
      const incOrder = r.gateway.place({ account: r.account, instrument: ref, side: 'buy', type: 'limit', price: '4', qty: '20' }, 'ui')
      expect(incOrder.ok).toBe(true)
      r.gateway.risk.action({
        type: 'limit.set',
        limit: { kind: 'dailyLoss', accountId: r.account, value: '50', action, lossThreshold: null },
        confirmed: true,
      })
      // 价格跌至 5，平掉 20 产生 100 亏损 > 50，触发风控
      expect(r.gateway.place({ account: r.account, instrument: ref, side: 'sell', type: 'market', qty: '20' }, 'ui').ok).toBe(true)
      r.print(5, 200)
      expect(r.gateway.risk.view(r.account)?.lock?.mode).toBe(action)
      // 原有加仓挂单已被撤
      expect(r.ledger.queryAll({ kind: 'orders' }).find((o) => o.id === incOrder.id)?.state).toBe('canceled')
      expect(countIncreasing(r)).toBe(0)
      // 任何新加仓/反手必拒
      expect(r.gateway.place({ account: r.account, instrument: ref, side: 'buy', type: 'market', qty: '10' }, 'ui')).toMatchObject({ ok: false, code: 'risk' })
      expect(r.gateway.place({ account: r.account, instrument: ref, side: 'sell', type: 'market', qty: '100' }, 'ui')).toMatchObject({ ok: false, code: 'risk' })
      expect(r.gateway.reverse(r.account, ref, 'ui')).toMatchObject({ ok: false, code: 'risk' })
      if (action === 'lock') {
        expect(r.gateway.place({ account: r.account, instrument: ref, side: 'sell', type: 'market', qty: '10' }, 'ui')).toMatchObject({ ok: false, code: 'risk' })
      }
      expect(countIncreasing(r)).toBe(0)
    } finally {
      r.dispose()
    }
  }

  // 4c. 急停操作序列（上锁 + cancelAll + dropStaged）与交易锁存储不可读（fail-closed）：撤掉全部加仓挂单且绝不再多出加仓单
  const e = await lab({ ref, kind: 'linear', min: 10, step: 5, band: 1, long: 50, today: 0, short: 0 })
  try {
    const inc1 = e.gateway.place({ account: e.account, instrument: ref, side: 'buy', type: 'limit', price: '8', qty: '20' }, 'ui')
    const prot = e.gateway.setProtection(e.account, ref, { stopLoss: '9' }, 'ui')
    expect(inc1.ok && prot.ok).toBe(true)
    // 急停：上锁 + 全撤非保护单 + 丢弃待发开仓单
    e.gateway.setLocked(true)
    const cancelRes = e.gateway.cancelAll(e.account, undefined, 'ui')
    expect(cancelRes).toMatchObject({ ok: true, counts: { canceled: 1, kept: 1, failed: 0 } })
    e.gateway.dropStaged(e.account)
    expect(e.ledger.queryAll({ kind: 'orders' }).find((o) => o.id === inc1.id)?.state).toBe('canceled')
    expect(e.ledger.queryAll({ kind: 'orders' }).find((o) => o.id === prot.id)?.state).toBe('working')
    expect(countIncreasing(e)).toBe(0)
    expect(e.gateway.place({ account: e.account, instrument: ref, side: 'buy', type: 'market', qty: '10' }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(e.gateway.reverse(e.account, ref, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(countIncreasing(e)).toBe(0)
  } finally {
    e.dispose()
  }

  // 4d. 交易锁存储损坏/不可读（fail-closed）：自动按上锁处理，拦截全部加仓与反手
  let time = FIVE_LINES_START
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => time })
  await ledger.ready
  const fake = createFakeReplayPort()
  const gw = createGateway({
    ledger,
    storage: {
      getItem: () => {
        throw new Error('storage corrupt')
      },
      setItem: () => {},
    },
    replay: fake.port,
    specFor: (r) => ({ ref: r, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' }),
    clock: utcClock,
    wallNow: () => time,
    riskPollMs: 0,
  })
  try {
    fake.start(1, time)
    const acc = gw.openReplayAccount({ name: 'corrupt-lock', currency: 'USDT', instrument: ref, initialCash: '10000' }).id!
    fake.feed(ref, [rawPrint(++time, 100, 100)])
    expect(gw.unreadable()).not.toBeNull()
    expect(gw.place({ account: acc, instrument: ref, side: 'buy', type: 'market', qty: '5' }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(gw.place({ account: acc, instrument: ref, side: 'sell', type: 'market', qty: '5' }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(ledger.queryAll({ kind: 'orders' }).filter((o) => o.accountId === acc).length).toBe(0)
  } finally {
    gw.dispose()
  }
})

// ----------------------------------------------------------------------------
// 底线 #5：一笔成交之后，现金、持仓、手续费三样对得上（FillConservation.antt）
// ----------------------------------------------------------------------------
test('五条底线 #5（三账守恒）：永续往返/反手、现货基础币扣费、A 股跨日成交后现金/持仓/手续费精确对账', async () => {
  // 5a. 永续多笔开仓 -> 加仓 -> 部分平仓 -> 全平 -> 开空 -> 反手全流程精确 Decimal 对账（replay 零滑点零费与带费双检）
  let time = FIVE_LINES_START
  const ref = 'BTC-USDT-SWAP.OKX'
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => time })
  await ledger.ready
  const memory = new Map<string, string>()
  const fake = createFakeReplayPort()
  const gw = createGateway({
    ledger,
    storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v) },
    replay: fake.port,
    specFor: (r) => ({ ref: r, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0' }),
    clock: utcClock,
    wallNow: () => time,
    riskPollMs: 0,
  })
  try {
    fake.start(1, time)
    const acc = gw.openReplayAccount({
      name: 'acct-3book',
      currency: 'USDT',
      instrument: ref,
      initialCash: '10000',
      commissionRate: '0.001',
    }).id!
    fake.feed(ref, [rawPrint(++time, 100, 1000)])

    // 0) 买限价 95 在 100 行情下不得提前成交（验证 crosses 买单价向）
    const lowBid = gw.place({ account: acc, instrument: ref, side: 'buy', type: 'limit', price: '95', qty: '5' }, 'ui')
    expect(lowBid.ok).toBe(true)
    fake.feed(ref, [rawPrint(++time, 100, 1000)])
    expect(ledger.derive().positions(acc)).toEqual([])
    expect(gw.cancel(lowBid.id!, 'ui').ok).toBe(true)

    // 1) 买 10 @ 100 -> fee = 10*100*0.001 = 1, pos = +10, rpnl = 0, bal = 9999
    expect(gw.place({ account: acc, instrument: ref, side: 'buy', type: 'market', qty: '10' }, 'ui').ok).toBe(true)
    fake.feed(ref, [rawPrint(++time, 100, 1000)])
    assertThreeBookConservation(ledger, acc, ref, 'USDT', '9999', '10', '1', '开多 10 @ 100')

    // 2) 加仓买 10 @ 120 -> fee += 1.2 (总 2.2), pos = +20, avg = 110, bal = 9997.8
    expect(gw.place({ account: acc, instrument: ref, side: 'buy', type: 'market', qty: '10' }, 'ui').ok).toBe(true)
    fake.feed(ref, [rawPrint(++time, 120, 1000)])
    assertThreeBookConservation(ledger, acc, ref, 'USDT', '9997.8', '20', '2.2', '加仓 10 @ 120')

    // 3) 部分平仓卖 5 @ 140 -> FIFO 先平 100 批次: rpnl = (140-100)*5 = +200, fee += 0.7 (总 2.9), pos = +15, bal = 10197.1
    expect(gw.place({ account: acc, instrument: ref, side: 'sell', type: 'market', qty: '5' }, 'ui').ok).toBe(true)
    fake.feed(ref, [rawPrint(++time, 140, 1000)])
    assertThreeBookConservation(ledger, acc, ref, 'USDT', '10197.1', '15', '2.9', '部分平 5 @ 140')

    // 4) 全平卖 15 @ 130 -> FIFO 平剩余 5@100 (+150) + 10@120 (+100) = +250 (总 rpnl = +450), fee += 1.95 (总 4.85), pos = 0, bal = 10445.15
    expect(gw.place({ account: acc, instrument: ref, side: 'sell', type: 'market', qty: '15' }, 'ui').ok).toBe(true)
    fake.feed(ref, [rawPrint(++time, 130, 1000)])
    assertThreeBookConservation(ledger, acc, ref, 'USDT', '10445.15', '0', '4.85', '全平 15 @ 130')

    // 5) 开空卖 10 @ 130 -> fee += 1.3 (总 6.15), pos = -10, bal = 10443.85
    expect(gw.place({ account: acc, instrument: ref, side: 'sell', type: 'market', qty: '10' }, 'ui').ok).toBe(true)
    fake.feed(ref, [rawPrint(++time, 130, 1000)])
    assertThreeBookConservation(ledger, acc, ref, 'USDT', '10443.85', '-10', '6.15', '开空 10 @ 130')

    // 6) 平空买 10 @ 110 -> rpnl += (130-110)*10 = +200 (总 +650), fee += 1.1 (总 7.25), pos = 0, bal = 10642.75
    expect(gw.place({ account: acc, instrument: ref, side: 'buy', type: 'market', qty: '10' }, 'ui').ok).toBe(true)
    fake.feed(ref, [rawPrint(++time, 110, 1000)])
    assertThreeBookConservation(ledger, acc, ref, 'USDT', '10642.75', '0', '7.25', '平空 10 @ 110')
  } finally {
    gw.dispose()
  }

  // 5b. 现货基础币扣费（pairing.ts:116-129）：买 10 BTC @ 100 扣 0.1 BTC 手续费 -> 实得持仓 9.9 BTC，计价币费 10 USDT，再全卖 9.9 @ 120 扣 1 USDT -> 精确三账守恒
  const sp = await lab({ ref: 'BTC-USDT.OKX', kind: 'spot', min: 0.001, step: 0.001, band: 1, long: 0, today: 0, short: 0 })
  try {
    const startBal = dec(sp.ledger.derive().summary(sp.account)!.balance)
    const write = sp.ledger.claimAdapter('proof-spot')
    const w1 = write({
      type: 'trade.add',
      account: sp.account,
      trades: [
        {
          instrument: 'BTC-USDT.OKX',
          side: 'buy',
          qty: '10',
          price: '100',
          time: FIVE_LINES_START + 1,
          fees: [{ currency: 'BTC', amount: '0.1' }],
        },
      ],
    })
    expect(w1.ok).toBe(true)
    // effQty = 10 - 0.1 = 9.9, effFee = 0.1 * 100 = 10 USDT, balance = startBal - 10
    assertThreeBookConservation(sp.ledger, sp.account, 'BTC-USDT.OKX', 'USDT', startBal.minus(10).toFixed(), '9.9', '10', '现货基础币扣费买入')
    const w2 = write({
      type: 'trade.add',
      account: sp.account,
      trades: [
        {
          instrument: 'BTC-USDT.OKX',
          side: 'sell',
          qty: '9.9',
          price: '120',
          time: FIVE_LINES_START + 2,
          fees: [{ currency: 'USDT', amount: '1' }],
        },
      ],
    })
    expect(w2.ok).toBe(true)
    // rpnl = (120 - 100) * 9.9 = 198, totalFees = 10 + 1 = 11, balance = startBal + 198 - 11 = startBal + 187, pos = 0
    assertThreeBookConservation(sp.ledger, sp.account, 'BTC-USDT.OKX', 'USDT', startBal.plus(187).toFixed(), '0', '11', '现货全平精确守恒')
  } finally {
    sp.dispose()
  }

  // 5c. A 股模拟撮合跨日买卖往返三账守恒
  const a = await lab({ ref: '600519.XSHG', kind: 'stock', min: 100, step: 100, band: 1, long: 0, today: 0, short: 0 })
  try {
    expect(a.gateway.place({ account: a.account, instrument: '600519.XSHG', side: 'buy', type: 'limit', price: '10', qty: '200' }, 'ui').ok).toBe(true)
    a.print(9.9, 500)
    a.next()
    expect(a.gateway.place({ account: a.account, instrument: '600519.XSHG', side: 'sell', type: 'limit', price: '10.5', qty: '200' }, 'ui').ok).toBe(true)
    a.print(10.6, 500)
    const derived = a.ledger.derive()
    const summary = derived.summary(a.account)!
    const ccy = summary.currency
    const cf = a.ledger
      .queryAll({ kind: 'cashflows' })
      .filter((c) => c.accountId === a.account && c.currency === ccy)
      .reduce((acc, c) => acc.plus(dec(c.amount)), dec('0'))
    const bal = dec(summary.balance)
    const rpnl = dec(summary.closedPnl.find((b) => b.currency === ccy)?.amount ?? '0')
    const fees = dec(summary.fees.find((b) => b.currency === ccy)?.amount ?? '0')
    expect(bal.eq(cf.plus(rpnl).minus(fees)), 'A 股三账守恒').toBe(true)
    expect(rpnl.gt(0), 'A 股低买高卖已实现盈亏 > 0').toBe(true)
    expect(fees.gt(0), 'A 股双边费用必须大于 0').toBe(true)
    // 核对 A 股买入无印花税、卖出收印花税，且每笔佣金受最低 5 元保底约束
    const aTrades = a.ledger.queryAll({ kind: 'trades' }).filter((tr) => tr.accountId === a.account)
    const buyTr = aTrades.find((tr) => tr.side === 'buy')!
    const sellTr = aTrades.find((tr) => tr.side === 'sell')!
    expect(buyTr.fees.find((f) => f.kind === 'commission')?.amount, 'A 股小额买单按最低佣金 5 元收').toBe('5')
    expect(buyTr.fees.find((f) => f.kind === 'tax'), 'A 股买入不收印花税').toBeUndefined()
    expect(sellTr.fees.find((f) => f.kind === 'commission')?.amount, 'A 股小额卖单按最低佣金 5 元收').toBe('5')
    expect(dec(sellTr.fees.find((f) => f.kind === 'tax')?.amount ?? '0').gt(0), 'A 股卖出必收印花税').toBe(true)
    expect(derived.positions(a.account).filter((r) => dec(r.qty).abs().gt(0))).toEqual([])
  } finally {
    a.dispose()
  }
})

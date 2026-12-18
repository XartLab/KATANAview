// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  createLedger,
  createMemoryPort,
  type Account,
  type InstrumentInput,
  type Order,
  type PositionRow,
} from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { PaperFeed, PaperRules, RawPrint, Venue, VenueOrderChange, VenueOrderIn, VenueUpdate } from './types.ts'
import type { ExchangeIdentity } from './venue-reports.ts'

// 挂着的入场单上挂止盈止损（setBrackets）：模拟盘场所自己认腿（量跟入场单成交走、二选一），
// 交易所桩（OKX 那样声明 nativeBracket）上没带腿下的单由网关代管：入场单成交了才按成交量发只减仓单。

const PERP = 'C1USDT.P'
const SPEC: InstrumentInput = {
  ref: PERP,
  kind: 'linear',
  base: 'C1',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0',
}
const T0 = Date.UTC(2026, 11, 18, 2)

async function paper() {
  let counter = 0
  let now = T0
  const tapes = new Set<(prints: RawPrint[]) => void>()
  const feed: PaperFeed = {
    now: () => now,
    tape: (_instrument, onPrints) => {
      tapes.add(onPrints)
      return () => void tapes.delete(onPrints)
    },
  }
  const rules: PaperRules = {
    market: () => 'crypto',
    ashare: () => ({ ok: false, code: 'unknown', message: { id: 'test.no', message: '不是 A 股' } }),
    sealed: () => null,
  }
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => now,
    newId: () => `l${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: createFakeReplayPort().port,
    paper: { feed, rules },
    specFor: (ref) => (ref === PERP ? SPEC : null),
    newId: () => `g${++counter}`,
    wallNow: () => now,
    riskPollMs: 0,
  })
  const opened = gateway.openPaperAccount({ name: '模拟', market: 'crypto', initialCash: '100000' })
  if (!opened.ok) throw new Error(why(opened))
  const account = opened.id!
  /** 一笔逐笔成交：amount 是这一笔能吃掉多少。 */
  const print = (price: number, amount = 1e9) => {
    now += 1000
    for (const listener of tapes) listener([{ id: `p${now}`, time: now, price, amount, side: 'unknown' }])
  }
  const order = (id: string) => (ledger.queryAll({ kind: 'orders' }) as Order[]).find((item) => item.id === id)!
  const held = () =>
    (ledger.derive().positions() as PositionRow[]).find((row) => row.accountId === account && row.instrument === PERP)
      ?.qty ?? '0'
  const buy = (qty = '2', price = '100'): string => {
    const placed = gateway.place({ account, instrument: PERP, side: 'buy', type: 'limit', qty, price }, 'ui')
    if (!placed.ok) throw new Error(why(placed))
    return placed.id!
  }
  return { gateway, ledger, account, print, order, held, buy }
}

describe('模拟盘：挂着的限价买单上挂止盈止损', () => {
  it('挂上去：两条腿指着入场单、方向相反、还没成交；入场单照常挂着', async () => {
    const env = await paper()
    env.print(105)
    const entry = env.buy()
    const result = env.gateway.setBrackets(entry, { takeProfit: '110', stopLoss: '95' }, 'ui')
    expect(result).toMatchObject({ ok: true })
    const [tp, sl] = result.ok ? result.ids!.map(env.order) : []
    expect(tp).toMatchObject({ side: 'sell', type: 'limit', price: '110', state: 'working', parentId: entry })
    expect(sl).toMatchObject({ side: 'sell', type: 'stop', stopPrice: '95', state: 'working', parentId: entry })
    expect(env.order(entry).state).toBe('working')
    // 入场单没成交，腿睡着：价穿过止盈也不成交
    env.print(112)
    expect(env.order(tp!.id).state).toBe('working')
  })

  it('改价、撤一边：setBrackets 与图上直接改腿、点 ✕（amend / cancel 转给它）一样', async () => {
    const env = await paper()
    env.print(105)
    const entry = env.buy()
    const ids = env.gateway.setBrackets(entry, { takeProfit: '110', stopLoss: '95' }, 'ui')
    const [tp, sl] = ids.ok ? ids.ids! : []
    expect(env.gateway.setBrackets(entry, { takeProfit: '112' }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(tp).price).toBe('112')
    expect(env.gateway.amend(sl, { stopPrice: '96' }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(sl).stopPrice).toBe('96')
    // 止损挪到入场价上面：跟下单时一样按入场价判，拒
    expect(env.gateway.amend(sl, { stopPrice: '101' }, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    expect(env.gateway.cancel(tp, 'ui')).toMatchObject({ ok: true })
    expect(env.order(tp).state).toBe('canceled')
    expect(env.gateway.setBrackets(entry, { stopLoss: null }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(sl).state).toBe('canceled')
    expect(env.order(entry).state).toBe('working')
  })

  it('入场单分批成交，止盈能平的量跟着长；止盈成交完，止损撤（二选一）', async () => {
    const env = await paper()
    env.print(105)
    const entry = env.buy()
    const ids = env.gateway.setBrackets(entry, { takeProfit: '110', stopLoss: '95' }, 'ui')
    const [tp, sl] = ids.ok ? ids.ids! : []
    env.print(99.9, 1)
    expect(env.order(entry)).toMatchObject({ state: 'partial', filledQty: '1' })
    // 到了止盈价：只平掉已成交的那 1
    env.print(110.5)
    expect(env.order(tp)).toMatchObject({ state: 'partial', filledQty: '1' })
    expect(env.order(sl).state).toBe('working')
    env.print(99.9)
    expect(env.order(entry).state).toBe('filled')
    env.print(110.5)
    expect(env.order(tp)).toMatchObject({ state: 'filled', filledQty: '2' })
    expect(env.order(sl).state).toBe('canceled')
    expect(env.held()).toBe('0')
  })

  it('打到止损：止盈撤', async () => {
    const env = await paper()
    env.print(105)
    const entry = env.buy('1')
    const ids = env.gateway.setBrackets(entry, { takeProfit: '110', stopLoss: '95' }, 'ui')
    const [tp, sl] = ids.ok ? ids.ids! : []
    env.print(99.9)
    env.print(94.5)
    expect(env.order(sl).state).toBe('filled')
    expect(env.order(tp).state).toBe('canceled')
  })

  it('入场单一手没成交就撤了：腿跟着撤；成交过一部分再撤，腿留着保护已成交的', async () => {
    const env = await paper()
    env.print(105)
    const first = env.buy()
    const legs = env.gateway.setBrackets(first, { takeProfit: '110', stopLoss: '95' }, 'ui')
    expect(env.gateway.cancel(first, 'ui')).toMatchObject({ ok: true })
    for (const id of legs.ok ? legs.ids! : []) expect(env.order(id).state).toBe('canceled')

    const second = env.buy()
    const kept = env.gateway.setBrackets(second, { stopLoss: '95' }, 'ui')
    env.print(99.9, 1)
    env.gateway.cancel(second, 'ui')
    const [sl] = kept.ok ? kept.ids! : []
    expect(env.order(second).state).toBe('canceled')
    expect(env.order(sl).state).toBe('working')
    env.print(94.5)
    // 平掉已成交的 1，剩下的量没有可平的仓位了，收掉
    expect(env.order(sl)).toMatchObject({ filledQty: '1', state: 'canceled' })
    expect(env.held()).toBe('0')
  })

  it('拒：止盈在入场价错的一边、腿上再挂、没东西可设、锁着时撤止损', async () => {
    const env = await paper()
    env.print(105)
    const entry = env.buy()
    expect(env.gateway.setBrackets(entry, { takeProfit: '99' }, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    const legs = env.gateway.setBrackets(entry, { stopLoss: '95' }, 'ui')
    const [sl] = legs.ok ? legs.ids! : []
    expect(env.gateway.setBrackets(sl, { takeProfit: '90' }, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    expect(env.gateway.setBrackets(entry, {}, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    env.gateway.setLocked(true)
    expect(env.gateway.setBrackets(entry, { stopLoss: null }, 'ui')).toMatchObject({ ok: false, code: 'locked' })
    expect(env.gateway.setBrackets(entry, { stopLoss: '97' }, 'ui')).toMatchObject({ ok: true })
  })

  it('下单面板带止盈止损下的单，跟挂着以后再挂是同一套腿：能用 setBrackets 改', async () => {
    const env = await paper()
    env.print(105)
    const placed = env.gateway.place(
      { account: env.account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '100', takeProfit: '110' },
      'ui',
    )
    const [entryId, tp] = placed.ok ? placed.ids! : []
    expect(env.order(tp)).toMatchObject({ parentId: entryId, exchangeOrderId: `bracket:${entryId}` })
    expect(env.gateway.setBrackets(entryId, { takeProfit: '111', stopLoss: '96' }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(tp).price).toBe('111')
  })
})

// ---- 交易所桩：网关代管、交易所侧那一对 ----

const IDENTITY: ExchangeIdentity = { provider: 'okx', ref: 'okx:1:demo', env: 'demo', name: 'OKX 1', currency: 'USDT' }

async function exchange(stub: Partial<Venue> = {}) {
  const sent: VenueOrderIn[] = []
  const amended: { id: string; patch: unknown }[] = []
  const canceled: string[] = []
  const brackets: { entry: string; legs: unknown }[] = []
  let listener: ((update: VenueUpdate) => void) | null = null
  let counter = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0,
    newId: () => `l${++counter}`,
  })
  await ledger.ready
  const order = (id: string) => (ledger.queryAll({ kind: 'orders' }) as Order[]).find((item) => item.id === id)!
  const change = (id: string, patch: Partial<VenueOrderChange>): VenueOrderChange => ({
    orderId: id,
    state: order(id).state,
    filledQty: order(id).filledQty,
    avgPrice: order(id).avgPrice,
    endedAt: null,
    ...patch,
  })
  const venue = {
    id: 'stub',
    source: 'sim',
    nativeBracket: true,
    check: () => ({ ok: true }),
    now: () => T0,
    configure: () => {},
    submit: (input: VenueOrderIn) => {
      sent.push(input)
      return { ok: true }
    },
    amend: (id: string, patch: unknown) => {
      amended.push({ id, patch })
      return { ok: true, update: { fills: [], orders: [change(id, patch as Partial<VenueOrderChange>)] } }
    },
    cancel: (id: string) => {
      canceled.push(id)
      return { ok: true, update: { fills: [], orders: [change(id, { state: 'canceled', endedAt: T0 })] } }
    },
    amendBracket: (entry: string, legs: unknown) => {
      brackets.push({ entry, legs })
      return { ok: true, pending: true }
    },
    restore: () => ({ ok: true }),
    knows: () => true,
    lastTime: () => T0,
    watch: () => {},
    lastPrice: () => '100',
    dispose: () => {},
    onUpdate: (next: (update: VenueUpdate) => void) => {
      listener = next
      return () => {}
    },
    ...stub,
  } as Venue
  const memory = new Map<string, string>()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: createFakeReplayPort().port,
    specFor: (ref) => (ref === PERP ? SPEC : null),
    wallNow: () => T0 + 1000,
    riskPollMs: 0,
    venues: [() => venue],
  })
  gateway.reports.snapshot(IDENTITY, {
    orders: [],
    fills: [],
    positions: [],
    balances: null,
    hedge: false,
    at: T0,
  })
  const [account] = ledger.queryAll({ kind: 'accounts' }) as Account[]
  const emit = (orders: VenueOrderChange[]) => listener!({ fills: [], orders })
  const fill = (id: string, filledQty: string) =>
    emit([change(id, { filledQty, state: filledQty === order(id).qty ? 'filled' : 'partial', avgPrice: '100' })])
  const place = (extra: Record<string, unknown> = {}) =>
    gateway.place(
      { account: account!.id, instrument: PERP, side: 'buy', type: 'limit', qty: '2', price: '100', ...extra },
      'ui',
    )
  const buy = (): string => {
    const placed = place()
    if (!placed.ok) throw new Error(why(placed))
    return placed.id!
  }
  return { gateway, sent, amended, canceled, brackets, order, fill, emit, change, buy, place }
}

describe('交易所：下单时没带腿的入场单，网关代管止盈止损', () => {
  it('挂上去先留在台账，不发；入场单成交一部分，按成交量发只减仓单；再成交，腿的量跟着长', async () => {
    const env = await exchange()
    const entry = env.buy()
    const legs = env.gateway.setBrackets(entry, { takeProfit: '110', stopLoss: '95' }, 'ui')
    const [tp, sl] = legs.ok ? legs.ids! : []
    expect(env.sent.map((item) => item.id)).toEqual([entry])
    expect(env.order(tp)).toMatchObject({ state: 'working', exchangeOrderId: `held:${entry}` })
    expect(env.brackets).toHaveLength(0)

    env.fill(entry, '1')
    const out = env.sent.slice(1)
    expect(out.map((item) => [item.id, item.qty, item.reduceOnly, item.link])).toEqual([
      [tp, '1', true, null],
      [sl, '1', true, null],
    ])
    expect(env.order(sl)).toMatchObject({ qty: '1', exchangeOrderId: `emul:${entry}` })

    env.fill(entry, '2')
    expect(env.amended).toEqual([
      { id: tp, patch: { qty: '2' } },
      { id: sl, patch: { qty: '2' } },
    ])
    expect(env.order(tp).qty).toBe('2')
  })

  it('一条腿成交完，另一条经场所撤；入场单没成交就撤了，台账里等着的腿直接记撤销、不发', async () => {
    const env = await exchange()
    const entry = env.buy()
    const legs = env.gateway.setBrackets(entry, { takeProfit: '110', stopLoss: '95' }, 'ui')
    const [tp, sl] = legs.ok ? legs.ids! : []
    env.fill(entry, '2')
    env.fill(tp, '2')
    expect(env.canceled).toEqual([sl])
    expect(env.order(sl).state).toBe('canceled')

    const other = env.buy()
    const waiting = env.gateway.setBrackets(other, { stopLoss: '95' }, 'ui')
    const before = env.sent.length
    env.emit([env.change(other, { state: 'canceled', endedAt: T0 })])
    expect(env.order(waiting.ok ? waiting.ids![0] : '').state).toBe('canceled')
    expect(env.sent.length).toBe(before)
  })

  it('还没发的腿改价只改台账；撤一边不碰场所', async () => {
    const env = await exchange()
    const entry = env.buy()
    const legs = env.gateway.setBrackets(entry, { takeProfit: '110', stopLoss: '95' }, 'ui')
    const [tp, sl] = legs.ok ? legs.ids! : []
    expect(env.gateway.amend(tp, { price: '115' }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(tp).price).toBe('115')
    expect(env.gateway.cancel(sl, 'ui')).toMatchObject({ ok: true })
    expect(env.order(sl).state).toBe('canceled')
    expect(env.amended).toHaveLength(0)
    expect(env.canceled).toHaveLength(0)
  })
})

describe('交易所：下单时就带了腿的入场单，改交易所侧那一对', () => {
  it('加、改、撤都经 amendBracket 一个请求，新加的腿先在台账里有号', async () => {
    const env = await exchange()
    const placed = env.place({ stopLoss: '95' })
    const [entryId, sl] = placed.ok ? placed.ids! : []
    const result = env.gateway.setBrackets(entryId, { takeProfit: '110', stopLoss: '96' }, 'ui')
    const [tp] = result.ok ? result.ids! : []
    expect(env.brackets).toEqual([
      { entry: entryId, legs: { takeProfit: { id: tp, price: '110' }, stopLoss: { id: sl, stopPrice: '96' } } },
    ])
    expect(env.order(tp)).toMatchObject({ exchangeOrderId: `bracket:${entryId}`, parentId: entryId })
    env.gateway.setBrackets(entryId, { takeProfit: null }, 'ui')
    expect(env.brackets[1]).toEqual({ entry: entryId, legs: { takeProfit: null } })
  })

  it('场所声明 none（QMT）：拒，台账里不多出腿', async () => {
    const env = await exchange({ brackets: 'none', nativeBracket: false })
    const entry = env.buy()
    expect(env.gateway.setBrackets(entry, { takeProfit: '110' }, 'ui')).toMatchObject({ ok: false, code: 'venue' })
    expect(env.place({ takeProfit: '110' })).toMatchObject({ ok: false, code: 'venue' })
  })
})

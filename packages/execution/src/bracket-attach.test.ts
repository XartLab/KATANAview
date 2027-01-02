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
  qtyStep: '1',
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
    settled: () => null,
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
  const print = (price: number, amount = 1e9, mark?: number) => {
    now += 1000
    for (const listener of tapes)
      listener([{ id: `p${now}`, time: now, price, amount, side: 'unknown', ...(mark === undefined ? {} : { mark }) }])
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
    expect(env.order(sl)).toMatchObject({ qty: '1', state: 'working' })
    env.print(94.5)
    // 撤余单时已缩到实际成交的 1，止损平掉这一手就是全成。
    expect(env.order(sl)).toMatchObject({ qty: '1', filledQty: '1', state: 'filled' })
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

describe('模拟盘：止盈止损的触发价类型', () => {
  /** 入场单成交，腿醒着。 */
  const filledEntry = async (legs: Record<string, string>) => {
    const env = await paper()
    env.print(105)
    const entry = env.buy('1')
    const result = env.gateway.setBrackets(entry, legs, 'ui')
    env.print(99.9)
    const ids = result.ok ? result.ids! : []
    return { env, entry, ids }
  }

  it('止损按标记价触发：最新价穿了、标记价没到不触发，标记价到了才触发；没有标记价按最新价', async () => {
    const { env, ids } = await filledEntry({ stopLoss: '95', stopLossTrigger: 'mark' })
    const [sl] = ids
    expect(env.order(sl)).toMatchObject({ triggerPxType: 'mark', state: 'working' })
    env.print(94, 1e9, 96)
    expect(env.order(sl).state).toBe('working')
    env.print(94, 1e9, 94.5)
    expect(env.order(sl).state).toBe('filled')

    const last = await filledEntry({ stopLoss: '95', stopLossTrigger: 'mark' })
    last.env.print(94)
    expect(last.env.order(last.ids[0]).state).toBe('filled')
  })

  it('止盈按标记价触发：标记价没到限价，最新价到了也不成交', async () => {
    const { env, ids } = await filledEntry({ takeProfit: '110', takeProfitTrigger: 'mark' })
    const [tp] = ids
    env.print(111, 1e9, 109)
    expect(env.order(tp).state).toBe('working')
    env.print(111, 1e9, 110)
    expect(env.order(tp).state).toBe('filled')
  })

  it('默认最新价：最新价腿不落字段；改成标记价再改回，字段随之有无（入场单挂着时转给 setBrackets，成交后直接改腿）', async () => {
    const env = await paper()
    env.print(105)
    const entry = env.buy('1')
    const legs = env.gateway.setBrackets(entry, { stopLoss: '95' }, 'ui')
    const [sl] = legs.ok ? legs.ids! : []
    expect(env.order(sl).triggerPxType).toBeUndefined()
    // 只改类型、不给价：价取现有的
    expect(env.gateway.setBrackets(entry, { stopLossTrigger: 'mark' }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(sl)).toMatchObject({ triggerPxType: 'mark', stopPrice: '95' })
    expect(env.gateway.amend(sl, { triggerPxType: 'last' }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(sl).triggerPxType).toBeUndefined()
    env.print(99.9)
    expect(env.gateway.amend(sl, { triggerPxType: 'mark' }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(sl)).toMatchObject({ triggerPxType: 'mark', stopPrice: '95' })
    env.print(94, 1e9, 96)
    expect(env.order(sl).state).toBe('working')
    expect(env.gateway.amend(sl, { triggerPxType: 'last' }, 'ui')).toMatchObject({ ok: true })
    expect(env.order(sl).triggerPxType).toBeUndefined()
    env.print(94, 1e9, 96)
    expect(env.order(sl).state).toBe('filled')
    expect(env.gateway.amend(entry, { triggerPxType: 'mark' }, 'ui')).toMatchObject({ ok: false })
  })

  it('下单时带的止盈止损、持仓上的保护单都能选；模拟盘没有指数价，拒', async () => {
    const env = await paper()
    env.print(105)
    const placed = env.gateway.place(
      {
        account: env.account,
        instrument: PERP,
        side: 'buy',
        type: 'limit',
        qty: '1',
        price: '100',
        stopLoss: '95',
        stopLossTrigger: 'mark',
      },
      'ui',
    )
    expect(placed).toMatchObject({ ok: true })
    expect(env.order(placed.ok ? placed.ids![1] : '').triggerPxType).toBe('mark')
    expect(
      env.gateway.place(
        {
          account: env.account,
          instrument: PERP,
          side: 'buy',
          type: 'limit',
          qty: '1',
          price: '100',
          stopLoss: '95',
          stopLossTrigger: 'index',
        },
        'ui',
      ),
    ).toMatchObject({ ok: false, code: 'invalid' })

    env.print(99.9)
    env.buy('1')
    env.print(99.9)
    // 加仓后原附件只覆盖首笔，不能直接叠挂整仓止损。先明确撤掉它，再验证持仓保护的触发价类型。
    const input = { stopLoss: '90', stopLossTrigger: 'mark' } as const
    expect(env.gateway.setProtection(env.account, PERP, input, 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    expect(env.gateway.cancel(placed.ok ? placed.ids![1] : '', 'ui')).toMatchObject({ ok: true })
    const protect = env.gateway.setProtection(env.account, PERP, input, 'ui')
    expect(protect).toMatchObject({ ok: true })
    const mine = (env.ledger.queryAll({ kind: 'orders' }) as Order[]).find(
      (item) => item.comment.startsWith('保护单') && item.state === 'working',
    )
    expect(mine).toMatchObject({ qty: '2', stopPrice: '90', triggerPxType: 'mark' })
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
  const emit = (orders: VenueOrderChange[], bracketSettled?: string) =>
    listener!({ fills: [], orders, ...(bracketSettled ? { bracketSettled } : {}) })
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
      // 先发止损
      [sl, '1', true, null],
      [tp, '1', true, null],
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
      {
        entry: entryId,
        legs: { takeProfit: { id: tp, price: '110', fresh: true }, stopLoss: { id: sl, stopPrice: '96' } },
      },
    ])
    expect(env.order(tp)).toMatchObject({ exchangeOrderId: `bracket:${entryId}`, parentId: entryId })
    expect(env.gateway.setBrackets(entryId, { takeProfit: null }, 'ui')).toMatchObject({ ok: false, code: 'venue' })
    env.emit([env.change(tp, { price: '110' }), env.change(sl, { stopPrice: '96' })], entryId)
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

describe('交易所：触发价类型', () => {
  const all = { triggerPxTypes: ['last', 'mark', 'index'] as const }

  it('下单时带的腿：类型随 bracket 发给场所，台账的腿记着', async () => {
    const env = await exchange(all)
    const placed = env.place({ takeProfit: '110', takeProfitTrigger: 'index', stopLoss: '95', stopLossTrigger: 'mark' })
    const [entryId, tp, sl] = placed.ok ? placed.ids! : []
    expect(env.sent[0].bracket).toEqual({
      takeProfit: { id: tp, price: '110', triggerPxType: 'index' },
      stopLoss: { id: sl, stopPrice: '95', triggerPxType: 'mark' },
    })
    expect(env.order(tp)).toMatchObject({ triggerPxType: 'index', parentId: entryId })
    expect(env.order(sl).triggerPxType).toBe('mark')
  })

  it('场所只有最新价（QMT 一类）：选别的拒', async () => {
    const env = await exchange()
    expect(env.place({ stopLoss: '95', stopLossTrigger: 'mark' })).toMatchObject({ ok: false, code: 'invalid' })
  })

  it('随单挂的那一对改类型：amendBracket 带上类型，没给的现有腿带台账里记着的', async () => {
    const env = await exchange(all)
    const placed = env.place({ stopLoss: '95', stopLossTrigger: 'mark' })
    const [entryId, sl] = placed.ok ? placed.ids! : []
    env.gateway.setBrackets(entryId, { takeProfit: '110', takeProfitTrigger: 'index', stopLoss: '96' }, 'ui')
    const legs = env.brackets[0].legs as Record<string, { id: string; triggerPxType?: string }>
    expect(legs.takeProfit.triggerPxType).toBe('index')
    expect(legs.stopLoss).toMatchObject({ id: sl, stopPrice: '96', triggerPxType: 'mark' })
  })

  it('网关代管的腿：止损带类型发出去；止盈是只减仓限价，只能最新价，拒', async () => {
    const env = await exchange(all)
    const entry = env.buy()
    expect(env.gateway.setBrackets(entry, { takeProfit: '110', takeProfitTrigger: 'mark' }, 'ui')).toMatchObject({
      ok: false,
      code: 'invalid',
    })
    const legs = env.gateway.setBrackets(entry, { stopLoss: '95', stopLossTrigger: 'mark' }, 'ui')
    const [sl] = legs.ok ? legs.ids! : []
    env.fill(entry, '1')
    expect(env.sent.find((item) => item.id === sl)).toMatchObject({ triggerPxType: 'mark', reduceOnly: true })
  })
})

describe('交易所：挂单上加止盈止损，撤了重挂带随单的', () => {
  const all = { triggerPxTypes: ['last', 'mark', 'index'] as const }
  it('TWAP 父单追加随单止损前拒绝，原单不撤也不重挂', async () => {
    const env = await exchange({ id: 'okx' })
    const slice = { kind: 'twap', szLimit: '1', pxLimit: '100', timeInterval: '60', pxSpread: '0' }
    const placed = env.place({ qty: '10', slice })
    if (!placed.ok) throw Error(why(placed))
    const id = placed.id!
    expect(env.gateway.cancel(id, 'ui', undefined, true)).toMatchObject({ ok: false, code: 'invalid' })
    expect(env.gateway.setBrackets(id, { stopLoss: '95' }, 'ui').ok).toBe(false)
    const result = env.gateway.setBrackets(id, { stopLoss: '95', nativeAttach: true }, 'ui')
    expect(result.ok).toBe(false)
    expect(env.canceled).toEqual([])
    expect(env.sent).toHaveLength(1)
    expect(env.order(id)).toMatchObject({ state: 'working', slice: { method: slice } })
  })

  it('设置开着、入场单没成交：撤了，撤成了重挂一张带随单止盈止损的，腿不由网关代管', async () => {
    const env = await exchange(all)
    const entry = env.buy()
    const result = env.gateway.setBrackets(
      entry,
      { takeProfit: '110', takeProfitTrigger: 'mark', stopLoss: '95', nativeAttach: true },
      'ui',
    )
    expect(result).toMatchObject({ ok: true })
    expect(env.canceled).toEqual([entry])
    expect(env.order(entry).state).toBe('canceled')
    const again = env.sent[1]
    expect(again).toMatchObject({ side: 'buy', type: 'limit', qty: '2', price: '100' })
    expect(again.bracket?.takeProfit).toMatchObject({ price: '110', triggerPxType: 'mark' })
    expect(again.bracket?.stopLoss).toMatchObject({ stopPrice: '95' })
    expect(env.order(again.id)).toMatchObject({ state: 'working' })
    expect(env.order(again.bracket!.takeProfit!.id).exchangeOrderId).toBe(`bracket:${again.id}`)
  })

  it('设置没开、已有成交、已挂过腿：不换，照旧网关代管', async () => {
    const off = await exchange()
    const first = off.buy()
    expect(off.gateway.setBrackets(first, { stopLoss: '95' }, 'ui')).toMatchObject({ ok: true })
    expect(off.canceled).toHaveLength(0)
    expect(off.order(first).state).toBe('working')

    const filled = await exchange()
    const second = filled.buy()
    filled.fill(second, '1')
    expect(filled.gateway.setBrackets(second, { stopLoss: '95', nativeAttach: true }, 'ui')).toMatchObject({ ok: true })
    expect(filled.canceled).toHaveLength(0)

    const legged = await exchange()
    const third = legged.buy()
    legged.gateway.setBrackets(third, { stopLoss: '95' }, 'ui')
    legged.gateway.setBrackets(third, { takeProfit: '110', nativeAttach: true }, 'ui')
    expect(legged.canceled).toHaveLength(0)
  })

  it('撤的时候已经有成交：不重挂', async () => {
    let env!: Awaited<ReturnType<typeof exchange>>
    env = await exchange({
      cancel: (id: string) => {
        env.canceled.push(id)
        return { ok: true, pending: true }
      },
    })
    const entry = env.buy()
    env.gateway.setBrackets(entry, { stopLoss: '95', nativeAttach: true }, 'ui')
    env.emit([env.change(entry, { state: 'canceled', filledQty: '1', endedAt: T0 })])
    expect(env.sent).toHaveLength(1)
  })

  it('带随单止盈止损重挂被场所拒：不再自动发出没有保护的入场单', async () => {
    let first = true
    const env = await exchange({
      submit: (input: VenueOrderIn) => {
        if (input.bracket && first) {
          first = false
          return { ok: false, code: 'invalid', message: { id: 'test.no', message: '不行' } }
        }
        env.sent.push(input)
        return { ok: true }
      },
    } as Partial<Venue>)
    const entry = env.buy()
    env.gateway.setBrackets(entry, { stopLoss: '95', nativeAttach: true }, 'ui')
    expect(env.sent.map((order) => order.id)).toEqual([entry])
  })
})

describe('现货/不可做空卖单在上锁或风控锁下不得通过 setBrackets 新增买单腿（#4021）', () => {
  const SPOT_REF = 'BTC-USDT.OKX'
  const SPOT_SPEC: InstrumentInput = {
    ref: SPOT_REF,
    kind: 'spot',
    base: 'BTC',
    quote: 'USDT',
    tickSize: '0.1',
    contractSize: '1',
    qtyStep: '0.01',
    allowShort: false,
  }

  async function spotPaper() {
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
      settled: () => null,
      sealed: () => null,
    }
    const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => now })
    await ledger.ready
    const memory = new Map<string, string>()
    const gateway = createGateway({
      ledger,
      storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v) },
      replay: createFakeReplayPort().port,
      paper: { feed, rules },
      specFor: (ref) => (ref === SPOT_REF ? SPOT_SPEC : ref === PERP ? SPEC : null),
      wallNow: () => now,
      riskPollMs: 0,
    })
    const opened = gateway.openPaperAccount({ name: 'spot-lock', market: 'crypto', initialCash: '100000' })
    if (!opened.ok) throw new Error(opened.message.message)
    const account = opened.id!
    const tick = (price: number, amount = 100) => {
      now += 1000
      for (const listener of tapes) listener([{ id: `p${++counter}`, price, amount, time: now, side: 'buy' }])
    }
    // 先开多 100 BTC @ 10
    expect(gateway.place({ account, instrument: SPOT_REF, side: 'buy', type: 'market', qty: '100' }, 'ui').ok).toBe(
      true,
    )
    tick(10, 500)
    // 挂一张现货限价卖单（qty 20 @ 12）
    const sell = gateway.place(
      { account, instrument: SPOT_REF, side: 'sell', type: 'limit', price: '12', qty: '20' },
      'ui',
    )
    if (!sell.ok) throw new Error(sell.message.message)
    const liveBuys = () =>
      (ledger.queryAll({ kind: 'orders' }) as Order[]).filter(
        (o) => o.accountId === account && o.side === 'buy' && (o.state === 'working' || o.state === 'partial'),
      )
    return { ledger, gateway, account, sellId: sell.id!, tick, liveBuys }
  }

  it('手动上锁后，给现货卖单挂止盈/止损买腿必拒（locked），且不产生任何买单；撤掉已有买腿仍放行', async () => {
    const env = await spotPaper()
    try {
      // 未锁时先挂一条止盈买腿，测试锁后撤腿仍允许、加/改腿必拒
      expect(env.gateway.setBrackets(env.sellId, { takeProfit: '9' }, 'ui').ok).toBe(true)
      expect(env.liveBuys()).toHaveLength(1)
      env.gateway.setLocked(true)
      // 锁后撤掉已有买腿允许
      expect(env.gateway.setBrackets(env.sellId, { takeProfit: null }, 'ui').ok).toBe(true)
      expect(env.liveBuys()).toHaveLength(0)
      // 锁后新增止盈/止损买腿必拒
      expect(env.gateway.setBrackets(env.sellId, { takeProfit: '8', stopLoss: '15' }, 'ui')).toMatchObject({
        ok: false,
        code: 'locked',
      })
      expect(env.gateway.setBrackets(env.sellId, { takeProfit: '8' }, 'ui')).toMatchObject({
        ok: false,
        code: 'locked',
      })
      expect(env.gateway.setBrackets(env.sellId, { stopLoss: '15' }, 'ui')).toMatchObject({
        ok: false,
        code: 'locked',
      })
      expect(env.liveBuys()).toHaveLength(0)
    } finally {
      env.gateway.dispose()
    }
  })

  it('风控只减仓或风控全锁激活后，给现货卖单挂买腿必拒（risk），且不产生任何买单', async () => {
    for (const action of ['reduceOnly', 'lock'] as const) {
      const env = await spotPaper()
      try {
        env.gateway.risk.action({
          type: 'limit.set',
          limit: { kind: 'dailyLoss', accountId: env.account, value: '50', action, lossThreshold: null },
          confirmed: true,
        })
        // 价格跌到 5，卖 20 产生亏损 100 > 50，触发风控锁
        expect(
          env.gateway.place(
            { account: env.account, instrument: SPOT_REF, side: 'sell', type: 'market', qty: '20' },
            'ui',
          ).ok,
        ).toBe(true)
        env.tick(5, 500)
        expect(env.gateway.risk.view(env.account)?.lock?.mode).toBe(action)
        const res = env.gateway.setBrackets(env.sellId, { takeProfit: '8', stopLoss: '15' }, 'ui')
        expect(res).toMatchObject({ ok: false, code: 'risk' })
        expect(env.liveBuys()).toHaveLength(0)
      } finally {
        env.gateway.dispose()
      }
    }
  })

  it('只设了限额、没触发风控锁：现货卖单照样能挂、能改止盈止损买腿', async () => {
    for (const [kind, value] of [
      ['grossExposure', '1050'],
      ['maxTrades', '1'],
    ] as const) {
      const env = await spotPaper()
      try {
        expect(env.gateway.setBrackets(env.sellId, { takeProfit: '9' }, 'ui').ok).toBe(true)
        const set = env.gateway.risk.action({
          type: 'limit.set',
          limit: { kind, accountId: env.account, value, action: 'reduceOnly', lossThreshold: null },
          confirmed: true,
        })
        expect(set).toMatchObject({ ok: true })
        expect(env.gateway.risk.view(env.account)?.lock ?? null).toBeNull()
        expect(env.gateway.setBrackets(env.sellId, { takeProfit: '8' }, 'ui')).toMatchObject({ ok: true })
        expect(env.gateway.setBrackets(env.sellId, { stopLoss: '15' }, 'ui')).toMatchObject({ ok: true })
      } finally {
        env.gateway.dispose()
      }
    }
  })
})

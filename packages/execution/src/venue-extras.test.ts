// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  createLedger,
  createMemoryPort,
  type Account,
  type InstrumentInput,
  type Order,
  type ReconcileRun,
} from '@katanaview/ledger'
import { createGateway } from './gateway.ts'
import { createFakeReplayPort } from './test-port.ts'
import type { Venue, VenueOrderIn } from './types.ts'
import type { ExchangeIdentity, VenueSnapshot } from './venue-reports.ts'

// 交易所类场所的网关侧契约（#407）：有效期（tif）、场所自己的数量规则、只减仓、双向持仓的腿、括号单随入场单一起发。
// 场所用测试自己的桩（记下 submit 收到的每张单），不经 OKX 与网络。

const PERP = 'BTCUSDT-PERP.OKX'
const SPOT = 'BTCUSDT.OKX'
const SPECS: Record<string, InstrumentInput> = {
  [SPOT]: { ref: SPOT, kind: 'spot', base: 'BTC', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0' },
  [PERP]: { ref: PERP, kind: 'linear', base: 'BTC', quote: 'USDT', tickSize: '0.1', contractSize: '1', qtyStep: '0' },
}
const T = Date.UTC(2026, 10, 7, 12, 0, 0)
const IDENTITY: ExchangeIdentity = { provider: 'okx', ref: 'okx:1:demo', env: 'demo', name: 'OKX 1', currency: 'USDT' }
const snapshot = (patch: Partial<VenueSnapshot> = {}): VenueSnapshot => ({
  orders: [],
  fills: [],
  positions: [],
  balances: null,
  hedge: false,
  at: T,
  ...patch,
})

async function setup(
  stub: Partial<Venue> = {},
  hedge = false,
  initial: Partial<VenueSnapshot> = {},
  clock = { now: T + 1000 },
  world = { port: createMemoryPort(), counter: 0 },
) {
  const sent: VenueOrderIn[] = []
  const ledger = createLedger({
    open: () => Promise.resolve(world.port),
    now: () => clock.now + 3_600_000,
    newId: () => `l${++world.counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const venue: Venue = {
    id: 'stub',
    source: 'sim',
    check: () => ({ ok: true }),
    now: () => T,
    configure: () => {},
    submit: (order) => {
      sent.push(order)
      return { ok: true, pending: true }
    },
    amend: () => ({ ok: true }),
    cancel: () => ({ ok: true }),
    restore: () => ({ ok: true }),
    knows: () => false,
    lastTime: () => T,
    watch: () => {},
    lastPrice: () => '60000',
    dispose: () => {},
    onUpdate: () => () => {},
    ...stub,
  } as Venue
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: createFakeReplayPort().port,
    specFor: (ref) => SPECS[ref] ?? null,
    wallNow: () => clock.now,
    riskPollMs: 0,
    venues: [() => venue],
  })
  gateway.reports.snapshot(IDENTITY, snapshot({ hedge, ...initial }))
  const [account] = ledger.queryAll({ kind: 'accounts' }) as Account[]
  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  return { gateway, ledger, sent, account: account!.id, orders }
}

const limit = (account: string, extra: Record<string, unknown> = {}) =>
  ({ account, instrument: PERP, side: 'buy', type: 'limit', qty: '1', price: '60000', ...extra }) as const

describe('场所按交易所精确认', () => {
  const BINANCE: ExchangeIdentity = { ...IDENTITY, provider: 'binance', ref: 'binance:1:demo', name: '币安 1' }
  const accounts = async (stub: Partial<Venue>) => {
    const env = await setup(stub)
    env.gateway.reports.snapshot(BINANCE, snapshot())
    const all = env.ledger.queryAll({ kind: 'accounts' }) as Account[]
    return { ...env, binance: all.find((item) => item.external?.provider === 'binance')!.id }
  }

  it('币安账户的单不落到 OKX 场所上', async () => {
    const { gateway, sent, binance } = await accounts({})
    expect(gateway.place(limit(binance), 'ui')).toMatchObject({ ok: false, code: 'venue' })
    expect(sent).toEqual([])
  })

  it('币安场所只接币安账户的单，不接 OKX 的', async () => {
    const { gateway, sent, account, binance } = await accounts({ provider: 'binance' })
    expect(gateway.place(limit(account), 'ui')).toMatchObject({ ok: false, code: 'venue' })
    expect(sent).toEqual([])
    expect(gateway.place(limit(binance), 'ui')).toMatchObject({ ok: true })
    expect(sent).toHaveLength(1)
  })
})

describe('OKX 永续净仓的出场管理', () => {
  const autoStop = { trailing: { unit: 'ticks', distance: '10', step: '5' } } as const
  const protection = { stopLoss: '59000', autoStop }
  const pair = { qty: '1', takeProfit: '63000', stopLoss: '58000' }

  async function okx(world = { port: createMemoryPort(), counter: 0 }) {
    const amendments: { id: string; patch: Parameters<Venue['amend']>[1] }[] = []
    const canceled: string[] = []
    const watched: string[] = []
    let update!: Parameters<Venue['onUpdate']>[0]
    const listeners = new Set<Parameters<NonNullable<Venue['onPrice']>>[0]>()
    const t = await setup(
      {
        id: 'okx',
        nativeBracket: true,
        reduceOnly: true,
        triggerPxTypes: ['last', 'mark'],
        knows: () => true,
        watch: (_, instrument) => void watched.push(instrument),
        onPrice(listener) {
          listeners.add(listener)
          return () => void listeners.delete(listener)
        },
        onUpdate(listener) {
          update = listener
          return () => {}
        },
        amend(id, patch) {
          amendments.push({ id, patch })
          return { ok: true, pending: true }
        },
        cancel(id) {
          canceled.push(id)
          return { ok: true, pending: true }
        },
      },
      false,
      { positions: [{ instrument: PERP, qty: '2', avgPrice: '60000' }] },
      undefined,
      world,
    )
    function quote(last: string | null, mark: string | null = null, applies?: (account: Account) => boolean) {
      for (const listener of listeners) listener(PERP, { last, mark }, applies)
    }
    function confirmAmend(index: number) {
      const { id, patch } = amendments[index]!
      update({
        orders: [{ orderId: id, state: 'working', filledQty: '0', avgPrice: null, endedAt: null, ...patch }],
        fills: [],
        ...(patch.automatic ? { amended: [id] } : {}),
      })
    }
    function report(ids: string[], state: 'working' | 'canceled' | 'rejected') {
      update({
        orders: ids.map((orderId) => ({
          orderId,
          state,
          filledQty: '0',
          avgPrice: null,
          endedAt: state === 'working' ? null : T + 1000,
        })),
        fills: [],
        settled: ids,
        ...(state === 'canceled' ? { cancelConfirmed: ids } : {}),
      })
    }
    const push: typeof update = (value) => update(value)
    const live = () => t.orders().filter((order) => order.state === 'working' && order.exit?.protection)
    const stop = () => live().find((order) => order.exit?.leg === 'stopLoss')!
    const protect = (input: Parameters<typeof t.gateway.setProtection>[2]) =>
      t.gateway.setProtection(t.account, PERP, input, 'ui')
    const levels = (rows: NonNullable<Parameters<typeof protect>[0]['levels']>) =>
      protect({ levels: rows, positionQty: '2', expectedExits: live().map(({ id, rev }) => ({ id, rev })) })
    return {
      ...t,
      push,
      world,
      amendments,
      canceled,
      watched,
      quote,
      confirmAmend,
      report,
      live,
      stop,
      protect,
      levels,
    }
  }

  describe('外部引擎的出场单，账户里还有人的 2 张多仓（#4021）', () => {
    const engine = (reduceOnly: boolean) => ({ instance: 'bot', state: 'running', reduceOnly }) as const
    async function bot() {
      const t = await okx()
      let seq = 0
      const order = (id: string) => t.orders().find((row) => row.id === id)!
      const place = (side: 'buy' | 'sell', extra: Record<string, unknown> = {}) =>
        t.gateway.place(
          { account: t.account, instrument: PERP, side, type: 'market', qty: '2', ...extra } as never,
          'engine',
          engine(side === 'sell'),
        )
      const sent = (result: ReturnType<typeof place>) => {
        if (!result.ok) throw new Error(JSON.stringify(result.message))
        t.report([result.id!], 'working')
        return result.id!
      }
      /** 委托状态和成交分两条推：booked 为 false 时只有状态到了。 */
      const fill = (id: string, filledQty: string, booked = true) =>
        t.push({
          orders: [
            {
              orderId: id,
              state: filledQty === order(id).qty ? 'filled' : 'partial',
              filledQty,
              avgPrice: '60000',
              endedAt: filledQty === order(id).qty ? T + 2000 : null,
            },
          ],
          fills: booked ? [trade(id, filledQty)] : [],
        })
      const trade = (id: string, qty: string) => ({
        orderId: id,
        accountId: t.account,
        instrument: PERP,
        side: order(id).side,
        qty,
        price: '60000',
        time: T + 2000 + ++seq,
        liquidity: 'taker' as const,
        execId: `F-${seq}`,
        index: seq,
      })
      return { ...t, place, sent, fill, trade }
    }
    const STOP = { type: 'stop', stopPrice: '58000' }

    it('市价平仓的成交回来才撤剩下的止损，只撤一次；连发两张市价第二张拒', async () => {
      const t = await bot()
      t.fill(t.sent(t.place('buy')), '2')
      const stop = t.sent(t.place('sell', STOP))
      const close = t.sent(t.place('sell'))
      expect(t.place('sell').ok).toBe(false)
      expect(t.canceled).toEqual([])
      t.fill(close, '2')
      expect(t.canceled).toEqual([stop])
      // 别的推送不重复撤；重新对过账、单还在，就再撤一次（跟别的残留止损一样）
      t.push({ orders: [], fills: [] })
      expect(t.canceled).toEqual([stop])
      t.gateway.reports.snapshot(IDENTITY, snapshot({ positions: [{ instrument: PERP, qty: '2', avgPrice: '60000' }] }))
      expect(t.canceled).toEqual([stop, stop])
    })

    it('部分成交就把止损缩到它自己剩下的量，等确认时不重复发', async () => {
      const t = await bot()
      t.fill(t.sent(t.place('buy')), '2')
      const stop = t.sent(t.place('sell', STOP))
      const close = t.sent(t.place('sell', { qty: '1' }))
      t.fill(close, '1')
      expect(t.amendments).toMatchObject([{ id: stop, patch: { qty: '1' } }])
      t.report([stop], 'working')
      expect(t.amendments).toHaveLength(1)
      expect(t.canceled).toEqual([])
    })

    it('加回仓位和止损以后再平：同一个量照样再缩一次', async () => {
      const t = await bot()
      t.fill(t.sent(t.place('buy')), '2')
      const stop = t.sent(t.place('sell', STOP))
      t.fill(t.sent(t.place('sell', { qty: '1' })), '1')
      t.confirmAmend(0)
      t.fill(t.sent(t.place('buy', { qty: '1' })), '1')
      expect(t.gateway.amend(stop, { qty: '2' }, 'engine', engine(true))).toMatchObject({ ok: true })
      t.confirmAmend(1)
      t.fill(t.sent(t.place('sell', { qty: '1' })), '1')
      expect(t.amendments.map((row) => row.patch.qty)).toEqual(['1', '2', '1'])
      t.confirmAmend(2)
      expect(t.orders().find((row) => row.id === stop)?.qty).toBe('1')
      expect(t.amendments).toHaveLength(3)
    })

    it('缩单被拒：隔一会儿再缩，直到成', async () => {
      const t = await bot()
      t.fill(t.sent(t.place('buy')), '2')
      const stop = t.sent(t.place('sell', STOP))
      const wall = vi.spyOn(Date, 'now')
      try {
        let now = Date.now()
        wall.mockImplementation(() => now)
        t.fill(t.sent(t.place('sell', { qty: '1' })), '1')
        for (const count of [2, 3]) {
          t.push({ orders: [], fills: [], amendRejected: stop })
          expect(t.amendments).toHaveLength(count - 1)
          now += 10 * 60_000
          t.gateway.tick()
          expect(t.amendments).toHaveLength(count)
        }
        t.confirmAmend(2)
        now += 10 * 60_000
        t.gateway.tick()
        expect(t.amendments).toHaveLength(3)
        expect(t.orders().find((row) => row.id === stop)?.qty).toBe('1')
      } finally {
        wall.mockRestore()
      }
    })

    it('策略自己的改单还在路上时平了一部分：改单一有结果就缩', async () => {
      const t = await bot()
      t.fill(t.sent(t.place('buy')), '2')
      const stop = t.sent(t.place('sell', STOP))
      expect(t.gateway.amend(stop, { stopPrice: '58100' }, 'engine', engine(true))).toMatchObject({ ok: true })
      t.fill(t.sent(t.place('sell', { qty: '1' })), '1')
      expect(t.amendments).toHaveLength(1)
      t.confirmAmend(0)
      expect(t.amendments).toMatchObject([{ id: stop }, { id: stop, patch: { qty: '1' } }])
    })

    it('委托说成交了、成交明细还没到：净仓不准，先不撤止损', async () => {
      const t = await bot()
      const entry = t.sent(t.place('buy'))
      t.fill(entry, '1')
      const stop = t.sent(t.place('sell', { ...STOP, qty: '1' }))
      const close = t.sent(t.place('sell', { qty: '1' }))
      // 开仓单剩下的 1 张其实也成交了，只到了状态
      t.fill(entry, '2', false)
      t.fill(close, '1')
      expect(t.canceled).toEqual([])
      t.push({ orders: [], fills: [t.trade(entry, '1')] })
      expect(t.canceled).toEqual([])
      expect(t.orders().find((row) => row.id === stop)?.state).toBe('working')
    })
  })

  it('别的环境的价不动这个账户的止损：模拟盘和实盘同时连着，各用各的', async () => {
    const t = await okx()
    expect(t.protect(protection)).toMatchObject({ ok: true })
    t.report([t.stop().id], 'working')
    t.quote('60300', null, (item) => item.id !== t.account)
    expect(t.amendments).toEqual([])
    t.quote('60100', null, (item) => item.id === t.account)
    expect(t.amendments).toMatchObject([{ patch: { stopPrice: '59050' } }])
  })

  it('改价在途只记最新行情，确认才写止损并重算下一次改价', async () => {
    const t = await okx()
    expect(t.protect(protection)).toMatchObject({ ok: true })
    const { id, exit } = t.stop()
    t.report([id], 'working')
    t.quote('60100', '60500')
    t.quote('60200')
    t.quote('60300')
    // 一跳 0.1，追踪距离十跳，默认看最新价。
    expect(t.amendments).toMatchObject([{ id, patch: { stopPrice: '59050', exit: { auto: autoStop } } }])
    expect(t.stop()).toMatchObject({ stopPrice: '59000', exit })
    t.confirmAmend(0)
    expect(t.stop().stopPrice).toBe('59050')
    expect(t.amendments.map(({ patch }) => patch.stopPrice)).toEqual(['59050', '59150'])
    t.confirmAmend(1)
    expect(t.stop().stopPrice).toBe('59150')
    t.quote('60300.4')
    expect(t.amendments).toHaveLength(2)
    t.quote('60301')
    expect(t.amendments[2]).toMatchObject({ id, patch: { stopPrice: '59150.5' } })
  })

  it.each([
    ['回落后还在保本价上方', '60100', ['59050', '60000']],
    ['回落后已经跌破保本价：挂不上，不硬发', '59990', ['59050']],
  ])('改价在途时越过保本又回落（%s）', async (_, back, sent) => {
    const t = await okx()
    const breakeven = { unit: 'ticks', after: '2000', offset: '0' } as const
    t.protect({ stopLoss: '59000', autoStop: { ...autoStop, breakeven } })
    t.report([t.stop().id], 'working')
    t.quote('60100')
    t.quote('60300')
    t.quote(back)
    t.confirmAmend(0)
    expect(t.amendments.map(({ patch }) => patch.stopPrice)).toEqual(sent)
  })

  it.each([
    ['止损', { takeProfit: null }],
    ['止盈', { stopLoss: null }],
  ] as const)('只护一部分仓位的那一档，撤掉一边后剩下的%s数量不变', async (_, change) => {
    const t = await okx()
    expect(t.levels([{ qty: '1', takeProfit: '63000', stopLoss: '59000' }])).toMatchObject({ ok: true })
    const before = t.live().map((order) => order.id)
    t.report(before, 'working')
    expect(t.protect(change)).toMatchObject({ ok: true })
    const added = t.orders().filter((order) => order.exit?.protection && !before.includes(order.id))
    expect(added.map((order) => order.qty)).toEqual(['1'])
  })

  it('尚未挂出不改，关闭规则后旧回执只更新已确认价格', async () => {
    const t = await okx()
    t.protect(protection)
    t.quote('60100')
    expect(t.amendments).toEqual([])
    t.report([t.stop().id], 'working')
    t.quote('60100')
    expect(t.protect({ autoStop: null })).toMatchObject({ ok: true })
    t.confirmAmend(0)
    expect(t.stop().stopPrice).toBe('59050')
    expect(t.stop().exit).toEqual({ leg: 'stopLoss', protection: true })
    t.quote('60500')
    expect(t.amendments).toHaveLength(1)
  })

  it('重启重新订阅已有止损，标记价缺失时不拿最新价代替', async () => {
    const first = await okx()
    expect(first.protect({ ...protection, stopLossTrigger: 'mark' })).toMatchObject({ ok: true })
    const { id } = first.stop()
    first.report([id], 'working')
    first.gateway.dispose()
    await first.ledger.flush()
    first.quote('60700', '60600')
    expect(first.amendments).toEqual([])
    const second = await okx(first.world)
    expect(second.watched).toContain(PERP)
    second.quote('60500', null)
    expect(second.amendments).toEqual([])
    second.quote('60500', '60100')
    expect(second.amendments).toMatchObject([{ id, patch: { stopPrice: '59050' } }])
  })

  it('同品种已有净仓也不移动尚未成交的活入场附属止损', async () => {
    const t = await okx()
    expect(t.gateway.place(limit(t.account, protection), 'ui')).toMatchObject({ ok: true })
    expect(t.sent[0]?.bracket?.stopLoss).toMatchObject({ stopPrice: '59000' })
    t.report([t.sent[0]!.id], 'working')
    t.quote('60100')
    expect(t.amendments).toEqual([])
    expect(t.orders().find((order) => order.exit?.leg === 'stopLoss')).toMatchObject({
      stopPrice: '59000',
      exit: { auto: autoStop },
    })
  })

  it('手改止盈暂停同组止损，重交相同规则只恢复追踪，不改价也不发请求', async () => {
    const t = await okx()
    expect(t.protect({ ...protection, takeProfit: '63000' })).toMatchObject({ ok: true })
    const profit = t.live().find((order) => order.exit?.leg === 'takeProfit')!
    t.report([profit.id, t.stop().id], 'working')
    expect(t.gateway.amend(profit.id, { price: '64000' }, 'ui')).toMatchObject({ ok: true })
    expect(t.amendments).toMatchObject([{ id: profit.id, patch: { price: '64000' } }])
    t.confirmAmend(0)
    expect(t.stop().exit).toMatchObject({ auto: autoStop, watching: true })
    t.quote('60100')
    expect(t.amendments).toHaveLength(1)
    const sent = t.sent.length
    expect(t.protect(protection)).toMatchObject({ ok: true })
    expect(t.stop().exit?.watching).toBeUndefined()
    expect(t.stop().stopPrice).toBe('59000')
    expect(t.live().find((order) => order.id === profit.id)?.price).toBe('64000')
    expect(t.sent).toHaveLength(sent)
    expect(t.canceled).toEqual([])
    expect(t.amendments).toHaveLength(1)
    t.quote('60200')
    expect(t.amendments[1]).toMatchObject({ id: t.stop().id, patch: { stopPrice: '59100' } })
  })

  it('一档成对只发一张 OCO，另一档只挂止损，换档先挂新的再撤旧的', async () => {
    const t = await okx()
    expect(t.levels([pair, { qty: '1', stopLoss: '57000' }])).toMatchObject({ ok: true })
    const oco = t.sent[0]!.oco!
    expect(t.sent[0]).toMatchObject({
      qty: '1',
      side: 'sell',
      reduceOnly: true,
      oco: { takeProfit: { price: '63000' }, stopLoss: { stopPrice: '58000' } },
    })
    const ids = [oco.takeProfit!.id, oco.stopLoss!.id]
    expect(new Set(ids).size).toBe(2)
    t.report(ids, 'working')
    expect(t.sent).toHaveLength(2)
    const single = t.sent[1]!
    expect(single).toMatchObject({ qty: '1', reduceOnly: true, stopPrice: '57000' })
    t.report([single.id], 'working')
    expect(
      t
        .live()
        .map(({ id }) => id)
        .sort(),
    ).toEqual([...ids, single.id].sort())
    expect(t.levels([{ qty: '2', takeProfit: '65000' }])).toMatchObject({ ok: true })
    // 新的确认挂上以前，旧的一张都不撤
    expect(t.sent[2]).toMatchObject({ qty: '2', price: '65000', reduceOnly: true })
    expect(t.canceled).toEqual([])
    t.report([t.sent[2]!.id], 'working')
    expect(t.canceled).toHaveLength(1)
    const first = t.canceled[0] === single.id ? [single.id] : ids
    t.report(first, 'canceled')
    expect(t.canceled).toHaveLength(2)
    t.report(first === ids ? [single.id] : ids, 'canceled')
    expect(t.live()).toMatchObject([{ qty: '2', price: '65000' }])
  })

  it('第二档被拒：撤掉已挂的新档，旧止损从头到尾没动', async () => {
    const t = await okx()
    expect(t.levels([{ qty: '2', stopLoss: '56000' }])).toMatchObject({ ok: true })
    const old = t.sent[0]!.id
    t.report([old], 'working')
    expect(
      t.levels([
        { qty: '1', stopLoss: '58000' },
        { qty: '1', takeProfit: '64000' },
      ]),
    ).toMatchObject({ ok: true })
    const added = t.sent[1]!
    expect(added).toMatchObject({ qty: '1', stopPrice: '58000' })
    t.report([added.id], 'working')
    expect(t.sent[2]).toMatchObject({ qty: '1', price: '64000' })
    t.report([t.sent[2]!.id], 'rejected')
    expect(t.canceled).toEqual([added.id])
    t.report([added.id], 'canceled')
    expect(t.sent).toHaveLength(3)
    expect(t.live()).toMatchObject([{ id: old, qty: '2', stopPrice: '56000' }])
  })
})

describe('BIT 美股只读账户', () => {
  const identity: ExchangeIdentity = { provider: 'bit', ref: 'bit:readonly', env: 'live', name: 'BIT', currency: 'USD' }
  const bit = {
    at: T,
    cash: '5.01',
    available: null,
    positions: [{ symbol: 'AAPL.BIT', qty: '1.25', avgPrice: '90' }],
    orders: [
      {
        id: '001',
        symbol: 'AAPL.BIT',
        state: 'partial',
        type: 'limit',
        side: 'buy',
        qty: '2',
        filledQty: '1.25',
        price: '100',
        avgPrice: null,
      },
    ],
  } satisfies NonNullable<VenueSnapshot['bit']>

  it('按连接归属保存快照，不推断成交，断开和重启都保留最后一次数据', async () => {
    const { ledger, gateway, orders } = await setup()
    const account = () =>
      (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((a) => a.external?.provider === 'bit')
    gateway.reports.link(identity, 'connected', false)
    expect(account()).toBeUndefined()
    expect(gateway.reports.snapshot(identity, snapshot({ bit }))).toMatchObject({ ok: true, orders: 0, fills: 0 })
    expect(account()).toMatchObject({
      source: 'live',
      currency: 'USD',
      external: { provider: 'bit', ref: 'bit:readonly' },
      venue: { link: 'connected', bit },
    })
    expect(account()?.venue?.balances).toBeUndefined()
    const other = ledger.claimAdapter('other')
    expect(other({ type: 'account.update', account: account()!.id, patch: { venue: account()!.venue! } }).ok).toBe(
      false,
    )
    expect(orders()).toEqual([])
    expect(ledger.queryAll({ kind: 'trades' })).toEqual([])
    gateway.reports.link(identity, 'disconnected', false)
    expect(account()?.venue).toMatchObject({ link: 'disconnected', bit })
    gateway.reports.snapshot(identity, snapshot({ bit }))
    gateway.reports.startup()
    expect(account()?.venue).toMatchObject({ link: 'disconnected', bit })
  })

  it('不把 BIT 路由到另一个实盘场所，不收交易增量、残缺快照和倒序快照', async () => {
    const { ledger, gateway, sent } = await setup({ source: 'live' })
    const account = () =>
      (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((a) => a.external?.provider === 'bit')
    expect(gateway.reports.snapshot(identity, snapshot()).ok).toBe(false)
    expect(gateway.reports.snapshot(identity, snapshot({ bit: { ...bit, cash: 'NaN' } })).ok).toBe(false)
    expect(account()).toBeUndefined()
    expect(gateway.reports.snapshot(identity, snapshot({ bit })).ok).toBe(true)
    expect(gateway.reports.snapshot(identity, snapshot({ at: T - 1, bit: { ...bit, cash: '0', at: T - 1 } })).ok).toBe(
      false,
    )
    expect(account()?.venue?.bit?.cash).toBe('5.01')
    expect(gateway.reports.update(identity, { orders: [], fills: [], hedge: false }).ok).toBe(false)
    expect(gateway.quote(account()!.id, PERP)).toBeNull()
    expect(gateway.place(limit(account()!.id), 'ui')).toMatchObject({ ok: false })
    expect(sent).toEqual([])
  })
})

describe('有效期 tif', () => {
  it('场所不支持的有效期在写台账之前被拒，原因里说清支持哪些', async () => {
    const { gateway, account, sent, orders } = await setup()
    const result = gateway.place(limit(account, { tif: 'IOC' }), 'ui')
    expect(result).toMatchObject({ ok: false, code: 'invalid' })
    expect(sent).toHaveLength(0)
    expect(orders()).toHaveLength(0)
  })
  it('场所声明支持的有效期原样交给场所；不给就是 GTC；post_only 不能配市价', async () => {
    const { gateway, account, sent } = await setup({ tifs: ['GTC', 'IOC', 'post_only'] })
    expect(gateway.place(limit(account, { tif: 'IOC' }), 'ui')).toMatchObject({ ok: true })
    expect(gateway.place(limit(account), 'ui')).toMatchObject({ ok: true })
    expect(sent.map((order) => order.tif)).toEqual(['IOC', 'GTC'])
    expect(
      gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '1', tif: 'post_only' }, 'ui'),
    ).toMatchObject({ ok: false, code: 'invalid' })
    expect(gateway.place(limit(account, { tif: 'bogus' }), 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    // 止损限价是条件单，场所没有有效期入参，非 GTC 要拒
    expect(
      gateway.place(
        {
          account,
          instrument: PERP,
          side: 'buy',
          type: 'stop_limit',
          qty: '1',
          price: '59000',
          stopPrice: '59500',
          tif: 'post_only',
        },
        'ui',
      ),
    ).toMatchObject({ ok: false, code: 'invalid' })
  })
})

describe('场所能力 venues()（#1046，面板按它出有效期选项）', () => {
  it('场所声明的有效期原样报出；没声明只报 GTC', async () => {
    const declared = await setup({ tifs: ['GTC', 'IOC', 'FOK', 'post_only'] })
    expect(declared.gateway.venues().find((item) => item.id === 'stub')?.tifs).toEqual([
      'GTC',
      'IOC',
      'FOK',
      'post_only',
    ])
    const plain = await setup({ tifs: undefined })
    expect(plain.gateway.venues().find((item) => item.id === 'stub')?.tifs).toEqual(['GTC'])
  })
})

describe('场所自己的规则 validate', () => {
  it('不合法就拒，台账里没有这张单，场所没有收到', async () => {
    const { gateway, account, sent, orders } = await setup({
      validate: () => ({ ok: false, code: 'invalid', message: { id: 'test.lot', message: '张数要是 1 的整数倍' } }),
    })
    expect(gateway.place(limit(account), 'ui')).toMatchObject({ ok: false, code: 'invalid' })
    expect(sent).toHaveLength(0)
    expect(orders()).toHaveLength(0)
  })
})

describe('括号单随入场单一起发（nativeBracket）', () => {
  it('场所声明 nativeBracket：入场单带 bracket、出场两张单不单独 submit，台账里是入场加两张出场', async () => {
    const { gateway, account, sent, orders } = await setup({ nativeBracket: true })
    const result = gateway.place(limit(account, { takeProfit: '65000', stopLoss: '58000' }), 'ui')
    expect(result).toMatchObject({ ok: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.bracket).toMatchObject({ takeProfit: { price: '65000' }, stopLoss: { stopPrice: '58000' } })
    expect(orders()).toHaveLength(3)
  })
  it('没声明时出场单由网关另外 submit（不带 bracket）', async () => {
    const { gateway, account, sent } = await setup()
    gateway.place(limit(account, { takeProfit: '65000', stopLoss: '58000' }), 'ui')
    expect(sent[0]!.bracket).toBeUndefined()
  })
})

describe('只减仓与双向持仓的腿', () => {
  it('净持仓：平仓单带 reduceOnly，开仓单不带', async () => {
    const env = await setup({ tifs: ['GTC'] }, false, {
      positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
    })
    expect(env.gateway.close(env.account, PERP, 'ui')).toMatchObject({ ok: true })
    expect(env.sent.at(-1)).toMatchObject({ side: 'sell', reduceOnly: true })
    expect(env.gateway.place(limit(env.account), 'ui')).toMatchObject({ ok: true })
    expect(env.sent.at(-1)!.reduceOnly).toBeUndefined()
  })
  it('手动挂的保护单带 reduceOnly，多仓空仓都是（k-atana#3851）', async () => {
    for (const [qty, side, prices] of [
      ['1', 'sell', { takeProfit: '70000', stopLoss: '50000' }],
      ['-1', 'buy', { takeProfit: '50000', stopLoss: '70000' }],
    ] as const) {
      const env = await setup({}, false, { positions: [{ instrument: PERP, qty, avgPrice: '60000' }] })
      expect(env.gateway.setProtection(env.account, PERP, prices, 'ui')).toMatchObject({ ok: true })
      expect(env.sent).toMatchObject([
        {
          side,
          reduceOnly: true,
          oco: { takeProfit: { price: prices.takeProfit }, stopLoss: { stopPrice: prices.stopLoss } },
        },
      ])
    }
  })

  it('双向持仓设持仓止盈止损：说清是双向持仓设不了，不说没有仓位，也不发单', async () => {
    const env = await setup({}, true)
    expect(env.gateway.setProtection(env.account, PERP, { stopLoss: '50000' }, 'ui')).toMatchObject({
      ok: false,
      message: { id: 'execution.protection.hedge' },
    })
    expect(env.sent).toEqual([])
  })

  it('双向持仓：开多是 buy + long，开空是 sell + short；净持仓账户不带腿', async () => {
    const hedge = await setup({}, true)
    hedge.gateway.place(limit(hedge.account), 'ui')
    hedge.gateway.place(limit(hedge.account, { side: 'sell' }), 'ui')
    expect(hedge.sent.map((order) => order.posSide)).toEqual(['long', 'short'])
    const net = await setup()
    net.gateway.place(limit(net.account), 'ui')
    expect(net.sent[0]!.posSide ?? null).toBeNull()
  })
})

describe('仓位没了撤残留止损：拿不准就不撤（#1992）', () => {
  const DAY = 24 * 3600_000
  const fill = (execId: string, side: 'buy' | 'sell', time: number, instrument = SPOT) => ({
    execId,
    exchangeOrderId: null,
    instrument,
    side,
    qty: '1',
    price: '60000',
    time,
    fee: null,
    liquidity: null,
  })
  const audited = (at: number, fills: VenueSnapshot['fills'], patch: Partial<VenueSnapshot> = {}) =>
    snapshot({
      at,
      fills,
      audit: { from: at - 3 * DAY, to: at, mark: at - 30_000, edge: at - 3 * DAY, endpoint: 'GET /x', fills, gaps: [] },
      ...patch,
    })
  async function holdingWithStop(instrument: string) {
    const canceled: string[] = []
    const clock = { now: T + 1000 }
    const positions = instrument === PERP ? [{ instrument: PERP, qty: '1', avgPrice: '60000' }] : []
    const t = await setup(
      { cancel: (id) => (canceled.push(id), { ok: true }) },
      false,
      { fills: [fill('F-1', 'buy', T - 5000, instrument)], positions },
      clock,
    )
    expect(t.gateway.setProtection(t.account, instrument, { stopLoss: '55000' }, 'ui')).toMatchObject({ ok: true })
    expect(t.orders()).toMatchObject([{ state: 'working', exit: { protection: true } }])
    const runs = () => t.ledger.queryAll({ kind: 'reconcileRuns' }) as ReconcileRun[]
    return { ...t, clock, canceled, runs }
  }
  /** 改成旧版存档的样子：同步过，但没有这几个后加的时刻。 */
  function legacy(t: Awaited<ReturnType<typeof holdingWithStop>>) {
    const {
      managedFrom: _from,
      checkedTo: _to,
      baseAt: _base,
      ...venue
    } = (t.ledger.queryAll({ kind: 'accounts' }) as Account[])[0]!.venue!
    const write = t.ledger.claimAdapter('legacy')
    expect(write({ type: 'account.update', account: t.account, patch: { venue } } as never).ok).toBe(true)
  }

  for (const crashed of [false, true])
    it(`旧版存档离线四天${crashed ? '（异常停机）' : ''}：不报一致，现货止损留着；之后照常核`, async () => {
      const t = await holdingWithStop(SPOT)
      legacy(t)
      if (!crashed) t.gateway.reports.link(IDENTITY, 'disconnected', false)
      t.clock.now = T + 4 * DAY
      t.gateway.reports.startup()
      // 离线期间先买后卖，买的那笔已经拉不到：台账是零，交易所其实还有
      const sold = [fill('F-3', 'sell', T + 3.5 * DAY)]
      t.gateway.reports.snapshot(IDENTITY, audited(t.clock.now, sold))
      expect(t.runs().at(-1)).toMatchObject({
        status: 'incomplete',
        gaps: [{ kind: 'window', from: T - 5000, to: T + DAY }],
      })
      t.gateway.reports.snapshot(IDENTITY, audited(t.clock.now + 1000, sold))
      expect(t.runs().at(-1)!.status).toBe('ok')
      expect(t.canceled).toEqual([])
    })

  it('旧版存档离线一天：正常核全，真卖掉了就撤止损', async () => {
    const t = await holdingWithStop(SPOT)
    legacy(t)
    t.clock.now = T + DAY
    t.gateway.reports.startup()
    t.gateway.reports.snapshot(
      IDENTITY,
      audited(t.clock.now, [fill('F-1', 'buy', T - 5000), fill('F-2', 'sell', T + 9000)]),
    )
    expect(t.runs().at(-1)!.status).toBe('ok')
    expect(t.canceled).toHaveLength(1)
  })

  it('旧版存档没有交易所的成交：从最近一次断开算；异常停机没记断开，从连上那一刻算', async () => {
    for (const crashed of [false, true]) {
      const clock = { now: T + 1000 }
      const t = await setup({}, false, {}, clock)
      legacy({ ...t, clock, canceled: [], runs: () => [] })
      if (!crashed) t.gateway.reports.link(IDENTITY, 'disconnected', false)
      clock.now = T + 4 * DAY
      t.gateway.reports.startup()
      t.gateway.reports.snapshot(IDENTITY, audited(clock.now, []))
      const [run] = t.ledger.queryAll({ kind: 'reconcileRuns' }) as ReconcileRun[]
      expect(run).toMatchObject({ status: 'incomplete', gaps: [{ kind: 'window', from: crashed ? T : T + 1000 }] })
    }
  })

  it('合约仓位换算不出数量、或连品种都认不出：不当成零，止损留着；真报了零才撤', async () => {
    for (const unclear of [{ unsized: [PERP] }, { positionsUnsure: true as const }]) {
      const t = await holdingWithStop(PERP)
      const closed = [fill('F-2', 'sell', T, PERP)]
      t.gateway.reports.snapshot(IDENTITY, audited(T + 1000, closed, unclear))
      t.gateway.reports.update(IDENTITY, { hedge: false, orders: [], fills: [], positions: [], ...unclear })
      expect(t.canceled).toEqual([])
      t.gateway.reports.update(IDENTITY, { hedge: false, orders: [], fills: [], positions: [] })
      expect(t.canceled).toHaveLength(1)
    }
  })
})

describe('07 双向持仓只有场所逐份回报', () => {
  it('开空挂单不占卖平多的额度，卖平多挂单才占', async () => {
    const { gateway, account } = await setup({ reduceOnly: true }, true, {
      positions: [{ instrument: PERP, qty: '1', avgPrice: '60000' }],
      books: [{ instrument: PERP, qty: '1', leg: 'long', mode: 'cross', avgPrice: '60000' }],
    })
    const sell = limit(account, { side: 'sell' })
    expect(gateway.place(sell, 'ui')).toMatchObject({ ok: true })
    gateway.setLocked(true)
    const close = { ...sell, reduceOnly: true }
    expect(gateway.check(close)).toMatchObject({ ok: true })
    expect(gateway.place(close, 'ui')).toMatchObject({ ok: true })
    expect(gateway.check(close)).toMatchObject({ ok: false, code: 'position' })
  })
  it('同一方向有全仓和逐仓时，预检和提交都要指定仓位', async () => {
    const { gateway, account, sent } = await setup({ reduceOnly: true }, true, {
      positions: [{ instrument: PERP, qty: '2', avgPrice: '60000' }],
      books: (['isolated', 'cross'] as const).map((mode) => ({
        instrument: PERP,
        qty: '1',
        leg: 'long',
        mode,
        avgPrice: '60000',
      })),
    })
    const request = limit(account, { side: 'sell', reduceOnly: true })
    expect(gateway.check(request)).toMatchObject({ ok: false, code: 'position' })
    expect(gateway.place(request, 'ui')).toMatchObject({ ok: false, code: 'position' })
    expect(sent).toHaveLength(0)
  })
  for (const locked of [false, true]) {
    it.each(['long', 'short'] as const)('交易锁 ' + String(locked) + ' 平 %s 走正确的腿', async (leg) => {
      const qty = leg === 'long' ? '1' : '-1'
      const side = leg === 'long' ? 'sell' : 'buy'
      const { gateway, ledger, account, sent } = await setup({ reduceOnly: true }, true, {
        positions: [{ instrument: PERP, qty, avgPrice: '60000' }],
        books: [{ instrument: PERP, qty, leg, mode: 'isolated', avgPrice: '60000' }],
      })
      expect(ledger.derive().positions(account)).toHaveLength(0)
      gateway.setLocked(locked)
      const request = limit(account, { side, reduceOnly: true })
      if (locked) expect(gateway.check({ ...request, reduceOnly: false })).toMatchObject({ ok: false, code: 'locked' })
      const excess = { ...request, qty: '2' }
      expect(gateway.check(excess).ok).toBe(false)
      expect(gateway.place(excess, 'ui').ok).toBe(false)
      expect(gateway.check(request)).toMatchObject({ ok: true })
      expect(gateway.place(request, 'ui')).toMatchObject({ ok: true })
      expect(sent).toMatchObject([{ side, reduceOnly: true, posSide: leg, marginMode: 'isolated' }])
    })
  }
})

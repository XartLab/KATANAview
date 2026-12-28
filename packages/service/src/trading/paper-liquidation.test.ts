// SPDX-License-Identifier: AGPL-3.0-only
import { createGateway } from '@katanaview/execution'
import { createJudgePrices, MAX_AGE_MS, SETTLE_MS } from '@katanaview/execution/judge-price'
import {
  createLedger,
  createMemoryPort,
  LEDGER_FORMAT,
  serializeBackup,
  silentLogger,
  type Account,
  type Cashflow,
  type Order,
  type Trade,
} from '@katanaview/ledger'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import { createPairing } from '../exchanges/binance/top-of-book.ts'
import { createPaper } from './paper.ts'
import { openTradingStore, type TradingStore } from './store.ts'
import type { ReplayScope } from './venues.ts'

// 真的行情接线接真的网关：断线、重连、补发旧价、乱着来时，强平该不该动（#3260）。规则在 packages/execution/src/judge-price.ts。
// OKX 按成交价判，币安按标记价判。

const refs = {
  oBTC: 'BTCUSDT-PERP.OKX',
  oETH: 'ETHUSDT-PERP.OKX',
  bBTC: 'BTCUSDT-PERP.BINANCE',
  bETH: 'ETHUSDT-PERP.BINANCE',
}
type Name = keyof typeof refs
type Path = 'both' | 'trade' | 'mark'
type Status = (up: boolean) => void
type Print = { id: string; time: number; price: number; amount: number; side: 'buy' }
type Link<T> = { push: (batch: T) => void; status: Status }
const START = Date.UTC(2026, 11, 27)
const TIERS = [
  { upTo: '20000', rate: '0.004', cum: '0' },
  { upTo: '40000', rate: '0.005', cum: '20' },
  { upTo: '80000', rate: '0.006', cum: '60' },
  { upTo: null, rate: '0.01', cum: '380' },
]
type Options = {
  store?: TradingStore
  cash?: string
  /** 本机时钟比交易所快多少毫秒。 */
  skew?: number
  settleMs?: number
  tiers?: boolean
  /** false：数据源没说按哪种价判，模拟盘不强平。 */
  judged?: boolean
}

async function setup({
  cash = '1000',
  skew = 0,
  settleMs = SETTLE_MS,
  tiers = false,
  judged = true,
  store,
}: Options = {}) {
  let now = START
  let ids = 0
  let gatewayIds = 0
  const port = store?.ledgerPort ?? createMemoryPort()
  const local = () => now + skew
  const boot = async () => {
    const trades = new Map<string, Link<Print[]>>()
    const quotes = new Map<string, Link<Map<string, Quote24h>>>()
    const source = (kind: 'mark' | 'last') => ({
      ...(judged ? { liquidationPrice: kind } : {}),
      subscribeQuotes: ([ref]: string[], push: Link<Map<string, Quote24h>>['push'], status: Status) => {
        quotes.set(ref!, { push, status })
        return () => {}
      },
      feed: {
        subscribeTrades: ({ symbol }: { symbol: string }, push: Link<Print[]>['push'], status: Status) => {
          trades.set(symbol, { push, status })
          return () => {}
        },
      },
    })
    const sources = { okx: source('last'), binance: source('mark') }
    const list = [
      { id: 'okx', venues: ['OKX'] },
      { id: 'binance', venues: ['BINANCE'] },
    ]
    const scope = {
      clock: { now: local, every: () => () => {} },
      sources: { list: () => list },
      resolve: (id: keyof typeof sources) => sources[id],
    } as unknown as ReplayScope
    const judge = createJudgePrices(() => now, settleMs)
    const { feed, rules } = createPaper(
      scope,
      ['okx', 'binance'],
      () => true,
      () => {},
      judge,
    )
    const ledger = createLedger({ open: () => Promise.resolve(port), now: local, newId: () => `l${++ids}` })
    await ledger.ready
    const gateway = createGateway({
      ledger,
      transaction: store?.transaction,
      storage: store?.kv ?? { getItem: () => null, setItem: () => {} },
      replay: {
        current: () => null,
        subscribe: () => () => {},
        fidelity: () => 'tick',
        tape: () => () => {},
        bars: () => () => {},
      },
      paper: { feed, rules },
      specFor: (ref) => ({
        ref,
        kind: 'linear',
        base: ref.slice(0, 3),
        quote: 'USDT',
        tickSize: '0.1',
        contractSize: '1',
        qtyStep: '0.001',
      }),
      newId: () => `g${++gatewayIds}`,
      wallNow: local,
      riskPollMs: 0,
      ...(tiers
        ? { marginRulesFor: () => ({ maxLeverage: 125, defaultLeverage: 20, defaultMode: 'cross', brackets: TIERS }) }
        : {}),
    })
    return { trades, quotes, ledger, gateway, judge, transfer: ledger.claimAdapter('transfer') }
  }
  let live = await boot()
  const opened = live.gateway.openPaperAccount({
    name: '模拟',
    market: 'crypto',
    initialCash: cash,
    slippageBps: '0',
  })
  if (!opened.ok) throw new Error(JSON.stringify(opened))
  const account = opened.id!
  /** 每个品种行情里缓存着的那一份（币安会随别的变化一再推它）。 */
  const boards = new Map<Name, Quote24h>()
  const cached = (name: Name) => live.quotes.get(refs[name])?.push(new Map([[refs[name], boards.get(name)!]]))
  const orders = () => live.ledger.queryAll({ kind: 'orders' }) as Order[]
  const view = () => live.gateway.margin.account(account)!
  return {
    account,
    port,
    get gateway() {
      return live.gateway
    },
    batch: (items: Print[]) => live.trades.get(refs.oBTC)!.push(items),
    pairing: () => createPairing<Print>({ perp: true, now: () => now, emit: live.trades.get(refs.bBTC)!.push }),
    now: () => now,
    wait: (ms: number) => void (now += ms),
    /** 一笔成交；ago 是几毫秒以前的（交易所的时间）。 */
    trade: (name: Name, price: number, ago = 0, amount = 1e9) =>
      live.trades.get(refs[name])?.push([{ id: `t${++ids}`, time: now - ago, price, amount, side: 'buy' }]),
    mark: (name: Name, markPrice: number, ago = 0) => {
      boards.set(name, {
        last: 1000,
        markPrice,
        markTime: local(),
        markServerTime: now - ago,
      } as unknown as Quote24h)
      cached(name)
    },
    cached,
    link: (name: Name, up: boolean, path: Path = 'both') => {
      if (path !== 'mark') live.trades.get(refs[name])?.status(up)
      if (path !== 'trade') live.quotes.get(refs[name])?.status(up)
    },
    /** 服务重启；台账落盘是异步的，等它写完。 */
    restart: async (ms: number) => {
      live.gateway.dispose()
      await live.ledger.flush()
      now += ms
      live = await boot()
      expect((live.ledger.queryAll({ kind: 'accounts' }) as Account[]).map((item) => item.id)).toContain(account)
    },
    isolate: (name: Name) => live.gateway.setMarginMode(account, refs[name], 'isolated', 'ui'),
    withdraw: (amount: string) =>
      live.transfer({
        type: 'cashflow.add',
        account,
        cashflows: [{ kind: 'withdraw', time: local(), currency: 'USDT', amount }],
      }),
    cancel: (id: string) => live.gateway.cancel(id, 'ui'),
    judgedTrade: (name: Name, price: number) => live.judge.traded(refs[name], price),
    /** 下完单过 1 毫秒：跟下单同一刻的成交轮不到这张单。 */
    place: (
      name: Name,
      side: 'buy' | 'sell',
      qty: string,
      price?: string,
      extra?: { reduceOnly?: boolean; takeProfit?: string; stopLoss?: string },
    ) => {
      const type = price ? 'limit' : 'market'
      const order = { account, instrument: refs[name], side, type, qty, ...(price ? { price } : {}) } as const
      const result = live.gateway.place({ ...order, ...extra }, 'ui')
      now += 1
      return result
    },
    take: (name: Name, takeProfit: string) => live.gateway.setProtection(account, refs[name], { takeProfit }, 'ui'),
    stop: (name: Name, stopLoss: string, triggerPxType: 'last' | 'mark' = 'last') =>
      live.gateway.setProtection(account, refs[name], { stopLoss, stopLossTrigger: triggerPxType }, 'ui'),
    held: (name: Name) =>
      live.ledger
        .derive()
        .positions(account)
        .find((row) => row.instrument === refs[name])?.qty ?? '0',
    view,
    positions: () => live.ledger.derive().positions(account),
    cash: () => live.ledger.derive().summary(account)!.balance,
    flush: () => live.ledger.flush(),
    row: (name: Name) => view().positions.find((row) => row.ref === refs[name]),
    cashflows: () => live.ledger.queryAll({ kind: 'cashflows' }) as Cashflow[],
    orders,
    forced: () => orders().filter((order) => order.liquidation),
    trades: () => live.ledger.queryAll({ kind: 'trades' }) as Trade[],
    trips: () => live.ledger.derive().trips(account),
    balance: () => Number(live.ledger.derive().summary(account)!.balance),
  }
}

describe('强平和触发它的操作一起入账', () => {
  it.each([
    '撤单首写',
    '撤单',
    '全撤',
    '平仓',
    '一键平仓',
    '反手',
    '重置',
    '撤保护',
    '撤随单止损',
    '改佣金',
    '改分档费率',
    '转出',
    '逐仓改杠杆',
    '接受待确认杠杆',
    '风控检查',
    '风控时钟',
    '风控下单',
    '风控改单',
    '标记价',
    '逐笔',
  ])('%s 引起强平，强平委托写入失败时整批回滚并停机', async (action) => {
    const store = openTradingStore({ path: ':memory:' })
    const env = await setup({ store, settleMs: 0, tiers: true })
    const { gateway, account } = env
    const name = action === '标记价' ? 'bBTC' : 'oBTC'
    const instrument = refs[name]
    try {
      if (action.includes('杠杆')) expect(env.isolate(name).ok).toBe(true)
      long(env, { [name]: '19' })
      const order = env.place(name, 'buy', '0.01', '800', action === '撤随单止损' ? { stopLoss: '750' } : {})
      if (!order.ok) throw new Error(JSON.stringify(order))
      if (action === '撤保护') expect(env.stop(name, '980').ok).toBe(true)
      if (action.startsWith('风控')) {
        env.trade(name, 965)
        expect(
          gateway.risk.action({
            type: 'limit.set',
            limit: { accountId: account, kind: 'dailyLoss', value: '1', action: 'lock', lossThreshold: null },
            confirmed: true,
          }).ok,
        ).toBe(true)
      }
      if (action === '改佣金' || action === '改分档费率' || action === '转出') env.trade(name, 954)
      else if (action !== '逐笔' && action !== '标记价') env.judgedTrade(name, 900)
      const before = await store.ledgerPort.load()
      const save = store.ledgerPort.commitSync!
      let failed = false
      vi.spyOn(store.ledgerPort, 'commitSync').mockImplementation((changes) => {
        if (changes.orders?.some((o) => o.liquidation && o.state === (action === '撤单首写' ? 'working' : 'filled'))) {
          failed = true
          throw new Error('强平写入失败')
        }
        return save(changes)
      })
      const trigger = () => {
        switch (action) {
          case '撤单首写':
          case '撤单':
            return env.cancel(order.id!)
          case '全撤':
            return gateway.cancelAll(account, instrument, 'ui')
          case '平仓':
            return gateway.close(account, instrument, 'ui')
          case '一键平仓':
            return gateway.flatten([{ accountId: account, instrument }], 'ui')
          case '反手':
            return gateway.reverse(account, instrument, 'ui')
          case '重置':
            return gateway.resetPaperAccount(account)
          case '撤保护':
            return gateway.setProtection(account, instrument, { stopLoss: null }, 'ui')
          case '撤随单止损':
            return gateway.setBrackets(order.id!, { stopLoss: null }, 'ui')
          case '改佣金':
            return gateway.updatePaperSettings(account, { commissionRate: '0.005' })
          case '改分档费率':
            return gateway.updatePaperSettings(account, {
              fees: { spot: { maker: '0.001', taker: '0.001' }, perp: { maker: '0.001', taker: '0.005' } },
            })
          case '风控检查':
            return gateway.risk.sync(account)
          case '风控时钟':
            return gateway.tick()
          case '风控下单':
            return env.place(name, 'buy', '0.01', '800')
          case '风控改单':
            return gateway.amend(order.id!, { price: '801' }, 'ui')
          case '转出':
            return env.withdraw('-50')
          case '逐仓改杠杆':
            return gateway.setLeverage(account, instrument, 21, 'ui')
          case '接受待确认杠杆': {
            const pending = gateway.submitPendingMargin(
              { kind: 'leverage', account, instrument, leverage: 21 },
              'test',
              'test',
            )
            if (!pending.ok) throw new Error(JSON.stringify(pending))
            return gateway.acceptPending(pending.id!)
          }
          case '标记价':
            return env.mark(name, 900)
          case '逐笔':
            return env.trade(name, 900)
        }
      }
      if (action === '标记价' || action === '逐笔') expect(trigger).toThrow('强平写入失败')
      else if (action === '风控检查' || action === '风控时钟') trigger()
      else expect.soft(trigger()).toMatchObject({ ok: false })
      expect(failed).toBe(true)
      expect(gateway.venues().find((v) => v.source === 'paper')?.state).toBe('stopped')
      expect(env.cancel(order.id!)).toMatchObject({ ok: false, code: 'venue' })
      env.trade(name, 899)
      expect(await store.ledgerPort.load()).toEqual(before)
      expect(env.orders()).toEqual(before.records.orders)
      expect(env.trades()).toEqual(before.records.trades)
      expect(env.cashflows()).toEqual(before.records.cashflows)
      expect(env.held(name)).toBe('19')
    } finally {
      gateway.dispose()
      store.close()
    }
  })
})

describe('永续逐笔撮合', () => {
  type Tick = readonly [time: number, price: number, amount: number]
  const play = async (prints: readonly Tick[], cuts: boolean[]) => {
    const env = await setup({ settleMs: 0 })
    expect(env.place('oBTC', 'buy', '19', undefined, { stopLoss: '980' }).ok).toBe(true)
    const batch: Print[] = []
    for (const [i, [time, price, amount]] of prints.entries()) {
      batch.push({ id: `p${i}`, time: START + time, price, amount, side: 'buy' })
      if (cuts[i] || i === prints.length - 1) env.batch(batch.splice(0))
    }
    return {
      trades: env.trades(),
      balance: env.balance(),
      orders: env.orders(),
      margin: env.view(),
      forced: env.forced(),
    }
  }
  it('同批开仓后下一笔先止损，按第二笔的时间入账', async () => {
    const result = await play(
      [
        [1, 1000, 100],
        [2, 951, 100],
      ],
      [],
    )
    expect(result.forced).toEqual([])
    expect(result.trades).toMatchObject([{ time: START + 1 }, { time: START + 2, qty: '19', price: '951' }])
    expect(result.balance).toBe(50.4655)
  })
  it('任意乱序和切批与逐笔送达的成交、委托、仓位和余额相同', async () => {
    let seed = 3260
    const draw = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    for (let i = 0; i < 48; i++) {
      const prints = [
        [1 + draw(5), 1000, draw(23)],
        ...Array.from({ length: 7 }, () => [1 + draw(7), 930 + draw(100), draw(21)] as const),
      ] as const
      const cuts = prints.map(() => draw(2) === 1)
      expect(await play(prints, cuts), JSON.stringify({ prints, cuts })).toEqual(
        await play(
          prints,
          prints.map(() => true),
        ),
      )
    }
  })
  it('按到达顺序处理同毫秒的两笔行情，忽略中间迟到的旧价', async () => {
    const prints: Tick[] = [
      [2, 951, 10],
      [1, 1000, 100],
      [2, 952, 9],
    ]
    const result = await play(prints, [])
    expect(result).toEqual(await play(prints, [true, true, true]))
    expect(result.trades.map(({ price, qty }) => [price, qty])).toEqual([
      ['951', '10'],
      ['952', '9'],
    ])
  })
  it('止损耗尽行情后撤单不补量，待强平仓位等下一笔', async () => {
    const env = await setup({ settleMs: 0 })
    expect(env.place('oBTC', 'buy', '19', undefined, { stopLoss: '980' }).ok).toBe(true)
    env.trade('oBTC', 1000)
    const sell = env.place('oBTC', 'sell', '1', '1100', { reduceOnly: true })
    if (!sell.ok) throw new Error(JSON.stringify(sell))
    env.trade('oBTC', 949, 0, 1)
    expect(env.held('oBTC')).toBe('18')
    env.wait(25)
    expect(env.cancel(sell.id!).ok).toBe(true)
    expect(env.held('oBTC')).toBe('18')
    expect(env.row('oBTC')?.liquidationReason).toBe('reached')
    expect(env.forced()).toEqual([])
    env.trade('oBTC', 940, 0, 18)
    expect(env.held('oBTC')).toBe('0')
  })
  it('标记价只和上一次标记价比先后，最新成交时间不挡强平', async () => {
    const env = await setup({ settleMs: 0 })
    long(env, { bBTC: '19' })
    expect(env.stop('bBTC', '980', 'mark').ok).toBe(true)
    env.wait(10)
    env.trade('bBTC', 1000)
    env.mark('bBTC', 930, 11)
    expect(env.held('bBTC')).toBe('19')
    expect(env.forced()).toEqual([])
    env.mark('bBTC', 930, 5)
    expect(env.forced()).toMatchObject([{ filledQty: '19', liquidation: { mark: '930' } }])
  })
  it('两个逐仓都等下一笔量，第三个品种仍能按独立标记价强平', async () => {
    const env = await setup({ settleMs: 0 })
    for (const name of ['oBTC', 'oETH', 'bBTC'] as const) env.isolate(name)
    long(env, { oBTC: '5', oETH: '5', bBTC: '5' })
    env.wait(1)
    env.trade('oBTC', 930, 0, 0)
    env.trade('oETH', 930, 0, 0)
    env.mark('bBTC', 930)
    expect(env.forced()).toMatchObject([{ instrument: refs.bBTC, filledQty: '5' }])
    expect(env.held('oBTC')).toBe('5')
    expect(env.held('oETH')).toBe('5')
  })
  it('每次到达的全部成交合计不超过本笔的量，同毫秒也分开核算', async () => {
    let seed = 3260
    const draw = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    for (let i = 0; i < 48; i++) {
      const env = await setup({ settleMs: 0 })
      expect(env.place('oBTC', 'buy', '19', undefined, { stopLoss: '980' }).ok).toBe(true)
      for (let j = 0; j < 10; j++) {
        const before = env.trades().length
        const amount = draw(21)
        env.trade('oBTC', j === 0 ? 1000 : 930 + draw(100), 0, amount)
        const filled = env
          .trades()
          .slice(before)
          .reduce((sum, trade) => sum + Number(trade.qty), 0)
        expect(filled).toBeLessThanOrEqual(amount)
        env.wait(draw(2))
      }
    }
  })
  it.each(['保护止损', 'closeOnTrigger', '随单止损', '强平'])('%s 和后续撮合共用一笔行情的量', async (kind) => {
    const env = await setup({ settleMs: 0 })
    expect(env.place('oBTC', 'buy', '19', undefined, kind === '随单止损' ? { stopLoss: '980' } : {}).ok).toBe(true)
    env.trade('oBTC', 1000)
    if (kind === '保护止损') expect(env.stop('oBTC', '980').ok).toBe(true)
    if (kind === 'closeOnTrigger')
      expect(
        env.gateway.place(
          {
            account: env.account,
            instrument: refs.oBTC,
            side: 'sell',
            type: 'stop',
            stopPrice: '980',
            qty: '19',
            closeOnTrigger: true,
          },
          'ui',
        ).ok,
      ).toBe(true)
    env.wait(1)
    env.trade('oBTC', 951, 0, 10)
    expect(
      env
        .trades()
        .slice(1)
        .map((t) => t.qty),
    ).toEqual(['10'])
    expect(env.held('oBTC')).toBe('9')
    expect(env.forced()).toHaveLength(kind === '强平' ? 1 : 0)
  })
  it('止损用掉十份后强平只用余量，下一笔另算', async () => {
    const env = await setup({ settleMs: 0 })
    long(env, { oBTC: '19' })
    expect(
      env.gateway.place(
        {
          account: env.account,
          instrument: refs.oBTC,
          side: 'sell',
          type: 'stop',
          stopPrice: '980',
          qty: '10',
          reduceOnly: true,
        },
        'ui',
      ).ok,
    ).toBe(true)
    env.wait(1)
    env.trade('oBTC', 949, 0, 12)
    expect(
      env
        .trades()
        .slice(1)
        .map((t) => t.qty),
    ).toEqual(['10', '2'])
    expect(env.forced()).toMatchObject([{ filledQty: '2' }])
    env.wait(1)
    env.trade('oBTC', 940, 0, 7)
    expect(env.held('oBTC')).toBe('0')
  })
})
type Env = Awaited<ReturnType<typeof setup>>

/** 来一条这家拿来判的那种价。 */
const send = (env: Env, name: Name, price: number, ago = 0) =>
  name.startsWith('o') ? env.trade(name, price, ago) : env.mark(name, price, ago)
/** 等满 5 秒，各来一条 1000（能判的）。 */
const steady = (env: Env, ...names: Name[]) => {
  env.wait(SETTLE_MS)
  for (const name of names) send(env, name, 1000)
}
/** 按 1000 买这么多，等到有能判的价。 */
const long = (env: Env, holding: Partial<Record<Name, string>>) => {
  const names = Object.keys(holding) as Name[]
  for (const name of names) {
    expect(env.place(name, 'buy', holding[name]!)).toMatchObject({ ok: true })
    // 挂单从本机时间的那一刻起算，本机快几秒就要等几秒（主线就是这样）
    env.wait(6000)
    env.trade(name, 1000)
    expect(env.held(name)).toBe(holding[name])
  }
  steady(env, ...names)
}
const reconnect = (env: Env, name: Name, away: number, path: Path = 'both') => {
  env.link(name, false, path)
  env.wait(away)
  env.link(name, true, path)
}

describe('触发后等成交量', () => {
  const reached = async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    env.mark('bBTC', 952.5)
    expect(env.place('bBTC', 'sell', '1', undefined, { reduceOnly: true }).ok).toBe(true)
    env.trade('bBTC', 940, 0, 1)
    expect(env.held('bBTC')).toBe('18')
    expect(env.row('bBTC')?.liquidationReason).toBe('reached')
    return env
  }

  it('手动减仓用完本笔量，已到线的余仓在下一笔成交强平', async () => {
    const env = await reached()
    env.trade('bBTC', 952.5, 0, 19)
    expect(env.held('bBTC')).toBe('0')
    expect(env.forced()).toMatchObject([{ filledQty: '18' }])
    env.mark('bBTC', 955)
    expect(env.held('bBTC')).toBe('0')
  })

  const triggeredTake = async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    const take = { takeProfit: '1001', takeProfitTrigger: 'mark' } as const
    expect(env.gateway.setProtection(env.account, refs.bBTC, take, 'ui').ok).toBe(true)
    env.wait(1)
    env.mark('bBTC', 1001)
    const order = env.orders().find((item) => item.state === 'working')!
    expect(order.triggered).toBe(true)
    return { env, id: order.id }
  }

  it('标记价止盈改价重启后，成交价越过新限价也要等新标记价触发', async () => {
    const { env, id } = await triggeredTake()
    expect(env.gateway.amend(id, { price: '1002' }, 'ui').ok).toBe(true)
    await env.restart(0)
    env.wait(SETTLE_MS)
    env.mark('bBTC', 1001)
    env.trade('bBTC', 1002.1, 0, 19)
    expect(env.held('bBTC')).toBe('19')
    env.mark('bBTC', 1002)
    env.trade('bBTC', 1002.1, 0, 19)
    expect(env.held('bBTC')).toBe('0')
  })

  it.each([false, true])('分三笔强平，标记价回升不撤销，平到一半重启=%s', async (restart) => {
    const env = await reached()
    env.trade('bBTC', 952.5, 0, 4)
    expect(env.held('bBTC')).toBe('14')
    env.mark('bBTC', 951)
    env.mark('bBTC', 955)
    expect(env.held('bBTC')).toBe('14')
    env.trade('bBTC', 955, 0, 5)
    expect(env.held('bBTC')).toBe('9')
    if (restart) await env.restart(0)
    env.trade('bBTC', 956, 0, 12)
    expect(env.held('bBTC')).toBe('0')
    expect(env.forced().map((order) => order.filledQty)).toEqual(['4', '5', '9'])
  })

  it('到线时成交量为零，从 SQLite 两次恢复后在等待期也按原目标取量', async () => {
    const store = openTradingStore({ path: ':memory:' })
    const env = await setup({ store })
    try {
      long(env, { oBTC: '19' })
      env.trade('oBTC', 940, 0, 0)
      expect(env.forced()).toEqual([])
      await env.restart(0)
      env.trade('oBTC', 1000, 0, 6)
      expect(env.held('oBTC')).toBe('13')
      await env.restart(0)
      env.trade('oBTC', 1000, 0, 19)
      expect(env.held('oBTC')).toBe('0')
      expect(env.forced().map(({ filledQty, liquidation }) => [filledQty, liquidation?.mark])).toEqual([
        ['6', '940'],
        ['13', '940'],
      ])
    } finally {
      env.gateway.dispose()
      store.close()
    }
  })

  it('标记价回升后撤单，按有效价重判安全才解除待强平', async () => {
    const env = await reached()
    env.mark('bBTC', 955)
    const order = env.place('bBTC', 'sell', '1', '1100', { reduceOnly: true })
    if (!order.ok) throw new Error(JSON.stringify(order))
    expect(env.cancel(order.id!).ok).toBe(true)
    await env.restart(0)
    env.trade('bBTC', 955, 0, 19)
    expect(env.held('bBTC')).toBe('18')
    expect(env.forced()).toEqual([])
  })

  async function oldLedger(filled: number, change?: (order: Order, trades: Trade[], time: number) => void) {
    const env = await setup()
    long(env, { bBTC: '19' })
    await env.flush()
    // 直接写旧格式的委托与成交，不经过新版建单和触发逻辑。
    const meta = { accountId: env.account, origin: 'adapter:gateway', rev: 0, deletedAt: null } as const
    const row = { ...meta, instrument: refs.bBTC, batchId: 'old', side: 'sell' } as const
    const stop: Order = {
      ...row,
      id: 'old-stop',
      type: 'stop',
      tif: 'GTC',
      qty: '19',
      price: null,
      stopPrice: '990',
      reduceOnly: true,
      exit: { leg: 'stopLoss', protection: true },
      state: filled ? 'partial' : 'working',
      filledQty: String(filled),
      avgPrice: filled ? '989' : null,
      createdAt: env.now(),
      endedAt: null,
      exchangeOrderId: null,
      comment: '',
      events: [{ time: env.now(), kind: 'sent', note: '' }],
    }
    env.wait(101)
    const trades: Trade[] = filled
      ? [
          {
            ...row,
            id: 'old-fill',
            orderId: stop.id,
            kind: 'fill',
            qty: String(filled),
            price: '989',
            time: env.now(),
            seq: 2,
            execId: null,
            fees: [],
            liquidity: 'taker',
            positionSide: null,
            effectHint: 'close',
            note: '',
            playbookId: null,
            dedupeKey: null,
          },
        ]
      : []
    if (filled) stop.events!.push({ time: env.now(), kind: 'partial', note: '' })
    env.wait(1)
    change?.(stop, trades, env.now())
    const batch = {
      ...meta,
      state: 'applied' as const,
      added: 1,
      skipped: 0,
      file: null,
      ids: { cashflows: [], intents: [], strategyVersions: [], accountSnapshots: [], reconcileRuns: [] },
    }
    const fills = trades.map((trade) => {
      trade.batchId = `batch-${trade.id}`
      return {
        ...batch,
        id: trade.batchId,
        time: trade.time,
        actionType: 'trade.add',
        ids: { ...batch.ids, orders: [], trades: [trade.id] },
      }
    })
    await env.port.commit({
      orders: [stop],
      // 行情时钟比本机慢，不能拿它和改单的本机时间直接比较。
      trades: trades.map((trade) => ({ ...trade, time: trade.time - 100 })),
      batches: [
        {
          ...batch,
          id: row.batchId,
          time: stop.createdAt,
          actionType: 'order.add',
          ids: { ...batch.ids, orders: [stop.id], trades: [] },
        },
        ...fills,
      ],
    })
    return { env, stop }
  }

  it.each([0, 2])('旧台账的最新价止损已成交 %i 份，重启后只续撮已触发的单', async (filled) => {
    const { env, stop } = await oldLedger(filled)
    await env.restart(0)
    expect(env.held('bBTC')).toBe(String(19 - filled))
    env.wait(SETTLE_MS)
    env.trade('bBTC', 1000, 0, 17)
    expect(env.held('bBTC')).toBe(filled ? '0' : '19')
    const restored = env.orders().find((order) => order.id === stop.id)
    if (filled) {
      expect(restored).toMatchObject({ state: 'filled', filledQty: '19' })
      expect(env.trades()).toContainEqual(expect.objectContaining({ orderId: stop.id, price: '1000', qty: '17' }))
    } else expect(restored).toMatchObject({ state: 'working', triggered: false })
  })

  it('旧台账 385c49ffa 的止盈部分成交后改价，重启和备份导入都等新标记价', async () => {
    const { env, stop } = await oldLedger(2, (order, trades, time) => {
      order.type = 'limit'
      order.exit = { leg: 'takeProfit', protection: true }
      order.price = '1005'
      order.stopPrice = null
      order.triggerPxType = 'mark'
      order.avgPrice = '1001'
      trades[0]!.price = '1001'
      order.events!.push({ time, kind: 'amended', note: 'price 1001 → 1005; trigger last → mark' })
    })
    const { records } = await env.port.dump()
    await env.restart(0)
    expect(env.held('bBTC')).toBe('17')
    env.wait(SETTLE_MS)
    env.mark('bBTC', 1000)
    env.trade('bBTC', 1006, 0, 19)
    expect(env.held('bBTC')).toBe('17')
    env.mark('bBTC', 1005)
    env.trade('bBTC', 1006, 0, 19)
    expect(env.held('bBTC')).toBe('0')

    const port = createMemoryPort()
    const imported = createLedger({ open: async () => port })
    expect(await imported.importAll(serializeBackup(records, LEDGER_FORMAT, env.now()))).toMatchObject({ ok: true })
    expect(imported.orderById(stop.id)?.triggered).toBe(false)
    expect((await port.dump()).records.orders.find((order) => order.id === stop.id)?.triggered).toBe(false)
  })

  it.each([
    ['665a9b642 的止损改价', 'stop 990 → 970', { stopPrice: '970' }, 969, '9'],
    ['止损改量', 'qty 19 → 7', { qty: '7' }, 989, '12'],
    ['止损改触发价类型', 'trigger mark → last', {}, 989, '9'],
  ] as const)('旧台账%s后重启，价格重新到线才续撮', async (_, note, patch, price, left) => {
    const { env } = await oldLedger(2, (order, _trades, time) => {
      delete order.exit
      Object.assign(order, { qty: '10' }, patch)
      order.events!.push({ time, kind: 'amended', note })
    })
    await env.restart(0)
    expect(env.held('bBTC')).toBe('17')
    env.wait(SETTLE_MS)
    env.trade('bBTC', 1000)
    expect(env.held('bBTC')).toBe('17')
    env.trade('bBTC', price)
    expect(env.held('bBTC')).toBe(left)
  })

  it('旧台账改量后再次部分成交，重启按最后一笔成交续撮', async () => {
    const { env } = await oldLedger(2, (order, trades, time) => {
      order.qty = '10'
      order.filledQty = '4'
      order.events!.push({ time, kind: 'amended', note: 'qty 19 → 10' })
      trades.push({ ...trades[0]!, id: 'old-second', seq: 3, time: time + 1 })
    })
    await env.restart(1)
    expect(env.held('bBTC')).toBe('15')
    env.wait(SETTLE_MS)
    env.trade('bBTC', 1000)
    expect(env.held('bBTC')).toBe('9')
  })

  it.each([true, false])('旧台账同毫秒成交与改量，先成交=%s', async (fillFirst) => {
    const { env } = await oldLedger(2, (order, trades) => {
      order.qty = '10'
      order.events!.splice(fillFirst ? 2 : 1, 0, { time: trades[0]!.time, kind: 'amended', note: 'qty 19 → 10' })
    })
    await env.restart(0)
    env.wait(SETTLE_MS)
    env.trade('bBTC', 1000)
    expect(env.held('bBTC')).toBe(fillFirst ? '17' : '9')
  })

  it('旧台账只改止盈止损腿，不重置本单触发状态', async () => {
    const { env } = await oldLedger(2, (order, _trades, time) => {
      order.events!.push({ time, kind: 'amended', note: 'takeProfit 1010 → 1020; stopLoss 980 → 970' })
    })
    await env.restart(0)
    env.wait(SETTLE_MS)
    env.trade('bBTC', 1000)
    expect(env.held('bBTC')).toBe('0')
  })

  it.each(['缺少事件', '缺少成交', '改单内容不明', '再次成交与改单同毫秒且无事件'])(
    '旧台账%s，等重新触发并记录一次警告',
    async (why) => {
      const { env, stop } = await oldLedger(2, (order, trades, time) => {
        if (why === '缺少事件') delete order.events
        else if (why === '缺少成交') trades.length = 0
        else if (why === '改单内容不明') order.events!.push({ time, kind: 'amended', note: '' })
        else {
          order.qty = '10'
          order.filledQty = '4'
          order.events!.push({ time, kind: 'amended', note: 'qty 19 → 10' })
          trades.push({ ...trades[0]!, id: 'old-second', seq: 3, time })
        }
      })
      const warn = vi.fn()
      const ledger = createLedger({ open: async () => env.port, log: { ...silentLogger, warn } })
      await ledger.ready
      expect(ledger.orderById(stop.id)?.triggered).toBe(false)
      expect(warn).toHaveBeenCalledExactlyOnceWith('ledger', expect.stringContaining(stop.id))
    },
  )

  it('条件单每次落盘都明确写触发状态，包括改条件、撤单和重挂', async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    const saved = async (id: string, triggered: boolean) => {
      await env.flush()
      const { records } = await env.port.dump()
      expect(records.orders.find((order) => order.id === id)?.triggered).toBe(triggered)
    }
    const place = () => {
      const result = env.gateway.place(
        {
          account: env.account,
          instrument: refs.bBTC,
          side: 'sell',
          type: 'stop_limit',
          price: '985',
          stopPrice: '990',
          qty: '10',
          reduceOnly: true,
        },
        'ui',
      )
      if (!result.ok) throw new Error(JSON.stringify(result))
      return result.id!
    }
    const id = place()
    await saved(id, false)
    for (const patch of [{ price: '984' }, { stopPrice: '991' }, { qty: '9' }]) {
      env.wait(1)
      env.trade('bBTC', 980)
      await saved(id, true)
      expect(env.gateway.amend(id, patch, 'ui').ok).toBe(true)
      await saved(id, false)
    }
    expect(env.cancel(id).ok).toBe(true)
    await saved(id, false)
    await saved(place(), false)
    const { env: takeEnv, id: takeId } = await triggeredTake()
    expect(takeEnv.gateway.amend(takeId, { triggerPxType: 'last' }, 'ui').ok).toBe(true)
    await takeEnv.flush()
    expect((await takeEnv.port.dump()).records.orders.find((order) => order.id === takeId)?.triggered).toBe(false)
  })

  it('止损部分成交后改量，重启后旧成交不算新触发', async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    const stop = env.gateway.place(
      {
        account: env.account,
        instrument: refs.bBTC,
        side: 'sell',
        type: 'stop',
        stopPrice: '990',
        qty: '10',
        reduceOnly: true,
      },
      'ui',
    )
    if (!stop.ok) throw new Error(JSON.stringify(stop))
    env.wait(1)
    env.trade('bBTC', 989, 0, 2)
    expect(env.held('bBTC')).toBe('17')
    expect(env.gateway.amend(stop.id!, { qty: '7' }, 'ui').ok).toBe(true)
    await env.restart(0)
    env.wait(SETTLE_MS)
    env.trade('bBTC', 1000)
    expect(env.held('bBTC')).toBe('17')
    env.trade('bBTC', 989)
    expect(env.held('bBTC')).toBe('12')
  })

  it('标记止损已触发，改为最新价重启后只等成交越线', async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    expect(env.stop('bBTC', '990', 'mark').ok).toBe(true)
    env.wait(1)
    env.mark('bBTC', 989)
    const stop = env.orders().find((item) => item.type === 'stop')!
    expect(stop.triggered).toBe(true)
    expect(env.gateway.amend(stop.id, { triggerPxType: 'last' }, 'ui').ok).toBe(true)
    await env.restart(0)
    env.wait(SETTLE_MS)
    env.mark('bBTC', 989)
    env.trade('bBTC', 1000)
    expect(env.held('bBTC')).toBe('19')
    env.trade('bBTC', 989)
    expect(env.held('bBTC')).toBe('0')
  })

  it('撤掉已触发的止盈并重挂，重启后新单独立等标记价', async () => {
    const { env, id } = await triggeredTake()
    expect(env.cancel(id).ok).toBe(true)
    expect(
      env.gateway.setProtection(env.account, refs.bBTC, { takeProfit: '1002', takeProfitTrigger: 'mark' }, 'ui').ok,
    ).toBe(true)
    await env.restart(0)
    env.wait(SETTLE_MS)
    env.mark('bBTC', 1001)
    env.trade('bBTC', 1003)
    expect(env.held('bBTC')).toBe('19')
    env.mark('bBTC', 1002)
    env.trade('bBTC', 1003)
    expect(env.held('bBTC')).toBe('0')
  })

  it('200 组随机事件逐步重启与连续运行的仓位、委托和余额完全一致', async () => {
    const coverage = { forced: 0, markStop: 0, repriced: 0 }
    for (let round = 1; round <= 200; round++) {
      let seed = 3260 + round
      const draw = (max: number) => (seed = (seed * 48271) % 2147483647) % max
      const scenario = round % 8
      const liquidate = scenario < 2
      const name = scenario === 1 ? 'oBTC' : 'bBTC'
      const qty = liquidate ? 30 + draw(7) : 10 + draw(10)
      const label = `第 ${round} 组`
      const a = await setup({ tiers: liquidate })
      const b = await setup({ tiers: liquidate })
      const step = async (act: (env: Env) => void) => {
        for (const env of [a, b]) {
          env.wait(SETTLE_MS)
          act(env)
        }
        await a.flush()
        await b.restart(0)
        expect(b.positions(), label).toEqual(a.positions())
        expect(b.trades(), label).toEqual(a.trades())
        expect(b.orders(), label).toEqual(a.orders())
        expect(b.cash(), label).toBe(a.cash())
      }
      if (liquidate)
        await step((env) => expect(env.gateway.setLeverage(env.account, refs[name], 40, 'ui').ok).toBe(true))
      await step((env) => expect(env.place(name, 'buy', String(qty)).ok).toBe(true))
      await step((env) => env.trade(name, 1000))
      expect(a.held(name), label).toBe(String(qty))
      if (liquidate) {
        const low = 900 + draw(31)
        await step((env) => {
          // 两路先收到安全价，越线都发生在行情恢复之后。
          send(env, name, 1000)
          env.wait(1)
          if (name === 'bBTC') env.mark(name, low)
          else env.trade(name, low, 0, 0)
        })
        const mark = String(low)
        if (name === 'oBTC') {
          // 零量越线，再在安全价分两笔供量，不能靠再次越线补平。
          expect(a.forced(), label).toEqual([])
          const first = 1 + draw(qty - 1)
          await step((env) => env.trade(name, 1000, 0, first))
          expect(a.held(name), label).toBe(String(qty - first))
          await step((env) => env.trade(name, 1000, 0, qty))
          expect(a.forced(), label).toMatchObject([
            { filledQty: String(first), liquidation: { source: 'last', mark } },
            { filledQty: String(qty - first), liquidation: { source: 'last', mark } },
          ])
        } else
          expect(a.forced(), label).toMatchObject([{ filledQty: String(qty), liquidation: { source: 'mark', mark } }])
        expect(a.held(name), label).toBe('0')
        coverage.forced++
      } else if (scenario === 2) {
        const stop = 980 + draw(11)
        const low = stop - 1 - draw(8)
        await step((env) => expect(env.stop(name, String(stop), 'mark').ok).toBe(true))
        const id = a.orders().find((order) => order.type === 'stop')!.id
        await step((env) => env.trade(name, low, 0, qty))
        expect(
          a.orders().find((o) => o.id === id),
          label,
        ).toMatchObject({ triggered: false, filledQty: '0' })
        await step((env) => env.mark(name, low))
        expect(
          a.orders().find((o) => o.id === id),
          label,
        ).toMatchObject({ triggered: true, filledQty: '0' })
        await step((env) => env.trade(name, 1000, 0, qty))
        expect(
          a.orders().find((o) => o.id === id),
          label,
        ).toMatchObject({ state: 'filled', filledQty: String(qty) })
        expect(a.forced(), label).toEqual([])
        coverage.markStop++
      } else {
        const take = { takeProfit: String(1001 + draw(3)), takeProfitTrigger: 'mark' } as const
        await step((env) => expect(env.gateway.setProtection(env.account, refs.bBTC, take, 'ui').ok).toBe(true))
        let last = 1000
        let repriced = false
        for (let i = 0; i < 12; i++) {
          const price = 1001 + draw(6)
          const amount = draw(5)
          const kind = draw(4)
          if (kind === 0) {
            const live = a.orders().find((item) => item.state === 'working' || item.state === 'partial')
            if (!live) continue
            const next = String(Math.max(last + 1, price))
            await step((env) => expect(env.gateway.amend(live.id, { price: next }, 'ui').ok).toBe(true))
            if (live.triggered && live.price !== next) {
              expect(
                a.orders().find((o) => o.id === live.id),
                label,
              ).toMatchObject({ price: next, triggered: false })
              repriced = true
            }
          } else if (kind === 1) await step((env) => env.mark(name, price + amount * 2))
          else {
            last = price + amount * 2
            await step((env) => env.trade(name, last, 0, amount))
          }
        }
        if (repriced) coverage.repriced++
      }
      a.gateway.dispose()
      b.gateway.dispose()
    }
    for (const [event, count] of Object.entries(coverage)) expect(count, event).toBeGreaterThanOrEqual(20)
  }, 120_000)
})

describe('成交与标记价各自判定止损和强平', () => {
  it.each([-1, 0, 1])('重连后标记价时间偏移 %i 毫秒，迟到成交不补判等待期内的标记价', async (offset) => {
    const env = await setup()
    long(env, { bBTC: '19' })
    expect(env.stop('bBTC', '980', 'mark').ok).toBe(true)
    reconnect(env, 'bBTC', 60_000)
    env.wait(100)
    env.mark('bBTC', 970, -offset)
    env.wait(10)
    env.trade('bBTC', 990, 60, 19)
    expect(env.held('bBTC')).toBe('19')
    env.wait(SETTLE_MS)
    env.trade('bBTC', 990, 0, 19)
    expect(env.held('bBTC')).toBe('19')
    env.mark('bBTC', 970)
    expect(env.orders().find((order) => order.type === 'stop')?.triggered).toBe(true)
    env.wait(1)
    env.mark('bBTC', 1000)
    env.trade('bBTC', 990, 1, 19)
    expect(env.trades().filter((trade) => trade.side === 'sell')).toMatchObject([{ price: '990', qty: '19' }])
    expect(env.forced()).toEqual([])
  })

  it.each([-1, 0, 1])('盘口放出成交时，标记价时间偏移 %i 毫秒不影响最新价止损', async (offset) => {
    const env = await setup()
    long(env, { bBTC: '19' })
    expect(env.stop('bBTC', '980').ok).toBe(true)
    reconnect(env, 'bBTC', 60_000)
    const pairing = env.pairing()
    pairing.book(true)
    env.wait(100)
    pairing.trade({ id: 'delayed', time: env.now(), price: 970, amount: 19, side: 'buy' })
    env.wait(1)
    env.mark('bBTC', 1000, -offset)
    expect(env.held('bBTC')).toBe('19')
    env.wait(1)
    pairing.quote({ bid: 969, ask: 971, bidSize: 19, askSize: 19 }, env.now())
    pairing.close()
    env.trade('bBTC', 1000)
    expect(env.trades().filter((trade) => trade.side === 'sell')).toMatchObject([{ price: '970', qty: '19' }])
    expect(env.held('bBTC')).toBe('0')
  })

  it('等待期的越线标记价不会随成交或缓存重播强平，等下一条新标记价', async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    reconnect(env, 'bBTC', 60_000)
    env.wait(100)
    env.mark('bBTC', 940)
    env.trade('bBTC', 930)
    expect(env.held('bBTC')).toBe('19')
    env.wait(SETTLE_MS)
    env.trade('bBTC', 930)
    env.cached('bBTC')
    expect(env.forced()).toEqual([])
    env.mark('bBTC', 940)
    expect(env.forced()).toMatchObject([{ filledQty: '19', liquidation: { mark: '940', source: 'mark' } }])
  })

  it('同毫秒的第二条标记价越线就触发，标记价本身不提供止损成交量', async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    expect(env.stop('bBTC', '980', 'mark').ok).toBe(true)
    env.wait(1)
    env.mark('bBTC', 1000)
    env.mark('bBTC', 970)
    expect(env.orders().find((order) => order.type === 'stop')?.triggered).toBe(true)
    expect(env.held('bBTC')).toBe('19')
  })

  it('200 组有序交错中，止损只在指定的那一路越线时触发', async () => {
    let seed = 3260
    const draw = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    for (let round = 0; round < 200; round++) {
      const last = await setup()
      const mark = await setup()
      for (const env of [last, mark]) {
        long(env, { bBTC: '19' })
        expect(env.stop('bBTC', '980', env === last ? 'last' : 'mark').ok).toBe(true)
        env.wait(20)
      }
      const tradeHit = draw(6)
      const markHit = draw(6)
      let trades = 0
      let marks = 0
      while (trades < 5 || marks < 5) {
        const isTrade = marks === 5 || (trades < 5 && draw(2) === 0)
        if (isTrade) trades++
        else marks++
        for (const env of [last, mark]) {
          if (isTrade) env.trade('bBTC', trades === tradeHit ? 970 : 1000, 20 - trades * 2, 0)
          else env.mark('bBTC', marks === markHit ? 970 : 1000, 19 - marks * 2)
        }
        const triggered = (env: Env) => env.orders().find((order) => order.type === 'stop')?.triggered === true
        expect(triggered(last), `第 ${round} 组，成交 ${trades}`).toBe(tradeHit > 0 && trades >= tradeHit)
        expect(triggered(mark), `第 ${round} 组，标记 ${marks}`).toBe(markHit > 0 && marks >= markHit)
      }
      for (const env of [last, mark]) {
        env.trade('bBTC', 990, 0, 19)
        expect(env.held('bBTC')).toBe((env === last ? tradeHit : markHit) ? '0' : '19')
        env.gateway.dispose()
      }
    }
  }, 90_000)
})

type Case = {
  name: string
  options?: Options
  hold?: Partial<Record<Name, string>>
  run: (env: Env) => void | Promise<void>
  held: Partial<Record<Name, string>>
  /** 强平单有几张。 */
  forced: number
  balance?: number
}

// 五轮审查里的复现例子，期望按现在的规则写。前面的编号是「第几轮-第几条」。
const reviews: Case[] = [
  {
    name: '1-1 断线 60 秒，补发 45 秒前的 940，再来 1000：不平',
    hold: { oBTC: '19' },
    run: (env) => {
      reconnect(env, 'oBTC', 60_000)
      env.trade('oBTC', 940, 45_000)
      env.trade('oBTC', 1000)
      steady(env, 'oBTC')
    },
    held: { oBTC: '19' },
    forced: 0,
    balance: 990.5,
  },
  {
    name: '1-1 重启后补发 45 秒前的 940，再来 1000：不平',
    hold: { oBTC: '19' },
    run: async (env) => {
      await env.restart(60_000)
      env.trade('oBTC', 940, 45_000)
      env.trade('oBTC', 1000)
      steady(env, 'oBTC')
    },
    held: { oBTC: '19' },
    forced: 0,
    balance: 990.5,
  },
  ...(['oBTC', 'bBTC'] as const).map((name): Case => ({
    name: `1-2 逐仓止损 980，跳到${name === 'oBTC' ? ' 950.1' : '标记价 951、成交价 945'}：按强平处理，余额不低于 40.5`,
    run: (env) => {
      env.isolate(name)
      long(env, { [name]: '19' })
      env.stop(name, '980')
      env.wait(1000)
      if (name === 'bBTC') env.mark(name, 951)
      env.trade(name, name === 'oBTC' ? 950.1 : 945)
      expect(env.balance()).toBeGreaterThanOrEqual(40.5)
    },
    held: { [name]: '0' },
    forced: 1,
  })),
  {
    name: '1-3、3-2 重启后没有成交：5 秒内的标记价 940、930 不判，满 5 秒来一条 940 就平',
    hold: { bBTC: '19' },
    run: async (env) => {
      await env.restart(60_000)
      env.wait(100)
      env.mark('bBTC', 940)
      env.wait(SETTLE_MS - 101)
      env.mark('bBTC', 930)
      expect(env.forced()).toEqual([])
      env.wait(1)
      env.mark('bBTC', 940)
      env.mark('bBTC', 1000, -1)
      expect(env.forced()[0]).toMatchObject({ liquidation: { mark: '940', source: 'mark', gap: true } })
    },
    held: { bBTC: '0' },
    forced: 1,
  },
  {
    name: '1-4 四档逐仓连着减仓：余额不低于没押的 950',
    options: { cash: '6000', tiers: true },
    run: (env) => {
      env.isolate('oBTC')
      long(env, { oBTC: '100' })
      for (const price of [954, 930]) {
        env.wait(1000)
        env.trade('oBTC', price)
      }
      expect(env.balance()).toBeGreaterThanOrEqual(950)
    },
    held: { oBTC: '0' },
    forced: 2,
  },
  ...(['手动全平', '止损 980', '手动平 18 份'] as const).map((how): Case => ({
    name: `2-1 BTC 多 19、ETH 空 0.01，标记价 955、成交价 940，${how}：平光补到 0`,
    run: (env) => {
      expect(env.place('bETH', 'sell', '0.01')).toMatchObject({ ok: true })
      env.trade('bETH', 1000)
      long(env, { bBTC: '19' })
      env.mark('bETH', 1000)
      if (how === '止损 980') env.stop('bBTC', '980')
      else env.place('bBTC', 'sell', how === '手动全平' ? '19' : '18')
      env.wait(1000)
      env.mark('bBTC', 955)
      env.trade('bBTC', 940)
    },
    held: { bBTC: '0', bETH: '0' },
    forced: how === '手动平 18 份' ? 2 : 1,
    balance: 0,
  })),
  ...[6000, -6000].flatMap((skew) =>
    (['oBTC', 'bBTC'] as const).map((name): Case => ({
      name: `2-2 本机时钟差 ${skew} 毫秒，${name === 'oBTC' ? '成交价' : '标记价'} 940：照常平一次`,
      options: { skew },
      hold: { [name]: '19' },
      run: (env) => {
        for (let i = 0; i < 20; i += 1) {
          env.wait(3000)
          send(env, name, 940)
        }
      },
      held: { [name]: '0' },
      forced: 1,
    })),
  ),
  {
    name: '2-2 本机慢 6 秒，重连后补发 3 秒前的 940，再来 1000：不平',
    options: { skew: -6000 },
    hold: { oBTC: '19' },
    run: (env) => {
      reconnect(env, 'oBTC', 60_000)
      env.trade('oBTC', 940, 3000)
      env.trade('oBTC', 1000)
      steady(env, 'oBTC')
    },
    held: { oBTC: '19' },
    forced: 0,
  },
  {
    name: '2-3 ETH 补来一笔早 500 毫秒的，不拖住全仓：BTC 跌到 890 两份都平',
    hold: { oBTC: '10', oETH: '9' },
    run: (env) => {
      env.trade('oETH', 999, 500)
      env.wait(3000)
      env.trade('oBTC', 890)
    },
    held: { oBTC: '0', oETH: '0' },
    forced: 2,
  },
  {
    name: '2-3 一小时里 ETH 没有新成交（超过 60 秒）：先不判，ETH 来一笔就判',
    hold: { oBTC: '10', oETH: '9' },
    run: (env) => {
      env.wait(3_600_000)
      env.trade('oBTC', 890)
      expect(env.forced()).toEqual([])
      env.trade('oETH', 1000)
    },
    held: { oBTC: '0', oETH: '0' },
    forced: 2,
  },
  {
    name: '2-4 BTC 两边各挂 12 张，ETH 成交 1 张：两张挂单都留着',
    run: (env) => {
      env.place('oBTC', 'buy', '12', '900')
      env.trade('oBTC', 1000)
      env.place('oBTC', 'sell', '12', '1100')
      env.place('oETH', 'buy', '1')
      env.trade('oETH', 1000)
      expect(env.orders().filter((order) => order.state === 'working')).toHaveLength(2)
    },
    held: { oETH: '1' },
    forced: 0,
  },
  {
    name: '2-5 BTC 挂买 19.9 张，ETH 成交 0.01 张：BTC 按挂单费成交',
    run: (env) => {
      env.place('oBTC', 'buy', '0.001', '1')
      env.trade('oBTC', 1010)
      env.place('oBTC', 'buy', '19.9', '1000')
      env.place('oETH', 'buy', '0.01')
      env.trade('oETH', 1000)
      env.trade('oBTC', 999.9)
      const fill = env.trades().find((trade) => trade.instrument === refs.oBTC)
      expect(fill).toMatchObject({ liquidity: 'maker', fees: [{ amount: '3.98' }] })
    },
    held: { oBTC: '19.9' },
    forced: 0,
  },
  {
    name: '3-1 重连后第 100 毫秒补发重连前 100 毫秒的 940，再来 1000：不平',
    hold: { oBTC: '19' },
    run: (env) => {
      reconnect(env, 'oBTC', 60_000)
      env.wait(100)
      env.trade('oBTC', 940, 200)
      env.trade('oBTC', 1000)
      steady(env, 'oBTC')
    },
    held: { oBTC: '19' },
    forced: 0,
    balance: 990.5,
  },
  ...[100, 500].map((at): Case => ({
    name: `3-3 重启后第 ${at} 毫秒送来缓存的标记价 1000：成交 940、同一条缓存再推都不判，新的标记价 940 才平`,
    hold: { bBTC: '19' },
    run: async (env) => {
      await env.restart(60_000)
      env.wait(at)
      env.cached('bBTC')
      env.wait(SETTLE_MS)
      env.trade('bBTC', 940)
      env.cached('bBTC')
      expect(env.forced()).toEqual([])
      env.mark('bBTC', 940)
    },
    held: { bBTC: '0' },
    forced: 1,
  })),
  ...(['mark', 'trade'] as const).map((path): Case => ({
    name: `4-1 只有${path === 'mark' ? '标记价' : '成交'}那一路断 1 秒再连上：5 秒内的 940 不平，之后的平`,
    hold: { bBTC: '19' },
    run: (env) => {
      reconnect(env, 'bBTC', 1000, path)
      env.wait(10)
      env.trade('bBTC', 940)
      env.mark('bBTC', 940)
      expect(env.forced()).toEqual([])
      env.wait(SETTLE_MS)
      env.trade('bBTC', 940)
      expect(env.forced()).toEqual([])
      env.mark('bBTC', 940)
    },
    held: { bBTC: '0' },
    forced: 1,
  })),
  {
    name: '4-2 刚连上、刚重连那几秒的价照常显示、照常撮合挂单',
    run: (env) => {
      env.place('bBTC', 'buy', '1', '1000')
      env.wait(450)
      env.trade('bBTC', 990)
      expect([env.held('bBTC'), env.row('bBTC')!.mark]).toEqual(['1', '990'])
      env.mark('bBTC', 1000)
      expect(env.row('bBTC')!.mark).toBe('1000')
      reconnect(env, 'bBTC', 60_000)
      env.wait(450)
      env.mark('bBTC', 985)
      expect(env.row('bBTC')!.mark).toBe('985')
    },
    held: { bBTC: '1' },
    forced: 0,
  },
  {
    name: '4-原有 标记价停在 1000 又没报断线：102 秒里 20 笔成交 940 都不平，标记价来 940 才平',
    hold: { bBTC: '19' },
    run: (env) => {
      for (let i = 0; i < 20; i += 1) {
        env.wait(5100)
        env.trade('bBTC', 940)
        env.cached('bBTC')
      }
      expect(env.forced()).toEqual([])
      env.mark('bBTC', 940)
    },
    held: { bBTC: '0' },
    forced: 1,
  },
  {
    name: '5-1 标记价断着时成交过 940，重连后加仓到 19 份、成交 1000：不平',
    hold: { bBTC: '1' },
    run: (env) => {
      env.link('bBTC', false, 'mark')
      env.wait(1000)
      env.trade('bBTC', 940)
      env.link('bBTC', true, 'mark')
      env.wait(400)
      env.place('bBTC', 'buy', '18')
      env.wait(50)
      env.trade('bBTC', 1000)
      steady(env, 'bBTC')
    },
    held: { bBTC: '19' },
    forced: 0,
  },
  ...(
    [
      ['成交价', 'oBTC', 'oETH'],
      ['标记价', 'bBTC', 'bETH'],
    ] as const
  ).map(([kind, btc, eth]): Case => ({
    name: `5-2 全仓只有 BTC 断 10 秒（${kind}）：BTC 890 先不判，ETH 来了新价 1080 也没到线`,
    hold: { [btc]: '10', [eth]: '9' },
    run: (env) => {
      reconnect(env, btc, 10_000)
      send(env, eth, 1080, 2000)
      send(env, btc, 890)
      env.wait(SETTLE_MS)
      send(env, btc, 890)
      expect(env.forced()).toEqual([])
      send(env, eth, 1080)
    },
    held: { [btc]: '10', [eth]: '9' },
    forced: 0,
  })),
  {
    name: '5-3 按标记价触发的止损 985，两路重连后只来了缓存的标记价：成交越线也不触发',
    hold: { bBTC: '19' },
    run: (env) => {
      expect(env.stop('bBTC', '985', 'mark')).toMatchObject({ ok: true })
      expect(env.orders().find((order) => order.type === 'stop')).toMatchObject({ triggerPxType: 'mark' })
      reconnect(env, 'bBTC', 60_000)
      env.wait(450)
      env.cached('bBTC')
      env.wait(151)
      env.trade('bBTC', 980)
      expect(env.held('bBTC')).toBe('19')
      env.trade('bBTC', 940)
    },
    held: { bBTC: '19' },
    forced: 0,
  },
  {
    name: '5-4 显示的强平价跟判断一致：ETH 迟到的 1080 两边都认，BTC 到 890 不写到线、也不平',
    hold: { bBTC: '10', bETH: '9' },
    run: (env) => {
      env.wait(12_000)
      env.mark('bETH', 1080, 7000)
      env.mark('bBTC', 920)
      expect(Number(env.row('bBTC')!.liquidationPrice)).toBeLessThan(840)
      env.mark('bBTC', 890, -1)
      expect(env.view().reached).toBe(false)
    },
    held: { bBTC: '10', bETH: '9' },
    forced: 0,
  },
  {
    name: '5-原有 币安重连后还在等：OKX 的逐仓照常平，币安的逐仓不动',
    options: { cash: '2000' },
    run: (env) => {
      env.isolate('oBTC')
      env.isolate('bETH')
      long(env, { oBTC: '10', bETH: '8' })
      reconnect(env, 'bETH', 9000)
      env.mark('bETH', 940)
      env.trade('oBTC', 940)
    },
    held: { oBTC: '0', bETH: '8' },
    forced: 1,
  },
  {
    name: '5-原有 重启后 18 秒没有行情：第一笔 940 到了就平，写明断线期间越过',
    hold: { oBTC: '19' },
    run: async (env) => {
      await env.restart(60_000)
      env.wait(18_000)
      expect(env.held('oBTC')).toBe('19')
      env.trade('oBTC', 940)
      expect(env.forced()[0]).toMatchObject({ liquidation: { gap: true } })
    },
    held: { oBTC: '0' },
    forced: 1,
  },
]

// 审查没单独举、规则里写了的。
const rules: Case[] = [
  {
    name: '差 1 毫秒满 5 秒的不平，满了的第一条就平',
    hold: { oBTC: '19' },
    run: (env) => {
      reconnect(env, 'oBTC', 1000)
      env.wait(SETTLE_MS - 1)
      env.trade('oBTC', 940)
      expect(env.forced()).toEqual([])
      env.wait(1)
      env.trade('oBTC', 940)
    },
    held: { oBTC: '0' },
    forced: 1,
  },
  {
    name: '满 5 秒以后才到、服务器时间比收到过的早：不算',
    hold: { oBTC: '19' },
    run: (env) => {
      reconnect(env, 'oBTC', 1000)
      env.trade('oBTC', 1000)
      env.wait(SETTLE_MS)
      env.trade('oBTC', 940, SETTLE_MS + 1)
    },
    held: { oBTC: '19' },
    forced: 0,
  },
  {
    name: 'ETH 重连，同一家的 BTC 逐仓也重新等 5 秒',
    options: { cash: '2000' },
    run: (env) => {
      env.isolate('oBTC')
      long(env, { oBTC: '19', oETH: '1' })
      reconnect(env, 'oETH', 1000)
      env.trade('oBTC', 940)
      expect(env.forced()).toEqual([])
      env.wait(SETTLE_MS)
      env.trade('oBTC', 940)
    },
    held: { oBTC: '0', oETH: '1' },
    forced: 1,
  },
  {
    name: '全仓里有一份的行情还断着：整池不判',
    hold: { oBTC: '10', oETH: '9' },
    run: (env) => {
      env.link('oETH', false)
      env.wait(1000)
      env.trade('oBTC', 800)
    },
    held: { oBTC: '10', oETH: '9' },
    forced: 0,
  },
  {
    name: '数据源没说按哪种价判：不强平',
    options: { judged: false },
    hold: { oBTC: '19' },
    run: (env) => {
      env.wait(1000)
      env.trade('oBTC', 900)
    },
    held: { oBTC: '19' },
    forced: 0,
  },
]

const play = async (one: Case, options: Options = {}) => {
  const env = await setup({ ...one.options, ...options })
  if (one.hold) long(env, one.hold)
  await one.run(env)
  return env
}
const outcome = (env: Env, one: Case) => ({
  held: Object.fromEntries(Object.keys(one.held).map((name) => [name, env.held(name as Name)])),
  forced: env.forced().length,
})

describe('判强平用哪个价：五轮审查的复现例子', () => {
  it.each([...reviews, ...rules].map((one) => [one.name, one] as const))('%s', async (_, one) => {
    const env = await play(one)
    expect(outcome(env, one)).toEqual({ held: one.held, forced: one.forced })
    if (one.balance !== undefined) expect(env.balance()).toBeCloseTo(one.balance, 6)
  })

  it('等 5 秒是有用的：改成 0，补发旧价的例子都会误平', async () => {
    const backfilled = reviews.filter((one) => /^(1-1|3-1)|2-2 本机慢 6 秒/.test(one.name))
    expect(backfilled).toHaveLength(4)
    for (const one of backfilled) {
      const env = await play(one, { settleMs: 0 })
      expect(outcome(env, one)).toEqual({ held: { oBTC: '0' }, forced: 1 })
    }
  })
})

const covers = (env: Env) => env.cashflows().filter((flow) => flow.kind === 'platform_cover')

const mixed = async () => {
  const env = await setup()
  env.isolate('bETH')
  env.place('bBTC', 'buy', '10')
  env.trade('bBTC', 1000)
  env.place('bETH', 'buy', '5000')
  env.trade('bETH', 1)
  env.wait(SETTLE_MS)
  env.mark('bBTC', 1000)
  env.mark('bETH', 1)
  env.wait(1)
  expect(env.view()).toMatchObject({ balance: '992.5', isolatedMargin: '250', available: '242.5' })
  return env
}

describe('强平入账', () => {
  it('6-1 全仓余额为负时，逐仓仍以 950.5 入账，最多扣 150', async () => {
    const close = async (isolatedFirst: boolean) => {
      const env = await setup()
      env.isolate('oBTC')
      long(env, { bBTC: '10', bETH: '6', oBTC: '3' })
      env.wait(1)
      env.mark('bETH', 1050)
      env.place('bBTC', 'sell', '10')
      env.trade('bBTC', 900)
      expect(env.balance()).toBeCloseTo(-14)
      const isolated = () => {
        const before = env.balance()
        env.trade('oBTC', 940)
        expect(env.balance() - before).toBeCloseTo(-150)
        expect(env.trades().find((t) => t.pricing?.basis === 'liquidation')?.price).toBe('950.5')
      }
      if (isolatedFirst) isolated()
      env.place('bETH', 'sell', '6')
      env.trade('bETH', 1050)
      expect(env.balance()).toBe(isolatedFirst ? 132.85 : 282.85)
      if (!isolatedFirst) isolated()
      expect(env.view().positions).toEqual([])
      expect(covers(env)).toEqual([])
      expect(env.balance()).toBe(132.85)
    }
    await close(true)
    await close(false)
  })

  it.each([0, 100])('相隔 %d 毫秒，每笔只按平仓当时仍锁住的保证金结算', async (delay) => {
    for (const crossFirst of [true, false]) {
      const env = await setup()
      env.isolate('bETH')
      env.place('bBTC', 'buy', '19')
      env.trade('bBTC', 1000)
      env.place('bETH', 'buy', '1')
      env.trade('bETH', 1)
      env.place('bETH', 'buy', '4')
      env.trade('bETH', 1.1)
      env.wait(SETTLE_MS)
      env.mark('bBTC', 1000)
      env.mark('bETH', 1.1)
      env.wait(1)
      if (crossFirst) env.mark('bBTC', 900)
      else env.mark('bETH', 0.9)
      expect(env.balance()).toBe(crossFirst ? 0.27 : 990.4766)
      env.wait(delay)
      if (crossFirst) env.mark('bETH', 0.9)
      else env.mark('bBTC', 900)
      expect(env.view().positions).toEqual([])
      // 逐仓保证金 0.27，平仓手续费 0.0027，强平费 0.018。
      expect(env.balance()).toBe(crossFirst ? 0.2493 : 0)
      expect(covers(env).map((flow) => flow.amount)).toEqual([crossFirst ? '918.3227' : '918.0734'])
    }
  })

  it.each([
    // 先平 BTC 时还锁着 250。ETH 强平扣 2.5 + 18，手平只扣 2.5。
    ['7-1', true, true, 250, 229.5, ['62.1']],
    ['7-1', true, false, 972, 967, []],
    ['7-3', false, true, 250, 247.5, ['62.1']],
    ['7-3', false, false, 990, 185.4, []],
  ] as const)('%s 强平=%s，先平全仓=%s', async (_, forced, crossFirst, first, final, cover) => {
    const env = await mixed()
    const close = (btc: boolean) => {
      const name = btc ? 'bBTC' : 'bETH'
      const price = btc ? 920 : 0.9
      if (forced) env.mark(name, price)
      else {
        env.place(name, 'sell', btc ? '10' : '5000')
        env.trade(name, price)
      }
    }
    close(crossFirst)
    expect(env.balance()).toBe(first)
    expect(env.view().isolatedMargin).toBe(crossFirst ? '250' : '0')
    env.wait(100)
    close(!crossFirst)
    if (forced && !crossFirst) {
      expect(env.held('bBTC')).toBe('10') // 972 − 800 > 9200 × 0.0045
      env.mark('bBTC', 1000)
      env.place('bBTC', 'sell', '10')
      env.trade('bBTC', 1000)
    }
    expect(env.view().positions).toEqual([])
    expect(env.balance()).toBe(final)
    expect(covers(env).map((flow) => flow.amount)).toEqual(cover)
  })

  it('7-2 两次强平之间重启，逐笔成交、补款和余额与连续运行一致', async () => {
    const run = async (restart: boolean) => {
      const env = await mixed()
      env.mark('bETH', 0.9)
      expect(env.balance()).toBe(972)
      if (restart) await env.restart(0)
      env.wait(SETTLE_MS)
      expect(env.balance()).toBe(972)
      env.mark('bBTC', 900)
      expect(env.balance()).toBe(0)
      expect(covers(env)).toMatchObject([{ amount: '32.5', batchId: env.trades().at(-1)!.batchId }])
      await env.flush()
      return [env.trades(), env.cashflows(), env.trips(), env.view()]
    }
    expect(await run(true)).toEqual(await run(false))
  })

  it('7-4 手动穿仓按 950.5 记账，保留手动成交来源', async () => {
    const env = await setup()
    env.isolate('bBTC')
    long(env, { bBTC: '19' })
    env.place('bBTC', 'sell', '19')
    env.trade('bBTC', 930)
    expect(env.trades().at(-1)).toMatchObject({ price: '950.5', pricing: { basis: 'last', raw: '930' } })
    expect(env.balance()).toBe(40.97025)
    expect(env.forced()).toEqual([])
    expect(env.trips()[0]!.flags).not.toContain('liquidated')
  })

  it('逐仓手动穿仓改价不能因价位取整赚钱，委托按拆出的成交加权', async () => {
    const env = await setup()
    env.isolate('bBTC')
    env.place('bBTC', 'buy', '1')
    env.trade('bBTC', 1)
    env.place('bBTC', 'buy', '4')
    env.trade('bBTC', 1.1)
    env.wait(SETTLE_MS)
    env.mark('bBTC', 1.1)
    const before = env.balance()
    env.place('bBTC', 'sell', '5')
    env.trade('bBTC', 0.9)
    expect(before - env.balance()).toBeCloseTo(0.0027, 8)
    expect(env.orders().at(-1)).toMatchObject({ filledQty: '5', avgPrice: '1.08' })
    expect(env.trips()[0]!.flags).not.toContain('liquidated')
  })

  it('逐仓空单跳空幅度不同，按同一份保证金和实际手续费算破产价', async () => {
    for (const mark of [1200, 1400, 120_000]) {
      const env = await setup()
      expect(env.isolate('bBTC').ok).toBe(true)
      expect(env.place('bBTC', 'sell', '1').ok).toBe(true)
      env.trade('bBTC', 1000)
      steady(env, 'bBTC')
      const before = env.balance()
      env.wait(1)
      env.mark('bBTC', mark)
      // 买平 1049.4 加吃单费 0.5247 没超 50，再差一跳就超了。
      expect(env.forced()).toMatchObject([{ avgPrice: '1049.4' }])
      expect(before - env.balance()).toBeCloseTo(50, 8)
    }
  })

  it.each([
    ['buy', 900, 1150, 954],
    ['sell', 1100, 850, 1046],
  ] as const)('逐仓异价加仓后分档强平，先配到盈利批次也不能增加余额（%s）', async (side, first, second, mark) => {
    const env = await setup({ cash: '20000', tiers: true })
    expect(env.isolate('bBTC').ok).toBe(true)
    expect(env.place('bBTC', side, '60').ok).toBe(true)
    env.trade('bBTC', first)
    steady(env, 'bBTC')
    expect(env.place('bBTC', side, '40').ok).toBe(true)
    env.trade('bBTC', second)
    expect(Math.abs(Number(env.held('bBTC')))).toBe(100)
    const before = env.balance()
    env.wait(1)
    env.mark('bBTC', mark)
    expect(env.forced()[0]?.liquidation?.partial).toBe(true)
    expect(before - env.balance()).toBeGreaterThanOrEqual(4600)
    expect(before - env.balance()).toBeLessThanOrEqual(5000)
  })

  it('逐仓均价在两跳之间，单一价位无法兼顾限损和不获利时按批次入账', async () => {
    const env = await setup()
    env.isolate('bBTC')
    env.place('bBTC', 'buy', '1')
    env.trade('bBTC', 1)
    env.place('bBTC', 'buy', '4')
    env.trade('bBTC', 1.1)
    expect(env.held('bBTC')).toBe('5')
    env.wait(SETTLE_MS)
    const before = env.balance()
    env.mark('bBTC', 0.9)
    expect(env.held('bBTC')).toBe('0')
    expect(before - env.balance()).toBeGreaterThanOrEqual(0)
    expect(before - env.balance()).toBeLessThanOrEqual(0.27)
    expect(env.forced()).toMatchObject([{ filledQty: '5', avgPrice: '1.08' }])
  })

  it('6-2 重连等待期平掉缺价仓，剩余全仓用现有标记价立即强平', async () => {
    const env = await setup()
    long(env, { oBTC: '10', bETH: '9' })
    reconnect(env, 'oBTC', 100)
    env.wait(100)
    env.mark('bETH', 980)
    env.place('oBTC', 'sell', '10')
    env.trade('oBTC', 910)
    expect(env.held('oBTC')).toBe('0')
    expect(env.held('bETH')).toBe('0')
    expect(env.forced()).toMatchObject([{ instrument: refs.bETH, avgPrice: '980' }])
    expect(covers(env)).toMatchObject([{ amount: '98.46' }]) // 85.95 − 180 − 4.41
    expect(env.balance()).toBe(0)
  })

  it.each([['19'], ['10', '9']])('6-3 本机慢 6 秒，强平排在最后一次买入之后（首笔 %s）', async (...sizes) => {
    const env = await setup({ skew: -6000 })
    for (const qty of sizes) {
      env.place('bBTC', 'buy', qty)
      env.wait(6000)
      env.trade('bBTC', 1000)
    }
    env.wait(3000)
    env.mark('bBTC', 940)
    expect(env.trades().map((trade) => trade.side)).toEqual([...sizes.map(() => 'buy'), 'sell'])
    expect(env.trips()).toMatchObject([{ direction: 'long', status: 'closed', maxQty: '19' }])
    expect(covers(env)).toMatchObject([{ amount: '158.43' }])
  })

  it('6-4 逐仓分批平仓按破产价和后续实际入账价加权', async () => {
    const env = await setup()
    env.isolate('bBTC')
    long(env, { bBTC: '19' })
    env.place('bBTC', 'sell', '19')
    env.trade('bBTC', 930, 0, 10)
    env.wait(1)
    env.trade('bBTC', 990)
    expect(env.trades().filter((t) => t.side === 'sell')).toMatchObject([
      { price: '950.5', qty: '10' },
      { price: '990', qty: '9' },
    ])
    expect(Number(env.orders().find((o) => o.side === 'sell')!.avgPrice)).toBeCloseTo((950.5 * 10 + 990 * 9) / 19, 8)
    expect(env.balance()).toBe(396.2925)
  })

  it('逐仓部分按破产价入账后撤余单，保留实际均价', async () => {
    const env = await setup()
    env.isolate('bBTC')
    long(env, { bBTC: '19' })
    const order = env.place('bBTC', 'sell', '19')
    if (!order.ok) throw new Error(JSON.stringify(order))
    env.trade('bBTC', 930, 0, 10)
    expect(env.cancel(order.id!).ok).toBe(true)
    expect(env.orders().find((o) => o.id === order.id)).toMatchObject({
      state: 'canceled',
      filledQty: '10',
      avgPrice: '950.5',
    })
  })

  it('6-5 强平成交在交易复盘保留 liquidated 标记', async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    env.wait(1)
    env.mark('bBTC', 940)
    expect(env.trades().at(-1)?.pricing?.basis).toBe('liquidation')
    expect(env.trips()[0]!.flags).toContain('liquidated')
    expect(covers(env)).toMatchObject([{ amount: '158.43', batchId: env.trades().at(-1)!.batchId }])
    expect(env.balance()).toBe(0)
  })

  it('手动减仓后用已有标记价立即强平余仓', async () => {
    const env = await setup()
    long(env, { bBTC: '19' })
    env.place('bBTC', 'sell', '10')
    env.trade('bBTC', 905)
    expect(env.held('bBTC')).toBe('0')
    expect(env.forced()).toMatchObject([{ qty: '9', avgPrice: '1000' }])
  })

  it('缺价仓只减未平，仍不判全仓', async () => {
    const env = await setup()
    long(env, { oBTC: '10', bETH: '9' })
    reconnect(env, 'oBTC', 100)
    env.wait(100)
    env.mark('bETH', 980)
    env.place('oBTC', 'sell', '9')
    env.trade('oBTC', 900)
    expect(env.held('oBTC')).toBe('1')
    expect(env.held('bETH')).toBe('9')
    expect(env.forced()).toEqual([])
  })

  it('转出保证金立即重判，强平撤掉开仓单且只成交一次', async () => {
    const env = await setup()
    long(env, { bBTC: '10' })
    expect(env.place('bBTC', 'buy', '1', '800').ok).toBe(true)
    env.wait(1)
    env.mark('bBTC', 960)
    expect(env.withdraw('-560').ok).toBe(true)
    expect(env.forced()).toMatchObject([{ instrument: refs.bBTC, avgPrice: '960' }])
    expect(env.orders().find((order) => order.price === '800')?.state).toBe('canceled')
    expect(env.held('bBTC')).toBe('0')
  })

  it('撤单后立即用已收到的有效判断价重判', async () => {
    const env = await setup()
    long(env, { oBTC: '10' })
    const order = env.place('oBTC', 'buy', '1', '800')
    if (!order.ok) throw new Error(JSON.stringify(order))
    env.judgedTrade('oBTC', 900)
    expect(env.cancel(order.id!).ok).toBe(true)
    expect(env.forced()).toMatchObject([{ instrument: refs.oBTC, avgPrice: '900' }])
    expect(env.held('oBTC')).toBe('0')
  })
})

describe.each([false, true])('逐张成交（中间重启 %s）', (restart) => {
  const add = async (takeProfit?: string) => {
    const env = await setup()
    env.isolate('oBTC')
    long(env, { oBTC: '10' })
    expect(env.place('oBTC', 'buy', '9.8', undefined, takeProfit ? { takeProfit } : {}).ok).toBe(true)
    return env
  }

  it('拒绝加仓后，只减仓和持仓止盈合计最多卖掉原仓', async () => {
    const env = await add()
    expect(env.place('oBTC', 'sell', '10', undefined, { reduceOnly: true }).ok).toBe(true)
    expect(env.take('oBTC', '1010').ok).toBe(true)
    if (restart) await env.restart(0)
    env.wait(1)
    env.trade('oBTC', 1020)
    expect(env.trades().map((t) => [t.side, t.qty])).toEqual([
      ['buy', '10'],
      ['sell', '10'],
    ])
    expect([env.held('oBTC'), env.balance()]).toEqual(['0', 1189.9])
  })

  it('零成交入场单的随单止盈不能卖掉旧仓', async () => {
    const env = await add('1030')
    env.trade('oBTC', 1020)
    if (restart) await env.restart(0)
    env.wait(1)
    env.trade('oBTC', 1040)
    expect([env.held('oBTC'), env.balance()]).toEqual(['10', 995])
    expect(env.orders().slice(1)).toMatchObject([
      { state: 'canceled', filledQty: '0' },
      { state: 'canceled', filledQty: '0' },
    ])
  })

  it.each(['buy', 'sell'] as const)('首价反手补检收整张单的手续费（先 %s）', async (side) => {
    const env = await setup()
    expect(env.place('oBTC', side, '10').ok).toBe(true)
    expect(env.place('oBTC', side === 'buy' ? 'sell' : 'buy', '29.7').ok).toBe(true)
    if (restart) await env.restart(0)
    env.wait(1)
    env.trade('oBTC', 1000)
    expect([env.held('oBTC'), env.balance(), env.view().available]).toEqual([side === 'buy' ? '10' : '-10', 995, '495'])
    expect(env.orders().at(-1)).toMatchObject({ state: 'canceled', filledQty: '0' })
  })

  it.each(['39.5', '39.2'])('首价缩量反手卖 %s：释放的保证金也能抵手续费', async (qty) => {
    const env = await setup()
    expect(env.place('oBTC', 'buy', '19.8').ok).toBe(true)
    expect(env.place('oBTC', 'sell', qty).ok).toBe(true)
    if (restart) await env.restart(0)
    env.wait(1)
    env.trade('oBTC', 1000)
    expect([env.held('oBTC'), env.view().available]).toEqual(qty === '39.5' ? ['19.8', '0.1'] : ['-19.4', '0.5'])
  })

  it('有价反手预检和首价补检都按整张收费', async () => {
    const env = await setup()
    expect(env.place('oBTC', 'buy', '10').ok).toBe(true)
    env.trade('oBTC', 1000)
    if (restart) {
      await env.restart(0)
      env.wait(1)
      env.trade('oBTC', 1000)
    }
    expect(env.place('oBTC', 'sell', '29.7')).toMatchObject({ ok: false, code: 'margin' })
    expect(env.place('oBTC', 'sell', '29.6').ok).toBe(true)
    env.trade('oBTC', 1000)
    expect([env.held('oBTC'), env.view().available]).toEqual(['-19.6', '0.2'])
  })

  it('先挂 1000 再挂 1020，995 同时成交时先回报 1020', async () => {
    const env = await setup()
    expect(env.place('oBTC', 'buy', '1', '1000').ok).toBe(true)
    env.trade('oBTC', 1010)
    expect(env.place('oBTC', 'buy', '1', '1020').ok).toBe(true)
    if (restart) await env.restart(0)
    env.wait(1)
    env.trade('oBTC', 995)
    await env.flush()
    expect(
      env
        .orders()
        .sort((a, b) => a.rev - b.rev)
        .map((order) => [order.price, order.state]),
    ).toEqual([
      ['1020', 'filled'],
      ['1000', 'filled'],
    ])
  })

  it('首价补检扣除第一张已付的手续费', async () => {
    const env = await setup()
    expect(env.place('oBTC', 'buy', '15').ok).toBe(true)
    expect(env.place('oBTC', 'buy', '4.9').ok).toBe(true)
    if (restart) await env.restart(0)
    env.wait(1)
    env.trade('oBTC', 1000)
    expect([env.held('oBTC'), env.balance(), env.view().available]).toEqual(['15', 992.5, '242.5'])
    expect(env.orders().at(-1)).toMatchObject({ state: 'canceled', filledQty: '0' })
  })

  it('首价前未预检的卖单撤销，后面的买单仍能成交', async () => {
    const env = await setup()
    expect(env.place('oBTC', 'sell', '30').ok).toBe(true)
    expect(env.place('oBTC', 'buy', '1').ok).toBe(true)
    if (restart) await env.restart(0)
    env.wait(1)
    env.trade('oBTC', 1000)
    expect([env.held('oBTC'), env.balance()]).toEqual(['1', 999.5])
    expect(env.orders()[0]).toMatchObject({ state: 'canceled', filledQty: '0' })
  })
})

describe('挂单成交使用下单时冻结的保证金', () => {
  it('8-1 重启后先收到逐仓成交，全仓还没有新价也照常入账', async () => {
    for (const restart of [false, true]) {
      const env = await setup()
      env.isolate('bETH')
      long(env, { bBTC: '10' })
      expect(env.place('bETH', 'buy', '5', '1000').ok).toBe(true)
      expect(env.view()).toMatchObject({ reserved: '250', available: '245' })
      if (restart) await env.restart(0)
      env.wait(6000)
      env.trade('bETH', 990)
      env.mark('bBTC', 1000)
      expect([env.held('bETH'), env.balance(), env.view().isolatedMargin, env.view().reserved]).toEqual([
        '5',
        994,
        '250',
        '0',
      ])
      expect(env.forced()).toEqual([])
    }
  })

  it('8-2 一笔成交穿过两张逐仓买单，先成交的保证金不再冻结', async () => {
    const env = await setup()
    env.isolate('bBTC')
    expect(env.place('bBTC', 'buy', '9', '1000').ok).toBe(true)
    expect(env.place('bBTC', 'buy', '9', '990').ok).toBe(true)
    expect(env.view().reserved).toBe('895.5')
    steady(env, 'bBTC')
    env.trade('bBTC', 985)
    expect([env.held('bBTC'), env.balance(), env.view().isolatedMargin, env.view().reserved]).toEqual([
      '18',
      996.418,
      '895.5',
      '0',
    ])
    expect(env.orders().map((order) => order.state)).toEqual(['filled', 'filled'])
    expect(env.forced()).toEqual([])
  })
})

describe('随机', () => {
  it.each(['cross', 'isolated'] as const)('%s 有价和无价反手，逐笔扣实际手续费后新仓押得起', async (mode) => {
    let seed = 3260
    const draw = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    for (const quoted of [false, true]) {
      let reversals = 0
      for (let i = 0; i < 48; i++) {
        const env = await setup()
        if (mode === 'isolated') expect(env.isolate('oBTC').ok).toBe(true)
        const side = draw(2) ? 'buy' : 'sell'
        const first = (1 + draw(19800)) / 1000
        const next = i % 2 ? (19400 + draw(500)) / 1000 : (1 + draw(20000)) / 1000
        expect(env.place('oBTC', side, String(first)).ok).toBe(true)
        if (quoted) env.trade('oBTC', 1000)
        const placed = env.place('oBTC', side === 'buy' ? 'sell' : 'buy', (first + next).toFixed(3))
        if (!placed.ok) expect(placed.code).toBe('margin')
        if (draw(2)) await env.restart(0)
        env.wait(1)
        env.trade('oBTC', 1000)
        // 价格始终是 1000，没有浮盈亏。逐笔用台账实扣费用和净仓核对，不让下一笔掩盖透支。
        let cash = 1000
        let net = 0
        for (const trade of env.trades()) {
          const before = net
          net += Number(trade.qty) * (trade.side === 'buy' ? 1 : -1)
          cash -= trade.fees.reduce((sum, item) => sum + Number(item.amount), 0)
          if (net * before < 0) reversals++
          if (net * before < 0 || Math.abs(net) > Math.abs(before))
            expect(cash - Math.abs(net) * 50, JSON.stringify({ quoted, first, next, side })).toBeGreaterThanOrEqual(
              -1e-9,
            )
        }
        expect(env.forced()).toEqual([])
      }
      expect(reversals).toBeGreaterThan(0)
    }
  })

  it.each([43, 99, 7, 1234, 123])(
    '无价下单、随单止盈止损、只减仓与任意步骤重启（种子 %i）',
    async (seed) => {
      const draw = (max: number) => (seed = (seed * 48271) % 2147483647) % max
      for (let round = 0; round < 24; round++) {
        const a = await setup()
        const b = await setup()
        const step = async (act: (env: Env) => void) => {
          if (draw(2)) await b.restart(0)
          const previous = a.trades().length
          let net = Number(a.held('oBTC'))
          for (const env of [a, b]) {
            env.wait(1)
            act(env)
            await env.flush()
          }
          expect(b.orders()).toEqual(a.orders())
          expect(b.trades()).toEqual(a.trades())
          expect(b.cashflows()).toEqual(a.cashflows())
          expect(b.balance()).toBe(a.balance())
          expect(a.balance()).toBeGreaterThanOrEqual(0)
          if (a.trades().length > previous && Math.abs(Number(a.held('oBTC'))) > Math.abs(net)) {
            expect(b.view().available).toBe(a.view().available)
            expect(a.view().available).not.toBeNull()
            expect(Number(a.view().available)).toBeGreaterThanOrEqual(0)
          }
          for (const trade of a.trades().slice(previous)) {
            const delta = Number(trade.qty) * (trade.side === 'buy' ? 1 : -1)
            if (a.orders().find((order) => order.id === trade.orderId)!.reduceOnly) {
              expect(net * delta).toBeLessThan(0)
              expect(Math.abs(delta)).toBeLessThanOrEqual(Math.abs(net))
            }
            net += delta
          }
          expect(Number(b.held('oBTC'))).toBe(net)
        }
        if (draw(2)) await step((env) => env.isolate('oBTC'))
        const side = draw(2) ? 'buy' : 'sell'
        const opposite = side === 'buy' ? 'sell' : 'buy'
        const sign = side === 'buy' ? 1 : -1
        const legs = { takeProfit: String(1000 + sign * 10), stopLoss: String(1000 - sign * 10) }
        const count = 2 + draw(3)
        for (let i = 0; i < count; i++) {
          const qty = String(1 + draw(14))
          const extra = draw(2) ? legs : undefined
          await step((env) => expect(env.place('oBTC', side, qty, undefined, extra).ok).toBe(true))
        }
        const amount = 3 + draw(20)
        await step((env) => env.trade('oBTC', 1000, 0, amount))
        await step((env) => env.trade('oBTC', 1000))
        const size = Math.abs(Number(a.held('oBTC')))
        const qty = String(1 + draw(size))
        await step((env) =>
          expect(env.place('oBTC', opposite, qty, undefined, { reduceOnly: true })).toMatchObject({ ok: true }),
        )
        const price = draw(2) ? 1020 : 980
        const first = 1 + draw(size)
        await step((env) => env.trade('oBTC', price, 0, first))
        await step((env) => env.trade('oBTC', 2000 - price))
      }
    },
    120_000,
  )

  it('全仓逐仓混挂，任一步重启后同一笔行情仍按排队顺序分量，冻结逐笔转为持仓保证金', async () => {
    let seed = 83260
    const draw = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    for (let round = 0; round < 64; round++) {
      const a = await setup()
      const b = await setup()
      const side = draw(2) ? 'buy' : 'sell'
      const direction = side === 'buy' ? 1 : -1
      const orders = Array.from({ length: 2 + draw(3) }, (_, i) => ({
        name: 'bETH' as const,
        qty: 2 + draw(2),
        price: 1000 - direction * i * (1 + draw(3)),
      }))
      const btc = { name: 'bBTC' as const, qty: 2 + draw(4), price: 1000 }
      // xart/main 的挂单按提交顺序分量、按限价成交，手续费为成交额的万分之二。
      const fills: Pick<Trade, 'instrument' | 'price' | 'qty' | 'time'>[] = []
      let frozen = 0
      let cross = 0
      let locked = 0
      let priced = true
      let pnl = 0
      const check = () => {
        expect(b.trades()).toEqual(a.trades())
        expect(b.orders()).toEqual(a.orders())
        expect(b.cashflows()).toEqual(a.cashflows())
        expect(a.forced()).toEqual([])
        expect(a.trades()).toMatchObject(
          fills.map((fill) => ({
            ...fill,
            side,
            liquidity: 'maker',
            pricing: { basis: 'limit', raw: fill.price, slippageBps: '0' },
            fees: [
              { kind: 'commission', currency: 'USDT', amount: String((Number(fill.price) * Number(fill.qty)) / 5000) },
            ],
          })),
        )
        for (const env of [a, b]) {
          const view = env.view()
          expect(view.reserved).toBe(String(frozen / 20))
          expect(view.crossMargin).toBe(String(cross / 20))
          expect(view.isolatedMargin).toBe(String(locked / 20))
          expect(env.balance()).toBeCloseTo(1000 - (cross + locked) * 0.0002, 8)
          // 全仓第一笔穿过限价一元，下一笔回到开仓价。重启后缺价的可用暂缺。
          if (env === b && cross && !priced) expect(view.available).toBeNull()
          else {
            expect(view.available).not.toBeNull()
            expect((frozen + cross + locked) / 20 + Number(view.available)).toBeCloseTo(env.balance() + pnl, 8)
          }
        }
      }
      const step = async (act: (env: Env) => void) => {
        if (draw(2)) {
          await b.restart(0)
          priced = false
          check()
        }
        const delay = 1 + draw(7000)
        for (const env of [a, b]) {
          env.wait(delay)
          act(env)
          await env.flush()
        }
      }
      for (const env of [a, b]) env.isolate('bETH')
      for (const order of [btc, ...orders]) {
        await step((env) => expect(env.place(order.name, side, String(order.qty), String(order.price)).ok).toBe(true))
        frozen += order.price * order.qty
        check()
      }
      await step((env) => env.trade('bBTC', 1000 - direction))
      pnl = -btc.qty
      priced = true
      cross = btc.price * btc.qty
      frozen -= cross
      fills.push({ instrument: refs.bBTC, price: '1000', qty: String(btc.qty), time: a.now() })
      check()
      await step((env) => env.trade('bBTC', 1000))
      priced = true
      pnl = 0
      check()
      // 一笔穿过所有限价，最后一单留一份，下一笔再成交。
      const amount = orders.reduce((sum, order) => sum + order.qty, 0) - 1
      const price = 1000 - direction * (12 + draw(8))
      for (const size of [amount, 1]) {
        await step((env) => env.trade('bETH', price, 0, size))
        let left = size
        for (const order of orders) {
          const qty = Math.min(left, order.qty)
          if (!qty) continue
          fills.push({ instrument: refs.bETH, price: String(order.price), qty: String(qty), time: a.now() })
          locked += order.price * qty
          frozen -= order.price * qty
          left -= qty
          order.qty -= qty
        }
        check()
      }
      await step((env) => env.trade('bBTC', 1000))
      priced = true
      check()
    }
  }, 120_000)

  it('每一步随机重启，从成交重算逐仓锁额、当批补款和余额', async () => {
    let seed = 73260
    const draw = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    for (let round = 0; round < 40; round++) {
      const a = await mixed()
      const b = await mixed()
      let balance = 992.5
      let btc = 10
      let eth = 5000
      for (let step = 0; step < 20 && (btc || eth); step++) {
        const name = btc && (!eth || draw(2)) ? 'bBTC' : 'bETH'
        const cross = name === 'bBTC'
        const price = cross ? 870 + draw(151) : (7 + draw(5)) / 10
        const manual = step >= 18 || draw(2) === 0
        const size = cross ? btc : eth
        const qty = String(step >= 18 || draw(2) ? size : Math.min(size, cross ? 3 : 1500))
        const previous = a.trades().length
        if (draw(2)) await b.restart(0)
        for (const env of [a, b]) {
          env.wait(SETTLE_MS)
          if (btc) env.mark('bBTC', 1000)
          if (eth) env.mark('bETH', 1)
          env.wait(1)
          if (manual) {
            expect(env.place(name, 'sell', qty).ok).toBe(true)
            env.trade(name, price)
          } else env.mark(name, price)
          await env.flush()
        }
        expect(b.trades()).toEqual(a.trades())
        expect(b.cashflows()).toEqual(a.cashflows())
        expect(b.trips()).toEqual(a.trips())
        for (const fill of a.trades().slice(previous)) {
          const count = Number(fill.qty)
          const whole = fill.instrument === refs.bBTC
          if (whole) btc -= count
          else eth -= count
          const fees = fill.fees.reduce((sum, fee) => sum + Number(fee.amount), 0)
          balance += (Number(fill.price) - (whole ? 1000 : 1)) * count - fees
          const short = whole && !btc ? Math.max(0, eth / 20 - balance) : 0
          const paid = covers(a).filter((flow) => flow.batchId === fill.batchId)
          expect(paid).toHaveLength(short > 1e-8 ? 1 : 0)
          expect(Number(paid[0]?.amount ?? 0)).toBeCloseTo(short, 8)
          balance += short
        }
        for (const env of [a, b]) {
          expect(env.balance()).toBeCloseTo(balance, 8)
          expect(Number(env.view().isolatedMargin)).toBe(eth / 20)
          expect(env.balance()).toBeGreaterThanOrEqual(eth / 20 - 1e-8)
        }
      }
      expect([btc, eth]).toEqual([0, 0])
    }
  }, 120_000)

  it('多交易所混合保证金与正负 10 秒偏差，逐笔核对余额、强平损失、方向和委托均价', async () => {
    let seed = 3260
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const names = Object.keys(refs) as Name[]
    const counts = { manual: 0, isolated: 0, cross: 0, split: 0, covered: 0, uncovered: 0 }
    for (let round = 0; round < 80; round += 1) {
      const skew = round < 2 ? (round ? 10_000 : -10_000) : random(20_001) - 10_000
      const env = await setup({ skew })
      const isolated = new Set([names[random(2)]!, names[2 + random(2)]!])
      const directions = new Map<string, number>()
      const delay = Math.max(0, skew)
      for (const name of names) {
        if (isolated.has(name)) env.isolate(name)
        const direction = random(2) ? 1 : -1
        directions.set(refs[name], direction)
        expect(env.place(name, direction > 0 ? 'buy' : 'sell', '4.9').ok).toBe(true)
        env.wait(delay)
        env.trade(name, 1000)
        expect(Number(env.held(name))).toBe(4.9 * direction)
      }
      steady(env, ...names)
      const seen = new Set<string>()
      const isolatedRefs = new Set([...isolated].map((name) => refs[name]))
      let balance = 1000
      const check = () => {
        let crossNet = 0
        const forced = new Set(env.forced().map((order) => order.id))
        for (const trade of env.trades()) {
          if (seen.has(trade.id)) continue
          seen.add(trade.id)
          const direction = directions.get(trade.instrument)!
          const qty = Number(trade.qty)
          const opening = trade.side === (direction > 0 ? 'buy' : 'sell')
          const fees = trade.fees.reduce((sum, fee) => sum + Number(fee.amount), 0)
          const net = (opening ? 0 : (Number(trade.price) - 1000) * qty * direction) - fees
          balance += net
          if (opening) continue
          const single = isolatedRefs.has(trade.instrument)
          if (single) {
            expect(net).toBeGreaterThanOrEqual(-qty * 50 - 1e-8)
            if (trade.pricing?.basis === 'liquidation') expect(net).toBeLessThanOrEqual(0)
          }
          if (trade.orderId && forced.has(trade.orderId)) {
            expect(trade.pricing?.basis).toBe('liquidation')
            counts[single ? 'isolated' : 'cross'] += 1
            if (!single) crossNet += net
          } else counts.manual += 1
        }
        // 全仓一次可能同时结清亏损仓和盈利仓，合计不能让余额增加。
        expect(crossNet, `round ${round} skew ${skew}`).toBeLessThanOrEqual(0)
        const cover = env
          .cashflows()
          .filter((flow) => flow.kind === 'platform_cover')
          .reduce((sum, flow) => sum + Number(flow.amount), 0)
        counts[cover > 0 ? 'covered' : 'uncovered'] += 1
        expect(env.balance() - cover, `round ${round} skew ${skew}`).toBeCloseTo(balance, 7)
      }
      check()
      const act = (run: () => void) => {
        run()
        check()
      }
      // 两种仓位都双向跳价。穿仓由平台另记一笔，不能当成成交赚的钱。
      for (let step = 0; step < 16; step += 1) {
        const name = names[random(4)]!
        const size = Math.abs(Number(env.held(name)))
        if (!size) continue
        const direction = directions.get(refs[name])!
        const price = 1000 - direction * (isolated.has(name) ? random(161) - 50 : random(101) - 25)
        env.wait(1 + random(900))
        if (random(4) === 0) {
          const qty = random(2) ? size : Math.min(size, 2)
          expect(env.place(name, direction > 0 ? 'sell' : 'buy', String(qty)).ok).toBe(true)
          env.wait(delay)
          act(() => env.trade(name, price, 0, 1))
          env.wait(1)
          act(() => env.trade(name, 1000 - direction * random(50)))
        } else act(() => send(env, name, price))
      }
      const trades = env.trades()
      const orders = env.orders()
      for (const name of names) {
        const direction = directions.get(refs[name])!
        let left = 0
        for (const trade of trades.filter((t) => t.instrument === refs[name])) {
          const qty = Number(trade.qty)
          const opening = trade.side === (direction > 0 ? 'buy' : 'sell')
          left += opening ? qty : -qty
          expect(left, `round ${round} ${name}`).toBeGreaterThanOrEqual(-1e-9)
        }
        expect(Number(env.held(name))).toBeCloseTo(direction * left, 8)
      }
      expect(env.trips().some((trip) => trip.flags.includes('reversedOut'))).toBe(false)
      for (const order of orders) {
        const fills = trades.filter((trade) => trade.orderId === order.id)
        const qty = fills.reduce((sum, t) => sum + Number(t.qty), 0)
        expect(Number(order.filledQty)).toBeCloseTo(qty, 8)
        if (!qty) continue
        if (fills.length > 1) counts.split += 1
        const cost = fills.reduce((sum, t) => sum + Number(t.qty) * Number(t.price), 0)
        expect(Number(order.avgPrice)).toBeCloseTo(cost / qty, 8)
      }
    }
    for (const count of Object.values(counts)) expect(count).toBeGreaterThan(0)
  }, 120_000)

  it('两家四个品种、全仓逐仓混着、随机断线重连、补发旧价、乱序：只按该认的价平，该平的当条就平，显示和撮合不受影响', async () => {
    let seed = 41
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    const names = Object.keys(refs) as Name[]
    const nameOf = (ref: string) => names.find((name) => refs[name] === ref)!
    const count = { cross: 0, isolated: 0, blocked: 0, backfilled: 0, late: 0, compared: 0, filled: 0 }
    for (let round = 0; round < 150; round += 1) {
      const env = await setup({ cash: '4000' })
      // 同一串行情，不强平的一份：显示价、挂单成交应该一样
      const plain = await setup({ cash: '4000', judged: false })
      const both = (act: (one: Env) => void) => [env, plain].forEach(act)
      const isolated = new Set(names.filter(() => random(2)))
      both((one) => isolated.forEach((name) => one.isolate(name)))
      // 另算一遍哪个价该认：每家什么时候清空的、每个品种收到过的最新时间、认下的价
      const cleared: Record<string, number> = {}
      const newest: Partial<Record<Name, number>> = {}
      const known: Partial<Record<Name, { price: number; heard: number }>> = {}
      const down = new Set<Name>()
      const price = {} as Record<Name, number>
      const usable = (name: Name) =>
        !down.has(name) && known[name] !== undefined && env.now() - known[name].heard <= MAX_AGE_MS
      const quote = (name: Name, next: number, ago: number) => {
        const at = env.now() - ago
        both((one) => send(one, name, next, ago))
        if (at < (newest[name] ?? 0)) return
        newest[name] = at
        if (env.now() - cleared[name[0]!]! >= SETTLE_MS) known[name] = { price: next, heard: env.now() }
      }
      for (const name of names) {
        const [side, qty] = [random(2) ? ('buy' as const) : ('sell' as const), String(8 + random(11))]
        both((one) => {
          one.place(name, side, qty)
          one.trade(name, 1000)
        })
        price[name] = 1000
        cleared[name[0]!] = env.now()
        if (name.startsWith('o')) newest[name] = env.now()
      }
      let compare = true
      for (let step = 0; step < 60; step += 1) {
        const pause = random(5) === 0 ? SETTLE_MS : 1 + random(700)
        both((one) => one.wait(pause))
        const name = names[random(4)]!
        const before = env.view().positions.map((row) => nameOf(row.ref))
        const times = env.forced().length
        const action = random(14)
        if (action === 0) {
          const [side, qty] = [random(2) ? ('buy' as const) : ('sell' as const), String(1 + random(4))]
          const limit = String(900 + random(200))
          both((one) => one.place(name, side, qty, limit))
        } else if (action === 1 && !down.has(name)) {
          down.add(name)
          both((one) => one.link(name, false))
        } else if (down.has(name)) {
          if (action > 6) continue
          down.delete(name)
          both((one) => one.link(name, true))
          for (const peer of names) if (peer[0] === name[0]) delete known[peer]
          cleared[name[0]!] = env.now()
          // 补发断线那一段的旧价，跳得很远
          for (const ago of [3000, 2000, 1000]) quote(name, 500 + random(1000), ago)
          count.backfilled += 1
        } else {
          price[name] = Math.max(600, price[name] + random(161) - 80)
          quote(name, price[name], 0)
          if (random(4) === 0) {
            // 乱序：晚到的旧价
            quote(name, 500 + random(1000), 20_000)
            count.late += 1
          }
        }
        // 平掉的每一池：里面每一份都有该认的价
        for (const order of env.forced().slice(times)) {
          const hit = nameOf(order.instrument)
          const pool = isolated.has(hit) ? [hit] : before.filter((item) => !isolated.has(item))
          expect(pool.filter((item) => !usable(item))).toEqual([])
          count[isolated.has(hit) ? 'isolated' : 'cross'] += 1
        }
        // 该平的当条就平：按该认的价另算一遍，没有哪一池到了线还留着
        const view = env.view()
        const rows = view.positions.map((row) => {
          const item = nameOf(row.ref)
          const [size, margin] = [Number(row.qty), Number(row.initialMargin)]
          const now = known[item]?.price ?? 0
          const entry = (margin * row.leverage) / Math.abs(size)
          return { item, margin, pnl: size * (now - entry), need: Math.abs(size) * now * (0.004 + 0.0005) }
        })
        const alone = rows.filter((row) => isolated.has(row.item))
        const cross = rows.filter((row) => !isolated.has(row.item))
        const free = env.balance() - alone.reduce((sum, row) => sum + row.margin, 0)
        const pools = alone.map((row) => ({ funds: row.margin, rows: [row] }))
        for (const pool of [...pools, { funds: free, rows: cross }]) {
          if (pool.rows.length === 0) continue
          const left = pool.rows.reduce((sum, row) => sum + row.pnl - row.need, pool.funds)
          if (pool.rows.every((row) => usable(row.item))) expect(left).toBeGreaterThan(-1e-6)
          else count.blocked += 1
        }
        if (env.forced().length > 0) compare = false
        if (!compare) continue
        const shown = (one: Env) => one.view().positions.map((row) => [row.ref, row.mark, row.liquidationPrice])
        const fills = (one: Env) => one.trades().map((row) => [row.instrument, row.side, row.qty, row.price])
        expect(shown(env)).toEqual(shown(plain))
        expect(fills(env)).toEqual(fills(plain))
        count.compared += 1
        if (fills(env).length > 4) count.filled += 1
      }
    }
    expect(Object.entries(count).filter(([, value]) => value <= 20)).toEqual([])
  }, 120_000)
})

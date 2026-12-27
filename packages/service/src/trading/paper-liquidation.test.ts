// SPDX-License-Identifier: AGPL-3.0-only
import { createGateway } from '@katanaview/execution'
import { createJudgePrices, MAX_AGE_MS, SETTLE_MS } from '@katanaview/execution/judge-price'
import { createLedger, createMemoryPort, type Account, type Order, type Trade } from '@katanaview/ledger'
import { describe, expect, it } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import { createPaper } from './paper.ts'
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
  cash?: string
  /** 本机时钟比交易所快多少毫秒。 */
  skew?: number
  settleMs?: number
  tiers?: boolean
  /** false：数据源没说按哪种价判，模拟盘不强平。 */
  judged?: boolean
}

async function setup({ cash = '1000', skew = 0, settleMs = SETTLE_MS, tiers = false, judged = true }: Options = {}) {
  let now = START
  let ids = 0
  const port = createMemoryPort()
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
      storage: { getItem: () => null, setItem: () => {} },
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
      newId: () => `g${++ids}`,
      wallNow: local,
      riskPollMs: 0,
      ...(tiers
        ? { marginRulesFor: () => ({ maxLeverage: 125, defaultLeverage: 20, defaultMode: 'cross', brackets: TIERS }) }
        : {}),
    })
    return { trades, quotes, ledger, gateway }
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
    now: () => now,
    wait: (ms: number) => void (now += ms),
    /** 一笔成交；ago 是几毫秒以前的（交易所的时间）。 */
    trade: (name: Name, price: number, ago = 0) =>
      live.trades.get(refs[name])?.push([{ id: `t${++ids}`, time: now - ago, price, amount: 1e9, side: 'buy' }]),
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
      await new Promise((resolve) => setTimeout(resolve, 20))
      now += ms
      live = await boot()
      expect((live.ledger.queryAll({ kind: 'accounts' }) as Account[]).map((item) => item.id)).toContain(account)
    },
    isolate: (name: Name) => live.gateway.setMarginMode(account, refs[name], 'isolated', 'ui'),
    /** 下完单过 1 毫秒：跟下单同一刻的成交轮不到这张单。 */
    place: (name: Name, side: 'buy' | 'sell', qty: string, price?: string) => {
      const type = price ? 'limit' : 'market'
      const order = { account, instrument: refs[name], side, type, qty, ...(price ? { price } : {}) } as const
      const result = live.gateway.place(order, 'ui')
      now += 1
      return result
    },
    stop: (name: Name, stopLoss: string, triggerPxType: 'last' | 'mark' = 'last') =>
      live.gateway.setProtection(account, refs[name], { stopLoss, stopLossTrigger: triggerPxType }, 'ui'),
    held: (name: Name) =>
      live.ledger
        .derive()
        .positions(account)
        .find((row) => row.instrument === refs[name])?.qty ?? '0',
    view,
    row: (name: Name) => view().positions.find((row) => row.ref === refs[name]),
    orders,
    forced: () => orders().filter((order) => order.liquidation),
    trades: () => live.ledger.queryAll({ kind: 'trades' }) as Trade[],
    balance: () => Number(live.ledger.derive().summary(account)!.balance),
  }
}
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
    name: '5-3 按标记价触发的止损 985，两路重连后只来了缓存的标记价：成交 980 照常止损',
    hold: { bBTC: '19' },
    run: (env) => {
      expect(env.stop('bBTC', '985', 'mark')).toMatchObject({ ok: true })
      expect(env.orders().find((order) => order.type === 'stop')).toMatchObject({ triggerPxType: 'mark' })
      reconnect(env, 'bBTC', 60_000)
      env.wait(450)
      env.cached('bBTC')
      env.wait(151)
      env.trade('bBTC', 980)
      expect(env.held('bBTC')).toBe('0')
      env.trade('bBTC', 940)
    },
    held: { bBTC: '0' },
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

describe('随机', () => {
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
        if (at <= (newest[name] ?? 0)) return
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

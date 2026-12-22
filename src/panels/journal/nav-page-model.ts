// SPDX-License-Identifier: AGPL-3.0-only
import {
  NAV_YEAR_DAYS,
  corpAdjustOfTrade,
  type Account,
  type Batch,
  type Cashflow,
  type NavFill,
  type NavIncome,
  type Trade,
} from '@katanaview/ledger'
import { benchmarkSymbol, isAshare, type BenchmarkChoice } from '../ledger-tables/nav-view'

// 交易日志的「净值」页（#2728）：一个带初始资金的账户（模拟盘、回放交易）的每日定版净值对基准与 FIFO 回合。
// 这里是不碰 React 的那部分：哪些账户能看、默认看哪个、账户的起点 / 初始资金 / 一年几天、台账成交换成带记账时刻的净值成交。

/** 能算净值的账户：有初始资金的模拟盘与回放交易账户（没归档的）。别的账户没有本金，净值只能是累计盈亏，统计页已经有了。 */
export function navAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter(
    (account) =>
      account.archivedAt === null &&
      ((account.source === 'paper' && !!account.paper) ||
        (account.source === 'replay' && !!account.replay && account.replay.cash !== null)),
  )
}

/** 看哪个账户：面板设置 navAccount 选的；没选或选的不在了，用过滤条里选的账户；再没有，第一个模拟盘账户，再没有第一个。 */
export function pickNavAccount(candidates: readonly Account[], chosen: unknown, filtered: string): Account | null {
  const byId = (id: unknown) => candidates.find((account) => account.id === id)
  return (
    byId(chosen) ?? byId(filtered) ?? candidates.find((account) => account.source === 'paper') ?? candidates[0] ?? null
  )
}

export type NavAccountMeta = {
  cash: string
  /** 净值的起点：模拟盘最后一次重置（重置清掉成交、资金回初始），没重置过是开户；回放是回放起点。 */
  start: number
  /** 算到哪一刻：模拟盘是现在；回放是它记到的最后一刻（交易日志不跟回放的时钟走）。 */
  asOf: number
  market: 'ashare' | 'crypto'
  yearDays: number
  /** 成交带不带记账时刻：模拟盘带（收盘后补记的成交记冲正）；回放的成交时刻是回放时间，跟墙上的记账时刻不可比，不带。 */
  recorded: boolean
}

export function navAccountMeta(account: Account, now: number): NavAccountMeta | null {
  if (account.paper) {
    const market = account.paper.market
    return {
      cash: account.paper.initialCash,
      start: account.paper.lastResetAt ?? account.createdAt,
      asOf: now,
      market,
      yearDays: NAV_YEAR_DAYS[market],
      recorded: true,
    }
  }
  const replay = account.replay
  if (!replay || replay.cash === null) return null
  const market = isAshare(replay.instrument) ? 'ashare' : 'crypto'
  return {
    cash: replay.cash,
    start: replay.start,
    asOf: replay.lastTime,
    market,
    yearDays: NAV_YEAR_DAYS[market],
    recorded: false,
  }
}

/** 台账成交 → 净值成交；recorded 时带批次的时刻当记账时刻（批次找不到就当成当场记的）。送转成交带上 corp（配对时摊进批次，#2984）。 */
export function navFills(
  trades: readonly Trade[],
  batches: ReadonlyMap<string, Pick<Batch, 'time'>>,
  recorded: boolean,
) {
  return trades.map((trade): NavFill => {
    const corp = corpAdjustOfTrade(trade)
    const fill: NavFill = {
      id: trade.id,
      kind: trade.kind,
      side: trade.side,
      qty: trade.qty,
      price: trade.price,
      time: trade.time,
      seq: trade.seq,
      fees: trade.fees,
      ...(corp ? { corp } : {}),
    }
    const at = batches.get(trade.batchId)?.time
    return recorded && at !== undefined ? { ...fill, recordedAt: at } : fill
  })
}

/**
 * 公司行为带来的现金 → 净值（#2984）：红利应收从除权日零点起计（金额在 corp.cash），红利税补扣从补扣那一刻起减；到账只是应收变现金，不另计。
 * recorded 同 navFills：收盘后才补记的公司行为记冲正。
 */
export function navIncome(
  cashflows: readonly Cashflow[],
  batches: ReadonlyMap<string, Pick<Batch, 'time'>>,
  recorded: boolean,
): NavIncome[] {
  return cashflows.flatMap((flow): NavIncome[] => {
    const corp = flow.corp
    if (!corp || (corp.kind !== 'dividendAccrual' && corp.kind !== 'dividendTax')) return []
    const amount = corp.kind === 'dividendAccrual' ? corp.cash : flow.amount
    const at = batches.get(flow.batchId)?.time
    return [{ id: flow.id, time: flow.time, amount, ...(recorded && at !== undefined ? { recordedAt: at } : {}) }]
  })
}

/** 成交最多的品种（按笔数，同数按代码）：「本品种持有」的基准与估算点的交易日用它。 */
export function mainInstrument(trades: readonly Pick<Trade, 'instrument'>[]): string | null {
  const counts = new Map<string, number>()
  for (const trade of trades) counts.set(trade.instrument, (counts.get(trade.instrument) ?? 0) + 1)
  let best: string | null = null
  for (const [instrument, count] of counts)
    if (best === null || count > counts.get(best)! || (count === counts.get(best)! && instrument < best))
      best = instrument
  return best
}

/** 账户的基准代码：auto 按账户的市场（A 股对沪深 300、加密对 BTC），self 是成交最多的品种。 */
export function accountBenchmark(
  choice: BenchmarkChoice,
  main: string | null,
  market: 'ashare' | 'crypto',
): string | null {
  if (choice === 'auto') return benchmarkSymbol('auto', market === 'ashare' ? '000300.XSHG' : 'BTCUSDT.BINANCE')
  if (choice === 'self') return main
  return benchmarkSymbol(choice, main ?? '')
}

/** 估算点用哪种价：回放账户用它自己回放到的那一刻的价，模拟盘用实时行情（不跟全局回放走）。 */
export type NavLastSource = 'replay' | 'live'

export type NavLast = {
  source: NavLastSource
  /** 品种 → 价；只给手里还有仓位的品种。 */
  prices: ReadonlyMap<string, string>
  /** 手里有仓位却没有价的品种：这时不画估算点（不拿别的价顶替），界面写原因。 */
  missing: string[]
}

/**
 * 当日估算点的价，按账户来源取（#2732 评审 P1：原来用全局的 usePrices，回放账户会拿到实时价或别的回放的价，模拟盘在全局回放期间
 * 又会拿到回放价）。回放账户：执行客户端的 ownQuote（只有这个账户正在回放时才有；结束了、换了别的回放是 null）；
 * 模拟盘：只订实时数据源的报价（liveOnly）。held 是手里还有仓位的品种，空仓的品种不要价。
 */
export function navLastPrices(
  account: Pick<Account, 'id' | 'source'>,
  held: readonly string[],
  live: ReadonlyMap<string, string>,
  ownQuote: (accountId: string, instrument: string) => string | null | undefined,
): NavLast {
  const source: NavLastSource = account.source === 'replay' ? 'replay' : 'live'
  const prices = new Map<string, string>()
  const missing: string[] = []
  for (const instrument of held) {
    const price = source === 'replay' ? (ownQuote(account.id, instrument) ?? null) : (live.get(instrument) ?? null)
    if (price === null) missing.push(instrument)
    else prices.set(instrument, price)
  }
  return { source, prices, missing }
}

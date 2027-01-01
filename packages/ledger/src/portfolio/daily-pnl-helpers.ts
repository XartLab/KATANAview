// SPDX-License-Identifier: AGPL-3.0-only
import type { PositionRow } from '../derive.ts'
import type { JournalRow } from '../journal.ts'
import { dayKey, type Clock } from '../journal-clock.ts'
import { parseDec, ZERO, type Dec } from '../num.ts'
import type { Account, AccountSnapshot, Cashflow, InstrumentSpec, SnapshotSource, Trade } from '../types.ts'
import type { Prices } from './money.ts'

export type DayWindow = { key: string; start: number; end: number }

/**
 * 权益读数判定过期的阈值（60 秒）：与 packages/execution/src/judge-price.ts 的 MAX_AGE_MS = 60_000 对齐。
 * 交易所余额推送在无成交 / 出入金 / 资金费时可能静默（如 Binance ACCOUNT_UPDATE 仅事件触发，行情波动不推余额），
 * 超过 60 秒或早于最新成交 / 活动时刻则视为过期，不能单独依赖权益读数。
 */
export const STALE_EQUITY_MS = 60_000

/** 资金费 / 转账同步水位与读数时刻的容差（60 秒）：覆盖 OKX 30 秒与 Binance 60 秒的账单落账与时钟偏移宽限。 */
export const SYNC_WATERMARK_SLACK_MS = 60_000

/** time 所在的那一天（按时钟的日历），[start, end) 毫秒。日界线固定为时钟的 0 点。 */
export function dayWindow(clock: Clock, time: number): DayWindow {
  const parts = clock.parts(time)
  return {
    key: dayKey(parts),
    start: clock.midnight(parts.year, parts.month, parts.day),
    end: clock.midnight(parts.year, parts.month, parts.day + 1),
  }
}

/** 某一刻账户总权益的读数：交易所账户取交易所报的，模拟 / 回放账户取撮合算的。 */
export type EquityReading = {
  equity: string
  currency: string
  wallet: string | null
  unrealized: string | null
  source: SnapshotSource
  at: number
}

/** 交易所账户当下报出的总权益：优先折美元总权益，其次单币种同账户币种权益（如 A 股人民币总资产）。 */
export function venueReportedEquity(account: Pick<Account, 'currency' | 'venue'>): EquityReading | null {
  const { venue } = account
  const report = venue?.bit ?? venue?.balances
  if (!report) return null
  if (report.equityUsd != null && parseDec(report.equityUsd) !== null) {
    return {
      equity: report.equityUsd,
      currency: 'USD',
      wallet: null,
      unrealized: null,
      source: 'exchange',
      at: report.at,
    }
  }
  const [only, more] = venue?.balances?.items ?? []
  if (only && !more && only.ccy === account.currency && parseDec(only.equity) !== null) {
    return {
      equity: only.equity,
      currency: account.currency,
      wallet: only.cash !== undefined && parseDec(only.cash) !== null ? only.cash : null,
      unrealized: null,
      source: 'exchange',
      at: report.at,
    }
  }
  return null
}

export type DailyPnlBasis = 'equity' | 'fallback'

export type DailyPnlMissing =
  | 'noEquity'
  | 'noBaseline'
  | 'lateBaseline'
  | 'staleEquity'
  | 'transfersUnsynced'
  | 'fundingUnsynced'
  | 'equityCurrencyMismatch'
  | 'unconvertedTransfer'
  | 'missingPrices'
  | 'otherCurrency'

export type DailyPnlSnapshot = Pick<
  AccountSnapshot,
  'accountId' | 'time' | 'equity' | 'currency' | 'reason' | 'deletedAt'
>

export type DailyPnlCashflow = Pick<Cashflow, 'accountId' | 'time' | 'kind' | 'currency' | 'amount' | 'deletedAt'>

export type DailyPnlTrade = Pick<Trade, 'accountId' | 'time' | 'deletedAt'>

export type DailyPnlInput = {
  account: Pick<Account, 'id' | 'currency' | 'venue'> & { source?: Account['source'] }
  currentEquity: EquityReading | null
  snapshots: readonly DailyPnlSnapshot[]
  cashflows: readonly DailyPnlCashflow[]
  rows: readonly JournalRow[]
  positions: readonly PositionRow[]
  specs: ReadonlyMap<string, InstrumentSpec>
  prices: Prices
  window: DayWindow
  /** 可选当前时刻（毫秒）；提供时用于判定权益读数是否超过 STALE_EQUITY_MS 过期。 */
  now?: number
  /** 可选成交记录；提供时用于判定权益读数是否早于今日最新成交。 */
  trades?: readonly DailyPnlTrade[]
  /** 可选汇率表：某币种 → 账户计价币种的乘数。 */
  fxToEquity?: ReadonlyMap<string, Dec>
}

export type DailyPnl = {
  /** equity：完整权益差减净转入；fallback：缺数、读数旧、起点晚、流水未同步或币种无法换算，按保守口径兜底。 */
  basis: DailyPnlBasis
  /** 本次计算使用的计价币种（账户币种）。 */
  currency: string
  /** 今日盈亏（界面展示用，资金费收付相抵，已扣读数时刻之前的今日净转入）。 */
  total: Dec
  /** 日亏限额用的亏损额（≥ 0）：不松于分项日亏（转账未同步的交易所账户除外），收到的资金费、手续费返还与其他币种净盈利均不抵亏损。 */
  dailyLoss: Dec
  /** 日盈上限用的盈利额（≥ 0）。 */
  dailyProfit: Dec
  /** 今日净转入（转入为正、转出为负，仅统计起点之后且不晚于权益读数时刻的流水）。 */
  netTransfer: Dec
  /** 分项明细：今日已平净盈亏（含已平摊到的手续费）。 */
  realized: Dec
  /** 分项明细：今日新开仓位的浮动盈亏。 */
  floating: Dec
  /** 分项明细：今日新开仓位尚未随平仓摊掉的开仓手续费（#3642）。 */
  openFees: Dec
  /** 分项明细：今日总手续费（已平手续费 + 今日新开仓位手续费）。 */
  fees: Dec
  /** 分项明细：今日资金费净额（fundingReceived − fundingPaid）。 */
  funding: Dec
  /** 今日逐笔收到的资金费总和（≥ 0）。 */
  fundingReceived: Dec
  /** 今日逐笔付出的资金费总和（≥ 0）。 */
  fundingPaid: Dec
  /** 差额：total − (realized + floating − openFees + funding)，对不上时放进「其他」，不藏起来。 */
  other: Dec
  /** 今日起点快照的时刻（毫秒）；没有今日起点是 null。 */
  baselineTime: number | null
  /** 起点是否为今日 0 点日切快照（允许 60 秒时钟 / 启动抖动）；false 时界面要写「从 HH:MM 算起」。 */
  baselineFromMidnight: boolean
  /** 兜底时标清缺了什么；走完整权益口径时为空数组。 */
  missing: DailyPnlMissing[]
  /** 今日新开仓位缺行情的个数（供展示和兼容）。 */
  missingPrices: number
  /** 未能换算进账户币种的分项行 / 仓位 / 资金费个数。 */
  otherCurrency: number
}

const USD_LIKE: ReadonlySet<string> = new Set(['USD', 'USDT', 'USDC'])
const MIDNIGHT_GRACE_MS = 60_000

function converterFor(
  currency: string,
  venue: Account['venue'],
  fxToEquity?: ReadonlyMap<string, Dec>,
): (amount: Dec, from: string) => Dec | null {
  const venueRates = new Map<string, Dec>()
  if (USD_LIKE.has(currency) && venue?.balances?.items) {
    for (const item of venue.balances.items) {
      if (!item.equityUsd) continue
      const eq = parseDec(item.equity)
      const usd = parseDec(item.equityUsd)
      if (eq && !eq.isZero() && usd) venueRates.set(item.ccy, usd.div(eq))
    }
  }
  return (amount, from) => {
    if (from === currency) return amount
    const explicit = fxToEquity?.get(from)
    if (explicit) return amount.times(explicit)
    // 代定（docs/decisions.md）：USD 与主要美元稳定币（USDT / USDC）在缺少显式汇率时按 1:1 折算
    if (USD_LIKE.has(from) && USD_LIKE.has(currency)) return amount
    const implied = venueRates.get(from)
    if (implied) return amount.times(implied)
    return null
  }
}

function addCcy(map: Map<string, Dec>, ccy: string, delta: Dec) {
  if (delta.isZero()) return
  map.set(ccy, (map.get(ccy) ?? ZERO).plus(delta))
}

function sumNegative(map: ReadonlyMap<string, Dec>): Dec {
  let total = ZERO
  for (const val of map.values()) {
    if (val.lt(0)) total = total.plus(val)
  }
  return total
}

function sumPositive(map: ReadonlyMap<string, Dec>): Dec {
  let total = ZERO
  for (const val of map.values()) {
    if (val.gt(0)) total = total.plus(val)
  }
  return total
}

type ConvertedSnap = { snap: DailyPnlSnapshot; equity: Dec }

export { MIDNIGHT_GRACE_MS, converterFor, addCcy, sumNegative, sumPositive, type ConvertedSnap }

type DailyCashflowSummary = {
  netTransfer: Dec
  unconvertedTransfer: boolean
  fundingReceived: Dec
  fundingPaid: Dec
  funding: Dec
  postBaseFundingReceived: Dec
  postBaseFeeAdjustReceived: Dec
  accountNoOffset: Dec
  otherNoOffsetByCcy: Map<string, Dec>
  preBaselineAccountNoOffset: Dec
  preBaselineOtherNoOffsetByCcy: Map<string, Dec>
  postBaseOtherNoOffsetByCcy: Map<string, Dec>
  otherCurrency: number
}

export function summarizeDailyCashflows(params: {
  accountId: string
  currency: string
  window: DayWindow
  cashflows: readonly DailyPnlCashflow[]
  convert: (amount: Dec, from: string) => Dec | null
  baseSnap: ConvertedSnap | null
  lateBaseline: boolean
  equityAt: number | null
}): DailyCashflowSummary {
  const { accountId, currency, window, cashflows, convert, baseSnap, lateBaseline, equityAt } = params
  // 今日现金流：
  // - 净转入仅统计起点之后且不晚于权益读数时刻（<= equityAt）的流水，避免扣除读数之后的转入或与起点同时刻的开户入金
  // - 资金费与手续费返还（fee_adjust > 0）逐笔分开看：收到的不抵亏损，付出的计入亏损
  // - 多币种日亏口径（代定）：非账户币种折算后的净额只在亏的时候计入，赚的不抵账户币种亏损（分项与权益两端一致）
  let netTransfer = ZERO
  let unconvertedTransfer = false
  let fundingReceived = ZERO
  let fundingPaid = ZERO
  let postBaseFundingReceived = ZERO
  let postBaseFeeAdjustReceived = ZERO
  let accountNoOffset = ZERO
  const otherNoOffsetByCcy = new Map<string, Dec>()
  let preBaselineAccountNoOffset = ZERO
  const preBaselineOtherNoOffsetByCcy = new Map<string, Dec>()
  const postBaseOtherNoOffsetByCcy = new Map<string, Dec>()
  let otherCurrency = 0

  const todayFlows = cashflows.filter(
    (flow) =>
      flow.accountId === accountId && flow.deletedAt === null && flow.time >= window.start && flow.time < window.end,
  )

  for (const flow of todayFlows) {
    const raw = parseDec(flow.amount)
    if (raw === null) continue
    const afterBase = baseSnap !== null ? flow.time > baseSnap.snap.time : true
    const upToReading = equityAt !== null ? flow.time <= equityAt : true
    if (flow.kind === 'deposit' || flow.kind === 'withdraw') {
      if (!afterBase || !upToReading) continue
      const converted = convert(raw, flow.currency)
      if (converted === null) unconvertedTransfer = true
      else netTransfer = netTransfer.plus(converted)
    } else if (flow.kind === 'funding') {
      const converted = convert(raw, flow.currency)
      if (converted === null) {
        otherCurrency += 1
      } else if (converted.gt(0)) {
        fundingReceived = fundingReceived.plus(converted)
        if (afterBase && upToReading) postBaseFundingReceived = postBaseFundingReceived.plus(converted)
      } else if (converted.lt(0)) {
        const mag = converted.abs()
        fundingPaid = fundingPaid.plus(mag)
        if (flow.currency === currency) {
          accountNoOffset = accountNoOffset.minus(mag)
          if (lateBaseline && baseSnap !== null && flow.time <= baseSnap.snap.time) {
            preBaselineAccountNoOffset = preBaselineAccountNoOffset.minus(mag)
          }
        } else {
          addCcy(otherNoOffsetByCcy, flow.currency, converted)
          if (lateBaseline && baseSnap !== null && flow.time <= baseSnap.snap.time) {
            addCcy(preBaselineOtherNoOffsetByCcy, flow.currency, converted)
          } else if (equityAt !== null && afterBase && upToReading) {
            addCcy(postBaseOtherNoOffsetByCcy, flow.currency, converted)
          }
        }
      }
    } else if (flow.kind === 'fee_adjust') {
      const converted = convert(raw, flow.currency)
      if (converted === null) {
        otherCurrency += 1
      } else if (converted.gt(0)) {
        if (afterBase && upToReading) postBaseFeeAdjustReceived = postBaseFeeAdjustReceived.plus(converted)
      } else if (converted.lt(0)) {
        const mag = converted.abs()
        if (flow.currency === currency) {
          accountNoOffset = accountNoOffset.minus(mag)
          if (lateBaseline && baseSnap !== null && flow.time <= baseSnap.snap.time) {
            preBaselineAccountNoOffset = preBaselineAccountNoOffset.minus(mag)
          }
        } else {
          addCcy(otherNoOffsetByCcy, flow.currency, converted)
          if (lateBaseline && baseSnap !== null && flow.time <= baseSnap.snap.time) {
            addCcy(preBaselineOtherNoOffsetByCcy, flow.currency, converted)
          } else if (equityAt !== null && afterBase && upToReading) {
            addCcy(postBaseOtherNoOffsetByCcy, flow.currency, converted)
          }
        }
      }
    }
  }
  const funding = fundingReceived.minus(fundingPaid)

  return {
    netTransfer,
    unconvertedTransfer,
    fundingReceived,
    fundingPaid,
    funding,
    postBaseFundingReceived,
    postBaseFeeAdjustReceived,
    accountNoOffset,
    otherNoOffsetByCcy,
    preBaselineAccountNoOffset,
    preBaselineOtherNoOffsetByCcy,
    postBaseOtherNoOffsetByCcy,
    otherCurrency,
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { PositionRow } from '../derive.ts'
import type { JournalRow } from '../journal.ts'
import { dayKey, type Clock } from '../journal-clock.ts'
import { resultOf } from '../journal-stats.ts'
import { D, dec, parseDec, ZERO, type Dec } from '../num.ts'
import { pnlCurrency, unrealizedPnl } from '../pairing.ts'
import type { Account, AccountSnapshot, Cashflow, InstrumentSpec, SnapshotSource } from '../types.ts'
import type { Prices } from './money.ts'

// 全产品唯一的今日盈亏与日亏 / 日盈限额计算（#3755，#3650）：
//   今日盈亏 = 现在的权益 − 今天 0 点的权益 − 今天净转入
//   日亏限额 = max(0, −(今日盈亏 − 今日收到的资金费))  （收到的资金费不抵亏损，逐笔分开看，不先相抵）
//   日盈上限 = max(0, 今日盈亏)
// 交易已实现、未实现浮盈、手续费、资金费只作「钱花在哪」的分项明细；分项加起来对不上总权益变化时把差额放进 other，不藏起来。
// 拿不到当前权益、缺今日起点或出入金币种无法换算时，退回分项重算并与可算的部分权益差对比，取亏得多的那个（更严），并标清缺了什么，绝不当 0。

export type DayWindow = { key: string; start: number; end: number }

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
      wallet: parseDec(only.cash) !== null ? only.cash : null,
      unrealized: parseDec(only.unrealized) !== null ? only.unrealized : null,
      source: 'exchange',
      at: report.at,
    }
  }
  return null
}

export type DailyPnlBasis = 'equity' | 'fallback'

export type DailyPnlMissing = 'noEquity' | 'noBaseline' | 'unconvertedTransfer' | 'missingPrices' | 'otherCurrency'

export type DailyPnlSnapshot = Pick<
  AccountSnapshot,
  'accountId' | 'time' | 'equity' | 'currency' | 'reason' | 'deletedAt'
>

export type DailyPnlCashflow = Pick<Cashflow, 'accountId' | 'time' | 'kind' | 'currency' | 'amount' | 'deletedAt'>

export type DailyPnlInput = {
  account: Pick<Account, 'id' | 'currency' | 'venue'>
  currentEquity: EquityReading | null
  snapshots: readonly DailyPnlSnapshot[]
  cashflows: readonly DailyPnlCashflow[]
  rows: readonly JournalRow[]
  positions: readonly PositionRow[]
  specs: ReadonlyMap<string, InstrumentSpec>
  prices: Prices
  window: DayWindow
  /** 可选汇率表：某币种 → 权益币种的乘数。 */
  fxToEquity?: ReadonlyMap<string, Dec>
}

export type DailyPnl = {
  /** equity：完整权益差减净转入；fallback：缺权益 / 起点 / 出入金换算，退回分项并与部分权益差取更严者。 */
  basis: DailyPnlBasis
  /** 本次计算使用的计价币种（优先当前权益币种，其次今日快照币种，最后账户币种）。 */
  currency: string
  /** 今日盈亏（界面展示用，资金费收付相抵，已扣今日净转入）。 */
  total: Dec
  /** 日亏限额用的亏损额（≥ 0）：收到的资金费不抵亏损，逐笔分开看。 */
  dailyLoss: Dec
  /** 日盈上限用的盈利额（≥ 0）。 */
  dailyProfit: Dec
  /** 今日净转入（转入为正、转出为负，已扣掉与起点同时刻的开户入金）。 */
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
  /** 未能换算进权益币种的分项行 / 仓位 / 资金费个数。 */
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

export function computeDailyPnl(input: DailyPnlInput): DailyPnl {
  const { account, window } = input
  const todaySnaps = input.snapshots
    .filter(
      (snap) =>
        snap.accountId === account.id && snap.deletedAt === null && snap.time >= window.start && snap.time < window.end,
    )
    .sort((a, b) => a.time - b.time)

  const currency = input.currentEquity?.currency ?? todaySnaps.at(-1)?.currency ?? account.currency
  const convert = converterFor(currency, account.venue, input.fxToEquity)

  const sameCcySnaps = todaySnaps.filter((snap) => snap.currency === currency)
  const dayRollSnap = sameCcySnaps.find((snap) => snap.reason === 'day_roll') ?? null
  const baseSnap = dayRollSnap ?? sameCcySnaps[0] ?? null
  const latestTodaySnap = sameCcySnaps.at(-1) ?? null
  const baselineTime = baseSnap?.time ?? null
  const baselineFromMidnight =
    baseSnap !== null && baseSnap.reason === 'day_roll' && baseSnap.time <= window.start + MIDNIGHT_GRACE_MS

  // 出入金与资金费：有今日起点快照时只统计起点之后的流水（避免把与起点同时刻的开户入金重复扣减）
  let netTransfer = ZERO
  let unconvertedTransfer = false
  let fundingReceived = ZERO
  let fundingPaid = ZERO
  let otherCurrency = 0

  const activeFlows = input.cashflows.filter(
    (flow) =>
      flow.accountId === account.id &&
      flow.deletedAt === null &&
      flow.time < window.end &&
      (baseSnap !== null ? flow.time > baseSnap.time : flow.time >= window.start),
  )

  for (const flow of activeFlows) {
    const raw = parseDec(flow.amount)
    if (raw === null) continue
    if (flow.kind === 'deposit' || flow.kind === 'withdraw') {
      const converted = convert(raw, flow.currency)
      if (converted === null) unconvertedTransfer = true
      else netTransfer = netTransfer.plus(converted)
    } else if (flow.kind === 'funding') {
      const converted = convert(raw, flow.currency)
      if (converted === null) {
        otherCurrency += 1
      } else if (converted.gt(0)) {
        fundingReceived = fundingReceived.plus(converted)
      } else if (converted.lt(0)) {
        fundingPaid = fundingPaid.plus(converted.abs())
      }
    }
  }
  const funding = fundingReceived.minus(fundingPaid)

  // 分项明细：今日已平净盈亏、手续费、今日新开仓位浮动与未摊销开仓手续费（#3642）
  let realized = ZERO
  let closedFees = ZERO
  let floating = ZERO
  let openFees = ZERO
  let missingPrices = 0

  for (const row of input.rows) {
    if (row.accountId !== account.id || row.closeTime < window.start || row.closeTime >= window.end) continue
    const result = resultOf(row)
    if (!result) continue
    const net = convert(result.net, row.pnlCurrency)
    if (net === null) {
      otherCurrency += 1
    } else {
      realized = realized.plus(net)
      for (const fee of row.fees) {
        const feeVal = convert(dec(fee.amount), fee.currency)
        if (feeVal !== null) closedFees = closedFees.plus(feeVal)
      }
    }
  }

  for (const position of input.positions) {
    if (position.accountId !== account.id) continue
    const lots = position.lots.filter((lot) => lot.time >= window.start && lot.time < window.end)
    if (lots.length === 0) continue
    const spec = input.specs.get(position.instrument)
    const last = input.prices.get(position.instrument)
    if (spec && convert(ZERO, pnlCurrency(spec)) !== null) {
      for (const lot of lots) {
        for (const fee of lot.fees ?? []) {
          const feeVal = convert(dec(fee.amount), fee.currency)
          if (feeVal !== null) openFees = openFees.plus(feeVal)
        }
      }
    }
    if (!spec || last === undefined) {
      missingPrices += 1
      continue
    }
    const money = unrealizedPnl({ qty: position.qty, avgPrice: position.avgPrice, lots }, spec, last)
    if (!money) continue
    const val = convert(dec(money.amount), money.currency)
    if (val === null) otherCurrency += 1
    else floating = floating.plus(val)
  }

  const fees = closedFees.plus(openFees)
  const componentTotal = realized.plus(floating).minus(openFees).plus(funding)

  const hasFullEquity = input.currentEquity !== null && baseSnap !== null && !unconvertedTransfer
  let basis: DailyPnlBasis
  let total: Dec
  const missing: DailyPnlMissing[] = []

  if (hasFullEquity) {
    basis = 'equity'
    total = dec(input.currentEquity!.equity).minus(dec(baseSnap.equity)).minus(netTransfer)
  } else {
    basis = 'fallback'
    if (input.currentEquity === null) missing.push('noEquity')
    if (baseSnap === null) missing.push('noBaseline')
    if (unconvertedTransfer) missing.push('unconvertedTransfer')
    if (missingPrices > 0) missing.push('missingPrices')
    if (otherCurrency > 0) missing.push('otherCurrency')

    total = componentTotal
    // 有今日较晚快照但缺实时权益时，算部分权益差并与分项对比，取亏得多的那个（更严）
    if (
      input.currentEquity === null &&
      baseSnap !== null &&
      latestTodaySnap !== null &&
      latestTodaySnap.time > baseSnap.time
    ) {
      let partialTransfer = ZERO
      let partialOk = true
      for (const flow of activeFlows) {
        if (flow.time > latestTodaySnap.time) continue
        if (flow.kind !== 'deposit' && flow.kind !== 'withdraw') continue
        const raw = parseDec(flow.amount)
        if (raw === null) continue
        const converted = convert(raw, flow.currency)
        if (converted === null) {
          partialOk = false
          break
        }
        partialTransfer = partialTransfer.plus(converted)
      }
      if (partialOk) {
        const partialDelta = dec(latestTodaySnap.equity).minus(dec(baseSnap.equity)).minus(partialTransfer)
        total = D.min(componentTotal, partialDelta)
      }
    }
  }

  const other = total.minus(componentTotal)
  const dailyLoss = D.max(ZERO, total.minus(fundingReceived).negated())
  const dailyProfit = D.max(ZERO, total)

  return {
    basis,
    currency,
    total,
    dailyLoss,
    dailyProfit,
    netTransfer,
    realized,
    floating,
    openFees,
    fees,
    funding,
    fundingReceived,
    fundingPaid,
    other,
    baselineTime,
    baselineFromMidnight,
    missing,
    missingPrices,
    otherCurrency,
  }
}

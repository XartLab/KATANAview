// SPDX-License-Identifier: AGPL-3.0-only
import type { PositionRow } from '../derive.ts'
import type { JournalRow } from '../journal.ts'
import { dayKey, type Clock } from '../journal-clock.ts'
import { resultOf } from '../journal-stats.ts'
import { D, dec, parseDec, ZERO, type Dec } from '../num.ts'
import { pnlCurrency, unrealizedPnl } from '../pairing.ts'
import type { Account, AccountSnapshot, Cashflow, InstrumentSpec, SnapshotSource, Trade } from '../types.ts'
import type { Prices } from './money.ts'

// 全产品唯一的今日盈亏与日亏 / 日盈限额计算（#3755，#3650）：
//   今日盈亏 = 现在的权益 − 今天 0 点的权益 − 今天净转入（只算到权益读数那一刻）
//   总规则：【限额永远不能比分项算法松】
//     限额用的日亏 = max(权益算法日亏, 分项算法日亏)，两边均不让收到的资金费、手续费返还与其他结算币净盈利抵掉亏损。
//     唯一例外：交易所账户「转账流水未同步」（transfersUnsynced）时，限额仅按分项算，权益只作展示并标明「转账未同步」，避免转出误锁。
//   起点晚于 0 点时，起点之前已平的亏损合并计入；权益读数过期、断线或早于最新成交时不能单独依赖权益；
//   权益币种无法换算为账户币种时退回分项（按账户币种算）并标明 equityCurrencyMismatch。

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

export function computeDailyPnl(input: DailyPnlInput): DailyPnl {
  const { account, window } = input
  const currency = account.currency
  const convert = converterFor(currency, account.venue, input.fxToEquity)

  const todaySnaps = input.snapshots
    .filter(
      (snap) =>
        snap.accountId === account.id && snap.deletedAt === null && snap.time >= window.start && snap.time < window.end,
    )
    .sort((a, b) => a.time - b.time)

  const rawEquity = input.currentEquity ? parseDec(input.currentEquity.equity) : null
  const currentEquityVal =
    input.currentEquity !== null && rawEquity !== null ? convert(rawEquity, input.currentEquity.currency) : null
  const equityCurrencyMismatch = input.currentEquity !== null && rawEquity !== null && currentEquityVal === null
  const equityAt = currentEquityVal !== null && input.currentEquity !== null ? input.currentEquity.at : null

  const convertedSnaps: ConvertedSnap[] = []
  for (const snap of todaySnaps) {
    const val = parseDec(snap.equity)
    if (val === null) continue
    const eq = convert(val, snap.currency)
    if (eq !== null) convertedSnaps.push({ snap, equity: eq })
  }
  const dayRollSnap = convertedSnaps.find((item) => item.snap.reason === 'day_roll') ?? null
  const baseSnap = dayRollSnap ?? convertedSnaps[0] ?? null
  const latestTodaySnap = convertedSnaps.at(-1) ?? null
  const baselineTime = baseSnap?.snap.time ?? null
  const baselineFromMidnight =
    baseSnap !== null && baseSnap.snap.reason === 'day_roll' && baseSnap.snap.time <= window.start + MIDNIGHT_GRACE_MS
  const lateBaseline = baseSnap !== null && !baselineFromMidnight

  // 今日最新成交 / 平仓 / 开仓时刻，用于识别早于最新成交的滞后权益读数
  let latestActivityTime: number | null = null
  for (const trade of input.trades ?? []) {
    if (trade.accountId !== account.id || trade.deletedAt !== null) continue
    if (trade.time >= window.start && trade.time < window.end) {
      if (latestActivityTime === null || trade.time > latestActivityTime) latestActivityTime = trade.time
    }
  }
  for (const row of input.rows) {
    if (row.accountId !== account.id) continue
    if (row.closeTime >= window.start && row.closeTime < window.end) {
      if (latestActivityTime === null || row.closeTime > latestActivityTime) latestActivityTime = row.closeTime
    }
  }
  for (const position of input.positions) {
    if (position.accountId !== account.id) continue
    for (const lot of position.lots) {
      if (lot.time >= window.start && lot.time < window.end) {
        if (latestActivityTime === null || lot.time > latestActivityTime) latestActivityTime = lot.time
      }
    }
  }

  const staleEquity =
    equityAt !== null &&
    (equityAt < window.start ||
      account.venue?.link === 'disconnected' ||
      (input.now !== undefined && input.now - equityAt > STALE_EQUITY_MS) ||
      (latestActivityTime !== null && equityAt < latestActivityTime))

  const venue = account.venue ?? null
  const isExchangeAccount = venue !== null || account.source === 'live' || account.source === 'sim'
  const syncRefTime = equityAt ?? input.now ?? window.start
  // 在线连接在首次 / 重连回补追平 linkAt 后靠私有推送实时补读，无新事件时水位不随余额推送前进；
  // 若有在途充提、延迟可见重试、分页未完或钱包无权限（-2015），同步器会置 transferUnread / transferCursor 标回未同步。
  const transferLiveSynced =
    venue !== null &&
    venue.link === 'connected' &&
    venue.linkAt > 0 &&
    venue.transferUnread !== true &&
    venue.transferCheckedTo !== undefined &&
    venue.transferCheckedTo > 0 &&
    venue.transferCursor === undefined &&
    venue.transferCheckedTo >= venue.linkAt - SYNC_WATERMARK_SLACK_MS
  const transfersUnsynced =
    isExchangeAccount &&
    !(
      venue !== null &&
      venue.transferUnread !== true &&
      venue.transferCheckedTo !== undefined &&
      venue.transferCheckedTo > 0 &&
      venue.transferCursor === undefined &&
      (venue.transferCheckedTo >= syncRefTime - SYNC_WATERMARK_SLACK_MS || transferLiveSynced)
    )
  const fundingLiveSynced =
    venue !== null &&
    venue.link === 'connected' &&
    venue.linkAt > 0 &&
    venue.fundingCheckedTo !== undefined &&
    venue.fundingCheckedTo > 0 &&
    venue.fundingCursor === undefined &&
    venue.fundingCheckedTo >= venue.linkAt - SYNC_WATERMARK_SLACK_MS
  const fundingUnsynced =
    isExchangeAccount &&
    !(
      venue !== null &&
      venue.fundingCheckedTo !== undefined &&
      venue.fundingCheckedTo > 0 &&
      venue.fundingCursor === undefined &&
      (venue.fundingCheckedTo >= syncRefTime - SYNC_WATERMARK_SLACK_MS || fundingLiveSynced)
    )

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

  const todayFlows = input.cashflows.filter(
    (flow) =>
      flow.accountId === account.id && flow.deletedAt === null && flow.time >= window.start && flow.time < window.end,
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

  // 仅起点之后才开的仓（openTime > baseSnap.snap.time）才从权益法中扣回其他币种盈利；
  // 隔夜开仓或 openTime 缺失的平仓盈利多半已计入日初权益，再减一次会把赚钱的平仓误算成日亏。
  const openedAfterBase = (row: JournalRow): boolean =>
    baseSnap !== null && row.openTime !== null && row.openTime > baseSnap.snap.time

  // 分项明细：今日已平净盈亏、手续费（扣费为正、返佣为负）、今日新开仓位浮动与未摊销开仓手续费（#3642）
  let realized = ZERO
  let closedFees = ZERO
  let preBaselineClosedNet = ZERO
  let postBaseTradeFeeRebate = ZERO
  let floating = ZERO
  let openFees = ZERO
  let postBaseOpenFeeRebate = ZERO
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
      let rowSameCcyRebate = ZERO
      let rowAnyRebate = ZERO
      for (const fee of row.fees) {
        const feeVal = convert(dec(fee.amount), fee.currency)
        if (feeVal !== null) {
          closedFees = closedFees.plus(feeVal)
          if (feeVal.lt(0)) {
            const rebate = feeVal.abs()
            rowAnyRebate = rowAnyRebate.plus(rebate)
            if (fee.currency === row.pnlCurrency) rowSameCcyRebate = rowSameCcyRebate.plus(rebate)
          }
        }
      }
      const rowNoRebate = net.minus(rowSameCcyRebate)
      if (row.pnlCurrency === currency) {
        accountNoOffset = accountNoOffset.plus(rowNoRebate)
      } else {
        addCcy(otherNoOffsetByCcy, row.pnlCurrency, rowNoRebate)
      }
      if (lateBaseline && baseSnap !== null && row.closeTime <= baseSnap.snap.time) {
        preBaselineClosedNet = preBaselineClosedNet.plus(net)
        if (row.pnlCurrency === currency) {
          preBaselineAccountNoOffset = preBaselineAccountNoOffset.plus(rowNoRebate)
        } else {
          addCcy(preBaselineOtherNoOffsetByCcy, row.pnlCurrency, rowNoRebate)
        }
      } else if (
        equityAt !== null &&
        (baseSnap === null || row.closeTime > baseSnap.snap.time) &&
        row.closeTime <= equityAt
      ) {
        postBaseTradeFeeRebate = postBaseTradeFeeRebate.plus(rowAnyRebate)
        if (row.pnlCurrency !== currency && openedAfterBase(row)) {
          addCcy(postBaseOtherNoOffsetByCcy, row.pnlCurrency, rowNoRebate)
        }
      }
    }
  }

  for (const position of input.positions) {
    if (position.accountId !== account.id) continue
    const lots = position.lots.filter((lot) => lot.time >= window.start && lot.time < window.end)
    if (lots.length === 0) continue
    const spec = input.specs.get(position.instrument)
    const last = input.prices.get(position.instrument)
    const posCurrency = spec ? pnlCurrency(spec) : null
    if (spec && posCurrency !== null && convert(ZERO, posCurrency) !== null) {
      for (const lot of lots) {
        const lotPostBase =
          equityAt !== null && (baseSnap === null || lot.time > baseSnap.snap.time) && lot.time <= equityAt
        for (const fee of lot.fees ?? []) {
          const feeVal = convert(dec(fee.amount), fee.currency)
          if (feeVal !== null) {
            openFees = openFees.plus(feeVal)
            if (feeVal.gt(0)) {
              if (posCurrency === currency) {
                accountNoOffset = accountNoOffset.minus(feeVal)
              } else {
                addCcy(otherNoOffsetByCcy, posCurrency, feeVal.negated())
                if (lotPostBase) addCcy(postBaseOtherNoOffsetByCcy, posCurrency, feeVal.negated())
              }
            } else if (feeVal.lt(0) && lotPostBase) {
              postBaseOpenFeeRebate = postBaseOpenFeeRebate.plus(feeVal.abs())
            }
          }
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
    if (val === null) {
      otherCurrency += 1
    } else {
      floating = floating.plus(val)
      if (money.currency === currency) {
        accountNoOffset = accountNoOffset.plus(val)
      } else {
        addCcy(otherNoOffsetByCcy, money.currency, val)
        if (equityAt !== null) {
          const postBaseLots = lots.filter(
            (lot) => (baseSnap === null || lot.time > baseSnap.snap.time) && lot.time <= equityAt,
          )
          if (postBaseLots.length === lots.length) {
            addCcy(postBaseOtherNoOffsetByCcy, money.currency, val)
          } else if (postBaseLots.length > 0) {
            const postMoney = unrealizedPnl(
              { qty: position.qty, avgPrice: position.avgPrice, lots: postBaseLots },
              spec,
              last,
            )
            const postVal = postMoney ? convert(dec(postMoney.amount), postMoney.currency) : null
            if (postMoney && postVal !== null) addCcy(postBaseOtherNoOffsetByCcy, postMoney.currency, postVal)
          }
        }
      }
    }
  }

  const fees = closedFees.plus(openFees)
  const componentTotal = realized.plus(floating).minus(openFees).plus(funding)
  // 分项日亏口径：不含收到的资金费、不含手续费返还；非账户币种折算后的净额只在亏时计入，赚的不抵（代定）
  const componentNoOffset = accountNoOffset.plus(sumNegative(otherNoOffsetByCcy))
  const componentDailyLoss = D.max(ZERO, componentNoOffset.negated())
  const componentDailyProfit = D.max(ZERO, componentTotal)

  const preBaselineLossDisplay = lateBaseline ? D.min(ZERO, preBaselineClosedNet) : ZERO
  const preBaselineLossNoOffset = lateBaseline
    ? D.min(ZERO, preBaselineAccountNoOffset.plus(sumNegative(preBaselineOtherNoOffsetByCcy)))
    : ZERO

  let adjustedEquityDelta: Dec | null = null
  let equityDailyLoss: Dec | null = null
  if (currentEquityVal !== null && baseSnap !== null && !unconvertedTransfer) {
    const rawEquityDelta = currentEquityVal.minus(baseSnap.equity).minus(netTransfer)
    adjustedEquityDelta = rawEquityDelta.plus(preBaselineLossDisplay)
    const postBaseRebates = postBaseFeeAdjustReceived.plus(postBaseTradeFeeRebate).plus(postBaseOpenFeeRebate)
    const postBaseOtherProfit = sumPositive(postBaseOtherNoOffsetByCcy)
    equityDailyLoss = D.max(
      ZERO,
      rawEquityDelta
        .plus(preBaselineLossNoOffset)
        .minus(postBaseFundingReceived)
        .minus(postBaseRebates)
        .minus(postBaseOtherProfit)
        .negated(),
    )
  }

  // 有今日较晚快照但缺当前可用权益时，算部分权益差并与分项对比
  let partialDelta: Dec | null = null
  let partialDailyLoss: Dec | null = null
  if (
    currentEquityVal === null &&
    !equityCurrencyMismatch &&
    baseSnap !== null &&
    latestTodaySnap !== null &&
    latestTodaySnap.snap.time > baseSnap.snap.time
  ) {
    let partialTransfer = ZERO
    let partialFundingReceived = ZERO
    let partialFeeAdjustReceived = ZERO
    let partialTradeFeeRebate = ZERO
    const partialOtherNoOffsetByCcy = new Map<string, Dec>()
    let partialOk = true
    for (const flow of todayFlows) {
      if (flow.time <= baseSnap.snap.time || flow.time > latestTodaySnap.snap.time) continue
      const raw = parseDec(flow.amount)
      if (raw === null) continue
      if (flow.kind === 'deposit' || flow.kind === 'withdraw') {
        const converted = convert(raw, flow.currency)
        if (converted === null) {
          partialOk = false
          break
        }
        partialTransfer = partialTransfer.plus(converted)
      } else if (flow.kind === 'funding') {
        const converted = convert(raw, flow.currency)
        if (converted !== null) {
          if (converted.gt(0)) partialFundingReceived = partialFundingReceived.plus(converted)
          else if (converted.lt(0) && flow.currency !== currency) {
            addCcy(partialOtherNoOffsetByCcy, flow.currency, converted)
          }
        }
      } else if (flow.kind === 'fee_adjust') {
        const converted = convert(raw, flow.currency)
        if (converted !== null) {
          if (converted.gt(0)) partialFeeAdjustReceived = partialFeeAdjustReceived.plus(converted)
          else if (converted.lt(0) && flow.currency !== currency) {
            addCcy(partialOtherNoOffsetByCcy, flow.currency, converted)
          }
        }
      }
    }
    if (partialOk) {
      for (const row of input.rows) {
        if (
          row.accountId !== account.id ||
          row.closeTime <= baseSnap.snap.time ||
          row.closeTime > latestTodaySnap.snap.time
        )
          continue
        const result = resultOf(row)
        if (!result) continue
        const net = convert(result.net, row.pnlCurrency)
        if (net === null) continue
        let rowSameCcyRebate = ZERO
        for (const fee of row.fees) {
          const feeVal = convert(dec(fee.amount), fee.currency)
          if (feeVal !== null && feeVal.lt(0)) {
            const rebate = feeVal.abs()
            partialTradeFeeRebate = partialTradeFeeRebate.plus(rebate)
            if (fee.currency === row.pnlCurrency) rowSameCcyRebate = rowSameCcyRebate.plus(rebate)
          }
        }
        if (row.pnlCurrency !== currency && openedAfterBase(row)) {
          addCcy(partialOtherNoOffsetByCcy, row.pnlCurrency, net.minus(rowSameCcyRebate))
        }
      }
      const rawPartial = latestTodaySnap.equity.minus(baseSnap.equity).minus(partialTransfer)
      partialDelta = rawPartial.plus(preBaselineLossDisplay)
      const partialOtherProfit = sumPositive(partialOtherNoOffsetByCcy)
      partialDailyLoss = D.max(
        ZERO,
        rawPartial
          .plus(preBaselineLossNoOffset)
          .minus(partialFundingReceived)
          .minus(partialFeeAdjustReceived)
          .minus(partialTradeFeeRebate)
          .minus(partialOtherProfit)
          .negated(),
      )
    }
  }

  const missing: DailyPnlMissing[] = []
  if (equityCurrencyMismatch) missing.push('equityCurrencyMismatch')
  else if (currentEquityVal === null) missing.push('noEquity')
  if (baseSnap === null && !equityCurrencyMismatch) missing.push('noBaseline')
  if (lateBaseline) missing.push('lateBaseline')
  if (staleEquity) missing.push('staleEquity')
  if (transfersUnsynced) missing.push('transfersUnsynced')
  if (fundingUnsynced) missing.push('fundingUnsynced')
  if (unconvertedTransfer) missing.push('unconvertedTransfer')

  let basis: DailyPnlBasis
  let total: Dec
  let dailyLoss: Dec
  let dailyProfit: Dec

  if (transfersUnsynced) {
    // 唯一例外：转账流水未同步的交易所账户，限额只按分项算，免得转出误锁；权益仅用于展示并标明「转账未同步」
    basis = 'fallback'
    if (missingPrices > 0) missing.push('missingPrices')
    if (otherCurrency > 0) missing.push('otherCurrency')
    dailyLoss = componentDailyLoss
    dailyProfit = componentDailyProfit
    total = adjustedEquityDelta !== null && !staleEquity ? adjustedEquityDelta : componentTotal
  } else if (
    adjustedEquityDelta !== null &&
    equityDailyLoss !== null &&
    !lateBaseline &&
    !staleEquity &&
    !fundingUnsynced
  ) {
    basis = 'equity'
    total = adjustedEquityDelta
    dailyLoss = D.max(equityDailyLoss, componentDailyLoss)
    dailyProfit = D.max(ZERO, total)
  } else {
    basis = 'fallback'
    if (missingPrices > 0) missing.push('missingPrices')
    if (otherCurrency > 0) missing.push('otherCurrency')
    const equitySideLoss = equityDailyLoss ?? partialDailyLoss ?? ZERO
    dailyLoss = D.max(equitySideLoss, componentDailyLoss)
    if (adjustedEquityDelta !== null) {
      total = staleEquity ? D.min(adjustedEquityDelta, componentTotal) : adjustedEquityDelta
    } else if (partialDelta !== null) {
      total = D.min(componentTotal, partialDelta)
    } else {
      total = componentTotal
    }
    dailyProfit = D.max(ZERO, total)
  }

  const other = total.minus(componentTotal)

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

// SPDX-License-Identifier: AGPL-3.0-only
import type { JournalRow } from '../journal.ts'
import { resultOf } from '../journal-stats.ts'
import { D, dec, parseDec, ZERO, type Dec } from '../num.ts'
import { pnlCurrency, unrealizedPnl } from '../pairing.ts'
import {
  addCcy,
  converterFor,
  dayWindow,
  MIDNIGHT_GRACE_MS,
  STALE_EQUITY_MS,
  summarizeDailyCashflows,
  sumNegative,
  sumPositive,
  SYNC_WATERMARK_SLACK_MS,
  venueReportedEquity,
  type ConvertedSnap,
  type DailyPnl,
  type DailyPnlBasis,
  type DailyPnlCashflow,
  type DailyPnlInput,
  type DailyPnlMissing,
  type DailyPnlSnapshot,
  type DailyPnlTrade,
  type DayWindow,
  type EquityReading,
} from './daily-pnl-helpers.ts'

// 今日盈亏单一出口（#3755）：
// 全产品只在这一处计算今日盈亏，并把「实际使用的口径」和「缺了什么」一起交给风控和面板。
// 规则详见 docs/decisions.md：限额永远不比旧分项算法松，除非转账流水未同步（此时限额按分项，权益仅用于显示）。

export {
  dayWindow,
  STALE_EQUITY_MS,
  SYNC_WATERMARK_SLACK_MS,
  venueReportedEquity,
  type DailyPnl,
  type DailyPnlBasis,
  type DailyPnlCashflow,
  type DailyPnlInput,
  type DailyPnlMissing,
  type DailyPnlSnapshot,
  type DailyPnlTrade,
  type DayWindow,
  type EquityReading,
}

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

  const cf = summarizeDailyCashflows({
    accountId: account.id,
    currency,
    window,
    cashflows: input.cashflows,
    convert,
    baseSnap,
    lateBaseline,
    equityAt,
  })
  const {
    netTransfer,
    unconvertedTransfer,
    fundingReceived,
    fundingPaid,
    funding,
    postBaseFundingReceived,
    postBaseFeeAdjustReceived,
    otherNoOffsetByCcy,
    preBaselineOtherNoOffsetByCcy,
    postBaseOtherNoOffsetByCcy,
  } = cf
  let { accountNoOffset, preBaselineAccountNoOffset, otherCurrency } = cf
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

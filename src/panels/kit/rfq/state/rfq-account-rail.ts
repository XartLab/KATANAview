// SPDX-License-Identifier: AGPL-3.0-only
// Pure DOM-free view-model builder for the cross-venue AccountRail & CashLedger card (#2039, C10).
// Enforces non-custodial read-only accounting: unsettled cash is strictly excluded from tradable cash.

export type AccountRailHealth = 'ok' | 'warn' | 'danger'

export interface AccountRailSnapshot {
  readonly accountId: string
  readonly label: string
  readonly venue: string
  readonly currency: string
  readonly settledCashUsd: number
  readonly unsettledCashUsd: number
  readonly equityUsd: number
  readonly usedMarginUsd: number
  readonly maintenanceMarginUsd: number
  readonly notionalExposureUsd: number
  readonly nearestLiquidationDistancePct: number | null
  readonly topSymbolConcentrationPct: number | null
  readonly stale?: boolean
}

export interface AccountRailVenueRow {
  readonly accountId: string
  readonly label: string
  readonly venue: string
  readonly currency: string
  readonly tradableCashUsd: number
  readonly unsettledCashUsd: number
  readonly equityUsd: number
  readonly marginHeadroomUsd: number
  readonly marginUtilizationPct: number
  readonly notionalExposureUsd: number
  readonly nearestLiquidationDistancePct: number | null
  readonly topSymbolConcentrationPct: number | null
  readonly venueSharePct: number
  readonly stale: boolean
  readonly health: AccountRailHealth
}

export interface AccountRailSummary {
  readonly totalEquityUsd: number
  readonly totalTradableCashUsd: number
  readonly totalUnsettledCashUsd: number
  readonly totalMarginHeadroomUsd: number
  readonly totalNotionalExposureUsd: number
  readonly weightedMarginUtilizationPct: number
  readonly minLiquidationDistancePct: number | null
  readonly staleCount: number
  readonly dangerCount: number
  readonly warnCount: number
  readonly rows: readonly AccountRailVenueRow[]
}

function safeNum(value: number): number {
  return Number.isFinite(value) ? value : 0
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

function classifyHealth(input: {
  readonly stale: boolean
  readonly marginUtilizationPct: number
  readonly nearestLiquidationDistancePct: number | null
  readonly topSymbolConcentrationPct: number | null
}): AccountRailHealth {
  if (
    input.stale ||
    input.marginUtilizationPct >= 85 ||
    (input.nearestLiquidationDistancePct !== null && input.nearestLiquidationDistancePct <= 5)
  ) {
    return 'danger'
  }
  if (
    input.marginUtilizationPct >= 65 ||
    (input.nearestLiquidationDistancePct !== null && input.nearestLiquidationDistancePct <= 15) ||
    (input.topSymbolConcentrationPct !== null && input.topSymbolConcentrationPct >= 35)
  ) {
    return 'warn'
  }
  return 'ok'
}

function healthRank(health: AccountRailHealth): number {
  if (health === 'danger') return 0
  if (health === 'warn') return 1
  return 2
}

export function summarizeAccountRail(snapshots: readonly AccountRailSnapshot[]): AccountRailSummary {
  let totalEquityUsd = 0
  let totalPositiveEquityUsd = 0
  let totalTradableCashUsd = 0
  let totalUnsettledCashUsd = 0
  let totalMarginHeadroomUsd = 0
  let totalUsedMarginUsd = 0
  let totalNotionalExposureUsd = 0
  let minLiquidationDistancePct: number | null = null
  let staleCount = 0
  let dangerCount = 0
  let warnCount = 0

  for (const snap of snapshots) {
    const eq = safeNum(snap.equityUsd)
    totalEquityUsd += eq
    if (eq > 0) totalPositiveEquityUsd += eq
  }

  const rows: AccountRailVenueRow[] = snapshots.map((snap) => {
    const equityUsd = safeNum(snap.equityUsd)
    const tradableCashUsd = Math.max(0, safeNum(snap.settledCashUsd))
    const unsettledCashUsd = Math.max(0, safeNum(snap.unsettledCashUsd))
    const usedMarginUsd = Math.max(0, safeNum(snap.usedMarginUsd))
    const maintenanceMarginUsd = Math.max(0, safeNum(snap.maintenanceMarginUsd))
    const notionalExposureUsd = Math.max(0, safeNum(snap.notionalExposureUsd))
    const marginHeadroomUsd = Math.max(0, equityUsd - maintenanceMarginUsd)
    const marginUtilizationPct =
      equityUsd > 0 ? clampPct((usedMarginUsd / equityUsd) * 100) : usedMarginUsd > 0 ? 100 : 0
    const liqPct =
      snap.nearestLiquidationDistancePct !== null && Number.isFinite(snap.nearestLiquidationDistancePct)
        ? snap.nearestLiquidationDistancePct
        : null
    const topConcPct =
      snap.topSymbolConcentrationPct !== null && Number.isFinite(snap.topSymbolConcentrationPct)
        ? clampPct(snap.topSymbolConcentrationPct)
        : null
    const stale = snap.stale === true
    const health = classifyHealth({
      stale,
      marginUtilizationPct,
      nearestLiquidationDistancePct: liqPct,
      topSymbolConcentrationPct: topConcPct,
    })
    const venueSharePct = totalPositiveEquityUsd > 0 && equityUsd > 0 ? (equityUsd / totalPositiveEquityUsd) * 100 : 0

    totalTradableCashUsd += tradableCashUsd
    totalUnsettledCashUsd += unsettledCashUsd
    totalMarginHeadroomUsd += marginHeadroomUsd
    totalUsedMarginUsd += usedMarginUsd
    totalNotionalExposureUsd += notionalExposureUsd
    if (liqPct !== null && (minLiquidationDistancePct === null || liqPct < minLiquidationDistancePct)) {
      minLiquidationDistancePct = liqPct
    }
    if (stale) staleCount += 1
    if (health === 'danger') dangerCount += 1
    else if (health === 'warn') warnCount += 1

    return {
      accountId: snap.accountId,
      label: snap.label,
      venue: snap.venue,
      currency: snap.currency,
      tradableCashUsd,
      unsettledCashUsd,
      equityUsd,
      marginHeadroomUsd,
      marginUtilizationPct,
      notionalExposureUsd,
      nearestLiquidationDistancePct: liqPct,
      topSymbolConcentrationPct: topConcPct,
      venueSharePct,
      stale,
      health,
    }
  })

  rows.sort((a, b) => {
    const hr = healthRank(a.health) - healthRank(b.health)
    if (hr !== 0) return hr
    const aLiq = a.nearestLiquidationDistancePct ?? Number.POSITIVE_INFINITY
    const bLiq = b.nearestLiquidationDistancePct ?? Number.POSITIVE_INFINITY
    if (aLiq !== bLiq) return aLiq - bLiq
    if (a.marginUtilizationPct !== b.marginUtilizationPct) return b.marginUtilizationPct - a.marginUtilizationPct
    return a.accountId.localeCompare(b.accountId)
  })

  const weightedMarginUtilizationPct =
    totalPositiveEquityUsd > 0
      ? clampPct((totalUsedMarginUsd / totalPositiveEquityUsd) * 100)
      : totalUsedMarginUsd > 0
        ? 100
        : 0

  return {
    totalEquityUsd,
    totalTradableCashUsd,
    totalUnsettledCashUsd,
    totalMarginHeadroomUsd,
    totalNotionalExposureUsd,
    weightedMarginUtilizationPct,
    minLiquidationDistancePct,
    staleCount,
    dangerCount,
    warnCount,
    rows,
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// Hierarchical 4-layer pre-trade mandate compliance & Aladdin-style What-If engine (#2041, #2626, #2039, #2042).
// Pure module: zero Node builtins, zero DOM, never mutates orders or ledger state during What-If evaluation.

export type MandateLayer = 'instrument' | 'strategy' | 'venue' | 'account'

export type MandateMetricKind =
  | 'net_exposure_usd'
  | 'gross_exposure_usd'
  | 'instrument_concentration_pct'
  | 'venue_concentration_pct'
  | 'intraday_drawdown_pct'
  | 'min_liquidation_distance_pct'
  | 'settled_cash_required_usd'

export type MandateSeverity = 'block' | 'review_required' | 'warn'
export type MandateCheckVerdict = 'pass' | 'warn' | 'review_required' | 'block' | 'unknown'
export type WhatIfOverallStatus =
  | 'pass'
  | 'warn'
  | 'review_required'
  | 'block'
  | 'stale'
  | 'unknown_data_blocked'

export interface MandateRule {
  readonly ruleId: string
  readonly layer: MandateLayer
  readonly scopeKey: string
  readonly metric: MandateMetricKind
  readonly limit: number
  readonly warnThresholdPct: number
  readonly severity: MandateSeverity
  readonly pendingRelaxedLimit?: number
  readonly cooldownUntilMs?: number
}

export interface StrategyPositionSnapshot {
  readonly accountId: string
  readonly strategyId: string
  readonly instrument: string
  readonly venueId: string
  readonly signedNotionalUsd: number
}

export interface PreTradeAccountSnapshot {
  readonly snapshotId: string
  readonly accountId: string
  readonly asOfMs: number
  readonly maxAgeMs: number
  readonly ruleVersion: number
  readonly totalEquityUsd: number | null
  readonly settledAvailableCashUsd: number | null
  readonly unsettledReceivableUsd: number
  readonly intradayDrawdownPct: number | null
  readonly liquidationDistancePct: number | null
  readonly positions: readonly StrategyPositionSnapshot[]
}

export interface PreTradeOrderDraft {
  readonly draftId: string
  readonly accountId: string
  readonly strategyId: string
  readonly instrument: string
  readonly venueId: string
  readonly side: 'buy' | 'sell'
  readonly quantity: number
  readonly markPriceUsd: number | null
  readonly requiredCashUsd: number | null
  readonly expectedRuleVersion: number
}

export interface MandateCheckResult {
  readonly ruleId: string
  readonly layer: MandateLayer
  readonly scopeKey: string
  readonly metric: MandateMetricKind
  readonly effectiveLimit: number
  readonly cooldownActive: boolean
  readonly before: number | null
  readonly projectedAfter: number | null
  readonly headroom: number | null
  readonly utilizationPct: number | null
  readonly verdict: MandateCheckVerdict
  readonly reason: string
}

export interface SelfOffsetWarning {
  readonly accountId: string
  readonly instrument: string
  readonly draftStrategyId: string
  readonly opposingStrategyId: string
  readonly opposingNotionalUsd: number
  readonly action: 'warn_only_no_auto_merge'
}

export interface MandateWhatIfResult {
  readonly draftId: string
  readonly snapshotId: string
  readonly ruleVersion: number
  readonly evaluatedAtMs: number
  readonly overallStatus: WhatIfOverallStatus
  readonly canExecute: boolean
  readonly allowFrontendBypass: false
  readonly staleReason: 'none' | 'snapshot_expired' | 'rule_version_mismatch'
  readonly checks: readonly MandateCheckResult[]
  readonly selfOffsetWarnings: readonly SelfOffsetWarning[]
  readonly unsettledCashExcludedUsd: number
}

const LAYER_ORDER: Readonly<Record<MandateLayer, number>> = {
  instrument: 0,
  strategy: 1,
  venue: 2,
  account: 3,
}

function ruleApplies(rule: MandateRule, draft: PreTradeOrderDraft): boolean {
  if (rule.layer === 'account') return rule.scopeKey === draft.accountId || rule.scopeKey === '*'
  if (rule.layer === 'strategy') return rule.scopeKey === draft.strategyId || rule.scopeKey === '*'
  if (rule.layer === 'instrument') return rule.scopeKey === draft.instrument || rule.scopeKey === '*'
  return rule.scopeKey === draft.venueId || rule.scopeKey === '*'
}

function effectiveRuleLimit(rule: MandateRule, nowMs: number): { readonly limit: number; readonly cooldownActive: boolean } {
  if (rule.pendingRelaxedLimit !== undefined && rule.cooldownUntilMs !== undefined) {
    if (nowMs < rule.cooldownUntilMs) {
      return { limit: rule.limit, cooldownActive: true }
    }
    return { limit: rule.pendingRelaxedLimit, cooldownActive: false }
  }
  return { limit: rule.limit, cooldownActive: false }
}

function filterPositionsForLayer(
  positions: readonly StrategyPositionSnapshot[],
  layer: MandateLayer,
  scopeKey: string,
): readonly StrategyPositionSnapshot[] {
  if (scopeKey === '*') return positions
  if (layer === 'account') return positions.filter((p) => p.accountId === scopeKey)
  if (layer === 'strategy') return positions.filter((p) => p.strategyId === scopeKey)
  if (layer === 'instrument') return positions.filter((p) => p.instrument === scopeKey)
  return positions.filter((p) => p.venueId === scopeKey)
}

function sumNet(positions: readonly StrategyPositionSnapshot[]): number {
  let total = 0
  for (const p of positions) total += p.signedNotionalUsd
  return Math.abs(total)
}

function sumGross(positions: readonly StrategyPositionSnapshot[]): number {
  let total = 0
  for (const p of positions) total += Math.abs(p.signedNotionalUsd)
  return total
}

function evaluateSingleRule(
  rule: MandateRule,
  draft: PreTradeOrderDraft,
  snapshot: PreTradeAccountSnapshot,
  nowMs: number,
): MandateCheckResult {
  const { limit, cooldownActive } = effectiveRuleLimit(rule, nowMs)
  const signedDelta = draft.markPriceUsd !== null ? (draft.side === 'buy' ? 1 : -1) * draft.quantity * draft.markPriceUsd : null

  const projectedPositions: readonly StrategyPositionSnapshot[] | null =
    signedDelta === null
      ? null
      : [
          ...snapshot.positions,
          {
            accountId: draft.accountId,
            strategyId: draft.strategyId,
            instrument: draft.instrument,
            venueId: draft.venueId,
            signedNotionalUsd: signedDelta,
          },
        ]

  let before: number | null = null
  let after: number | null = null
  let isFloor = false

  if (rule.metric === 'net_exposure_usd') {
    before = sumNet(filterPositionsForLayer(snapshot.positions, rule.layer, rule.scopeKey))
    after = projectedPositions !== null ? sumNet(filterPositionsForLayer(projectedPositions, rule.layer, rule.scopeKey)) : null
  } else if (rule.metric === 'gross_exposure_usd') {
    before = sumGross(filterPositionsForLayer(snapshot.positions, rule.layer, rule.scopeKey))
    after = projectedPositions !== null ? sumGross(filterPositionsForLayer(projectedPositions, rule.layer, rule.scopeKey)) : null
  } else if (rule.metric === 'instrument_concentration_pct') {
    if (snapshot.totalEquityUsd !== null && snapshot.totalEquityUsd > 0) {
      const preInst = sumNet(snapshot.positions.filter((p) => p.instrument === draft.instrument))
      before = (preInst / snapshot.totalEquityUsd) * 100
      if (projectedPositions !== null) {
        const postInst = sumNet(projectedPositions.filter((p) => p.instrument === draft.instrument))
        after = (postInst / snapshot.totalEquityUsd) * 100
      }
    }
  } else if (rule.metric === 'venue_concentration_pct') {
    if (snapshot.totalEquityUsd !== null && snapshot.totalEquityUsd > 0) {
      const preVenue = sumGross(snapshot.positions.filter((p) => p.venueId === draft.venueId))
      before = (preVenue / snapshot.totalEquityUsd) * 100
      if (projectedPositions !== null) {
        const postVenue = sumGross(projectedPositions.filter((p) => p.venueId === draft.venueId))
        after = (postVenue / snapshot.totalEquityUsd) * 100
      }
    }
  } else if (rule.metric === 'intraday_drawdown_pct') {
    before = snapshot.intradayDrawdownPct
    after = snapshot.intradayDrawdownPct
  } else if (rule.metric === 'min_liquidation_distance_pct') {
    isFloor = true
    before = snapshot.liquidationDistancePct
    after = snapshot.liquidationDistancePct
  } else if (rule.metric === 'settled_cash_required_usd') {
    // Strictly uses settledAvailableCashUsd (#2039); unsettledReceivableUsd is never tradable cash.
    if (snapshot.settledAvailableCashUsd !== null && draft.requiredCashUsd !== null) {
      before = 0
      after = draft.requiredCashUsd
      const cashLimit = Math.min(limit, snapshot.settledAvailableCashUsd)
      const headroom = cashLimit - after
      const util = cashLimit > 0 ? (after / cashLimit) * 100 : after > 0 ? 999 : 0
      const breached = after > cashLimit
      return {
        ruleId: rule.ruleId,
        layer: rule.layer,
        scopeKey: rule.scopeKey,
        metric: rule.metric,
        effectiveLimit: cashLimit,
        cooldownActive,
        before,
        projectedAfter: after,
        headroom,
        utilizationPct: util,
        verdict: breached ? rule.severity : util >= rule.warnThresholdPct ? 'warn' : 'pass',
        reason: breached
          ? `Required cash ${after} exceeds settled available cash ${cashLimit} (unsettled excluded)`
          : 'within_settled_cash_limit',
      }
    }
  }

  if (after === null) {
    return {
      ruleId: rule.ruleId,
      layer: rule.layer,
      scopeKey: rule.scopeKey,
      metric: rule.metric,
      effectiveLimit: limit,
      cooldownActive,
      before,
      projectedAfter: null,
      headroom: null,
      utilizationPct: null,
      verdict: 'unknown',
      reason: 'missing_price_equity_or_margin_input',
    }
  }

  if (isFloor) {
    const headroom = after - limit
    const breached = after < limit
    const util = after > 0 ? (limit / after) * 100 : 999
    const verdict: MandateCheckVerdict = breached ? rule.severity : util >= rule.warnThresholdPct ? 'warn' : 'pass'
    return {
      ruleId: rule.ruleId,
      layer: rule.layer,
      scopeKey: rule.scopeKey,
      metric: rule.metric,
      effectiveLimit: limit,
      cooldownActive,
      before,
      projectedAfter: after,
      headroom,
      utilizationPct: util,
      verdict,
      reason: breached
        ? `Liquidation distance ${after}% below floor ${limit}% at ${rule.layer}:${rule.scopeKey}`
        : 'above_liquidation_floor',
    }
  }

  const headroom = limit - after
  const util = limit > 0 ? (after / limit) * 100 : after > 0 ? 999 : 0
  const breached = after > limit
  const verdict: MandateCheckVerdict = breached ? rule.severity : util >= rule.warnThresholdPct ? 'warn' : 'pass'
  return {
    ruleId: rule.ruleId,
    layer: rule.layer,
    scopeKey: rule.scopeKey,
    metric: rule.metric,
    effectiveLimit: limit,
    cooldownActive,
    before,
    projectedAfter: after,
    headroom,
    utilizationPct: util,
    verdict,
    reason: breached
      ? `Projected ${rule.metric} (${after}) exceeds limit (${limit}) at ${rule.layer}:${rule.scopeKey}`
      : cooldownActive
        ? 'within_stricter_cooldown_limit'
        : 'within_mandate_limit',
  }
}

export function evaluatePreTradeMandateWhatIf(
  draft: PreTradeOrderDraft,
  snapshot: PreTradeAccountSnapshot,
  rules: readonly MandateRule[],
  nowMs: number,
): MandateWhatIfResult {
  const applicable = rules
    .filter((r) => ruleApplies(r, draft))
    .sort((a, b) => LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer] || a.ruleId.localeCompare(b.ruleId))

  const checks = applicable.map((rule) => evaluateSingleRule(rule, draft, snapshot, nowMs))

  // Sort utilization overview with highest utilization / unknown / breached surfaced first (#2041)
  const sortedChecks = [...checks].sort((a, b) => {
    const uA = a.utilizationPct ?? Number.POSITIVE_INFINITY
    const uB = b.utilizationPct ?? Number.POSITIVE_INFINITY
    if (uB !== uA) return uB - uA
    return LAYER_ORDER[a.layer] - LAYER_ORDER[b.layer]
  })

  // Detect cross-strategy self-offset on same account + instrument (#2041: alert only, never auto-merge)
  const draftSign = draft.side === 'buy' ? 1 : -1
  const selfOffsetWarnings: SelfOffsetWarning[] = []
  for (const pos of snapshot.positions) {
    if (pos.accountId !== draft.accountId || pos.instrument !== draft.instrument) continue
    if (pos.strategyId === draft.strategyId) continue
    if (pos.signedNotionalUsd * draftSign < 0) {
      selfOffsetWarnings.push({
        accountId: draft.accountId,
        instrument: draft.instrument,
        draftStrategyId: draft.strategyId,
        opposingStrategyId: pos.strategyId,
        opposingNotionalUsd: pos.signedNotionalUsd,
        action: 'warn_only_no_auto_merge',
      })
    }
  }

  let staleReason: 'none' | 'snapshot_expired' | 'rule_version_mismatch' = 'none'
  if (draft.expectedRuleVersion !== snapshot.ruleVersion) {
    staleReason = 'rule_version_mismatch'
  } else if (nowMs - snapshot.asOfMs > snapshot.maxAgeMs) {
    staleReason = 'snapshot_expired'
  }

  let overallStatus: WhatIfOverallStatus = 'pass'
  if (staleReason !== 'none') {
    overallStatus = 'stale'
  } else if (sortedChecks.some((c) => c.verdict === 'block')) {
    overallStatus = 'block'
  } else if (sortedChecks.some((c) => c.verdict === 'unknown')) {
    overallStatus = 'unknown_data_blocked'
  } else if (sortedChecks.some((c) => c.verdict === 'review_required')) {
    overallStatus = 'review_required'
  } else if (sortedChecks.some((c) => c.verdict === 'warn') || selfOffsetWarnings.length > 0) {
    overallStatus = 'warn'
  }

  const canExecute = overallStatus === 'pass' || overallStatus === 'warn'

  return {
    draftId: draft.draftId,
    snapshotId: snapshot.snapshotId,
    ruleVersion: snapshot.ruleVersion,
    evaluatedAtMs: nowMs,
    overallStatus,
    canExecute,
    allowFrontendBypass: false,
    staleReason,
    checks: sortedChecks,
    selfOffsetWarnings,
    unsettledCashExcludedUsd: snapshot.unsettledReceivableUsd,
  }
}

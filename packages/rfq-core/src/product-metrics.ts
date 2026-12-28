// SPDX-License-Identifier: AGPL-3.0-only
// Layered L3/L4 Product Quality & Multi-Benchmark TCA Cage Measurement Engine.
// Grounded in:
//   - Markov (2019): Multi-benchmark TCA cage (IS + price reversion + VWAP) and fat-tail statistics
//   - Neumeier et al. (2023): Non-execution opportunity cost tracking
//   - ISO/IEC 25010 & HEART (Oktarina et al. 2025): Quality in Use & retention guardrails
//   - Ray (2025): Cognitive workload (NASA-TLX), usability (SUS), and Agent trust calibration
// Strict invariant: unmeasured dimensions report status='unmeasured' and null values (never fake 0).

import type { RfqTcaReport } from './rfq-tca.ts'

export interface DistributionSummary {
  readonly status: 'measured' | 'unmeasured'
  readonly n: number
  readonly median: number | null
  readonly p25: number | null
  readonly p75: number | null
  readonly iqr: number | null
  readonly p90: number | null
  readonly p95: number | null
  readonly p99: number | null
  readonly mean: number | null
  readonly skewness: number | null
  readonly smallSampleWarning: boolean
}

function round4(x: number): number {
  return Math.round(x * 10000) / 10000
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 1) return sorted[0] ?? 0
  const idx = p * (sorted.length - 1)
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  const loVal = sorted[lo] ?? 0
  const hiVal = sorted[hi] ?? loVal
  if (lo === hi) return loVal
  return loVal + (hiVal - loVal) * (idx - lo)
}

/**
 * Computes robust non-Gaussian distribution statistics (median, IQR, p90/p95/p99, skewness).
 * Returns status='unmeasured' with null slots when no finite observations exist.
 */
export function computeDistributionSummary(
  values: readonly number[],
  smallSampleMin = 30,
): DistributionSummary {
  const finite = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  const n = finite.length
  if (n === 0) {
    return {
      status: 'unmeasured',
      n: 0,
      median: null,
      p25: null,
      p75: null,
      iqr: null,
      p90: null,
      p95: null,
      p99: null,
      mean: null,
      skewness: null,
      smallSampleWarning: true,
    }
  }

  const mean = finite.reduce((acc, v) => acc + v, 0) / n
  const p25 = quantile(finite, 0.25)
  const median = quantile(finite, 0.5)
  const p75 = quantile(finite, 0.75)
  const p90 = quantile(finite, 0.9)
  const p95 = quantile(finite, 0.95)
  const p99 = quantile(finite, 0.99)

  let skewness: number | null = null
  if (n >= 3) {
    let m2 = 0
    let m3 = 0
    for (const v of finite) {
      const d = v - mean
      m2 += d * d
      m3 += d * d * d
    }
    const variance = m2 / n
    if (variance > 0) {
      skewness = round4((m3 / n) / Math.pow(variance, 1.5))
    } else {
      skewness = 0
    }
  }

  return {
    status: 'measured',
    n,
    median: round4(median),
    p25: round4(p25),
    p75: round4(p75),
    iqr: round4(p75 - p25),
    p90: round4(p90),
    p95: round4(p95),
    p99: round4(p99),
    mean: round4(mean),
    skewness,
    smallSampleWarning: n < smallSampleMin,
  }
}

export interface TcaCageSample {
  readonly requestId: string
  readonly executed: boolean
  readonly implementationShortfallBps?: number | null
  readonly selectionCostBps?: number | null
  readonly priceReversionBps?: number | null
  readonly vwapDeviationBps?: number | null
  readonly nonExecutionOpportunityCostBps?: number | null
}

export interface TcaCageGuardrails {
  readonly smallSampleMin?: number
  readonly maxNonExecutionRate?: number
  readonly maxAdverseReversionBps?: number
  readonly fatTailRatioThreshold?: number
}

export type TcaCageWarningCode =
  | 'SMALL_SAMPLE_BIAS_WARNING'
  | 'HIGH_NON_EXECUTION_COST'
  | 'ADVERSE_REVERSION_ASYMMETRY'
  | 'FAT_TAIL_SKEW_ALERT'

export interface TcaCageWarning {
  readonly code: TcaCageWarningCode
  readonly detail: string
}

export interface MultiBenchmarkTcaCageReport {
  readonly totalRequests: number
  readonly executedCount: number
  readonly nonExecutedCount: number
  readonly nonExecutionRate: number | null
  readonly implementationShortfallBps: DistributionSummary
  readonly selectionCostBps: DistributionSummary
  readonly priceReversionBps: DistributionSummary
  readonly vwapDeviationBps: DistributionSummary
  readonly nonExecutionOpportunityCostBps: DistributionSummary
  readonly gamingWarnings: readonly TcaCageWarning[]
}

function parseOptionalBps(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

/**
 * Converts an RfqTcaReport from analyzeRfqTca() into a TcaCageSample row.
 */
export function rfqTcaReportToCageSample(
  report: RfqTcaReport,
  extras?: {
    readonly executed?: boolean
    readonly priceReversionBps?: number | null
    readonly vwapDeviationBps?: number | null
  },
): TcaCageSample {
  const executed =
    extras?.executed ??
    report.legs.some((leg) => Number(leg.confirmedFilledQty) > 0)
  return {
    requestId: report.requestId,
    executed,
    implementationShortfallBps: parseOptionalBps(report.implementationCost.bps),
    selectionCostBps: parseOptionalBps(report.selectionCost.bps),
    priceReversionBps: extras?.priceReversionBps ?? null,
    vwapDeviationBps: extras?.vwapDeviationBps ?? null,
    nonExecutionOpportunityCostBps: parseOptionalBps(report.unfilledOpportunityCost.bps),
  }
}

/**
 * Aggregates cohort-level multi-benchmark TCA metrics and flags single-metric gaming
 * asymmetries (implementation shortfall vs. post-trade reversion and non-execution cost).
 */
export function evaluateMultiBenchmarkTcaCage(
  samples: readonly TcaCageSample[],
  guardrails?: TcaCageGuardrails,
): MultiBenchmarkTcaCageReport {
  const smallSampleMin = guardrails?.smallSampleMin ?? 30
  const maxNonExecutionRate = guardrails?.maxNonExecutionRate ?? 0.25
  const maxAdverseReversionBps = guardrails?.maxAdverseReversionBps ?? 5
  const fatTailRatioThreshold = guardrails?.fatTailRatioThreshold ?? 3

  const totalRequests = samples.length
  const executedCount = samples.filter((s) => s.executed).length
  const nonExecutedCount = totalRequests - executedCount
  const nonExecutionRate =
    totalRequests > 0 ? round4(nonExecutedCount / totalRequests) : null

  const collect = (picker: (s: TcaCageSample) => number | null | undefined): number[] => {
    const out: number[] = []
    for (const s of samples) {
      const val = picker(s)
      if (val !== null && val !== undefined && Number.isFinite(val)) out.push(val)
    }
    return out
  }

  const implementationShortfallBps = computeDistributionSummary(
    collect((s) => s.implementationShortfallBps),
    smallSampleMin,
  )
  const selectionCostBps = computeDistributionSummary(
    collect((s) => s.selectionCostBps),
    smallSampleMin,
  )
  const priceReversionBps = computeDistributionSummary(
    collect((s) => s.priceReversionBps),
    smallSampleMin,
  )
  const vwapDeviationBps = computeDistributionSummary(
    collect((s) => s.vwapDeviationBps),
    smallSampleMin,
  )
  const nonExecutionOpportunityCostBps = computeDistributionSummary(
    collect((s) => s.nonExecutionOpportunityCostBps),
    smallSampleMin,
  )

  const gamingWarnings: TcaCageWarning[] = []
  if (totalRequests > 0 && totalRequests < smallSampleMin) {
    gamingWarnings.push({
      code: 'SMALL_SAMPLE_BIAS_WARNING',
      detail: `cohort n=${totalRequests} is below smallSampleMin=${smallSampleMin}; IS may reflect behavioral or momentum noise`,
    })
  }
  if (nonExecutionRate !== null && nonExecutionRate > maxNonExecutionRate) {
    gamingWarnings.push({
      code: 'HIGH_NON_EXECUTION_COST',
      detail: `nonExecutionRate=${nonExecutionRate} exceeds guardrail=${maxNonExecutionRate}; filled-only IS understates true cost`,
    })
  }
  if (
    implementationShortfallBps.median !== null &&
    priceReversionBps.median !== null &&
    implementationShortfallBps.median <= 0 &&
    priceReversionBps.median > maxAdverseReversionBps
  ) {
    gamingWarnings.push({
      code: 'ADVERSE_REVERSION_ASYMMETRY',
      detail: `median IS=${implementationShortfallBps.median} bps while median priceReversion=${priceReversionBps.median} bps exceeds ${maxAdverseReversionBps} bps`,
    })
  }
  if (
    implementationShortfallBps.n >= 10 &&
    implementationShortfallBps.median !== null &&
    implementationShortfallBps.p95 !== null
  ) {
    const baseline = Math.max(Math.abs(implementationShortfallBps.median), 1)
    if (implementationShortfallBps.p95 > baseline * fatTailRatioThreshold) {
      gamingWarnings.push({
        code: 'FAT_TAIL_SKEW_ALERT',
        detail: `IS p95=${implementationShortfallBps.p95} bps exceeds ${fatTailRatioThreshold}x baseline (${baseline} bps)`,
      })
    }
  }

  return {
    totalRequests,
    executedCount,
    nonExecutedCount,
    nonExecutionRate,
    implementationShortfallBps,
    selectionCostBps,
    priceReversionBps,
    vwapDeviationBps,
    nonExecutionOpportunityCostBps,
    gamingWarnings,
  }
}

export interface ProductQualityInput {
  readonly attemptedTasks?: number
  readonly completedTasks?: number
  readonly taskDurationsSec?: readonly number[]
  readonly submittedOrders?: number
  readonly riskBlockedOrders?: number
  readonly falseBlockRecoverySec?: readonly number[]
  readonly agentSuggestionsShown?: number
  readonly agentSuggestionsAccepted?: number
  readonly agentSuggestionsModifiedBeforeAccept?: number
  readonly agentAcceptedThenReversed?: number
  readonly susScores?: readonly number[]
  readonly nasaTlxScores?: readonly number[]
  readonly adoptionRate?: number | null
  readonly retentionRate?: number | null
  readonly retentionFloor?: number
}

export interface MeasuredScalar {
  readonly status: 'measured' | 'unmeasured'
  readonly value: number | null
}

export interface ProductQualityScorecard {
  readonly effectiveness: {
    readonly taskCompletionRate: MeasuredScalar
  }
  readonly efficiency: {
    readonly taskDurationSec: DistributionSummary
  }
  readonly freedomFromRisk: {
    readonly preTradeRiskBlockRate: MeasuredScalar
    readonly falseBlockRecoverySec: DistributionSummary
  }
  readonly agentTrustCalibration: {
    readonly acceptanceRate: MeasuredScalar
    readonly modificationRate: MeasuredScalar
    readonly postAcceptanceReversalRate: MeasuredScalar
    readonly overtrustAlert: boolean
  }
  readonly heart: {
    readonly happinessSus: DistributionSummary
    readonly cognitiveLoadNasaTlx: DistributionSummary
    readonly adoptionRate: MeasuredScalar
    readonly retentionRate: MeasuredScalar
    readonly retentionFloor: number
    readonly retentionTargetMet: boolean | null
  }
}

function measuredRatio(num: number | undefined, den: number | undefined): MeasuredScalar {
  if (num === undefined || den === undefined || den <= 0 || !Number.isFinite(num) || !Number.isFinite(den)) {
    return { status: 'unmeasured', value: null }
  }
  return { status: 'measured', value: round4(num / den) }
}

function measuredScalar(value: number | null | undefined): MeasuredScalar {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return { status: 'unmeasured', value: null }
  }
  return { status: 'measured', value: round4(value) }
}

/**
 * Evaluates L3/L4 Quality-in-Use, HEART, and Agent Trust Calibration without fabricating
 * defaults for unmeasured dimensions.
 */
export function evaluateProductQualityScorecard(
  input: ProductQualityInput,
): ProductQualityScorecard {
  const retentionFloor = input.retentionFloor ?? 0.7
  const acceptanceRate = measuredRatio(input.agentSuggestionsAccepted, input.agentSuggestionsShown)
  const modificationRate = measuredRatio(
    input.agentSuggestionsModifiedBeforeAccept,
    input.agentSuggestionsAccepted,
  )
  const postAcceptanceReversalRate = measuredRatio(
    input.agentAcceptedThenReversed,
    input.agentSuggestionsAccepted,
  )
  const acceptedN = input.agentSuggestionsAccepted ?? 0
  const overtrustAlert =
    acceptedN >= 10 &&
    acceptanceRate.value !== null &&
    postAcceptanceReversalRate.value !== null &&
    acceptanceRate.value >= 0.7 &&
    postAcceptanceReversalRate.value > 0.15

  const retention = measuredScalar(input.retentionRate)

  return {
    effectiveness: {
      taskCompletionRate: measuredRatio(input.completedTasks, input.attemptedTasks),
    },
    efficiency: {
      taskDurationSec: computeDistributionSummary(input.taskDurationsSec ?? [], 10),
    },
    freedomFromRisk: {
      preTradeRiskBlockRate: measuredRatio(input.riskBlockedOrders, input.submittedOrders),
      falseBlockRecoverySec: computeDistributionSummary(input.falseBlockRecoverySec ?? [], 5),
    },
    agentTrustCalibration: {
      acceptanceRate,
      modificationRate,
      postAcceptanceReversalRate,
      overtrustAlert,
    },
    heart: {
      happinessSus: computeDistributionSummary(input.susScores ?? [], 10),
      cognitiveLoadNasaTlx: computeDistributionSummary(input.nasaTlxScores ?? [], 10),
      adoptionRate: measuredScalar(input.adoptionRate),
      retentionRate: retention,
      retentionFloor,
      retentionTargetMet: retention.value === null ? null : retention.value >= retentionFloor,
    },
  }
}

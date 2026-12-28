// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import {
  computeDistributionSummary,
  evaluateMultiBenchmarkTcaCage,
  evaluateProductQualityScorecard,
} from './product-metrics.ts'

describe('L3/L4 multi-benchmark TCA cage and product quality metrics', () => {
  it('returns unmeasured status instead of fake zeros on empty inputs', () => {
    const empty = computeDistributionSummary([])
    expect(empty.status).toBe('unmeasured')
    expect(empty.median).toBeNull()
    expect(empty.p95).toBeNull()

    const card = evaluateProductQualityScorecard({})
    expect(card.effectiveness.taskCompletionRate.status).toBe('unmeasured')
    expect(card.heart.retentionRate.status).toBe('unmeasured')
    expect(card.heart.retentionTargetMet).toBeNull()
    expect(card.agentTrustCalibration.overtrustAlert).toBe(false)
  })

  it('computes fat-tail quantiles and detects multi-benchmark TCA gaming warnings', () => {
    const samples = [
      ...Array.from({ length: 12 }, (_, i) => ({
        requestId: `exec-${i}`,
        executed: true,
        implementationShortfallBps: i === 11 ? 45 : -1,
        selectionCostBps: 0.5,
        priceReversionBps: 8.5,
        vwapDeviationBps: 2.0,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        requestId: `miss-${i}`,
        executed: false,
        nonExecutionOpportunityCostBps: 14.0,
      })),
    ]

    const cage = evaluateMultiBenchmarkTcaCage(samples)
    expect(cage.totalRequests).toBe(18)
    expect(cage.executedCount).toBe(12)
    expect(cage.nonExecutedCount).toBe(6)
    expect(cage.nonExecutionRate).toBeCloseTo(0.3333, 4)
    expect(cage.implementationShortfallBps.median).toBe(-1)
    expect(cage.implementationShortfallBps.p95).toBeGreaterThan(10)

    const codes = new Set(cage.gamingWarnings.map((w) => w.code))
    expect(codes.has('SMALL_SAMPLE_BIAS_WARNING')).toBe(true)
    expect(codes.has('HIGH_NON_EXECUTION_COST')).toBe(true)
    expect(codes.has('ADVERSE_REVERSION_ASYMMETRY')).toBe(true)
    expect(codes.has('FAT_TAIL_SKEW_ALERT')).toBe(true)
  })

  it('evaluates Quality-in-Use, HEART retention floor, and Agent overtrust alert', () => {
    const card = evaluateProductQualityScorecard({
      attemptedTasks: 20,
      completedTasks: 18,
      taskDurationsSec: [12, 14, 15, 18, 22, 25, 30, 35, 42, 60],
      submittedOrders: 50,
      riskBlockedOrders: 3,
      falseBlockRecoverySec: [4, 6, 8],
      agentSuggestionsShown: 20,
      agentSuggestionsAccepted: 16,
      agentSuggestionsModifiedBeforeAccept: 2,
      agentAcceptedThenReversed: 4,
      susScores: [78, 82, 85],
      nasaTlxScores: [28, 32, 35],
      adoptionRate: 0.64,
      retentionRate: 0.68,
      retentionFloor: 0.7,
    })

    expect(card.effectiveness.taskCompletionRate.value).toBe(0.9)
    expect(card.efficiency.taskDurationSec.median).toBe(23.5)
    expect(card.freedomFromRisk.preTradeRiskBlockRate.value).toBe(0.06)
    expect(card.agentTrustCalibration.acceptanceRate.value).toBe(0.8)
    expect(card.agentTrustCalibration.postAcceptanceReversalRate.value).toBe(0.25)
    expect(card.agentTrustCalibration.overtrustAlert).toBe(true)
    expect(card.heart.retentionTargetMet).toBe(false)
  })
})

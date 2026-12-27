// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  evaluatePreTradeMandateWhatIf,
  type MandateRule,
  type PreTradeAccountSnapshot,
  type PreTradeOrderDraft,
} from './index.ts'

describe('4-layer pre-trade mandate compliance & Aladdin-style What-If (#2041, #2626, #2039)', () => {
  const baseSnapshot: PreTradeAccountSnapshot = {
    snapshotId: 'snap-1',
    accountId: 'acc-1',
    asOfMs: 10_000,
    maxAgeMs: 5_000,
    ruleVersion: 3,
    totalEquityUsd: 1_000_000,
    settledAvailableCashUsd: 200_000,
    unsettledReceivableUsd: 500_000,
    intradayDrawdownPct: 1.5,
    liquidationDistancePct: 22,
    positions: [
      {
        accountId: 'acc-1',
        strategyId: 'strat-alpha',
        instrument: 'BTC-USD',
        venueId: 'sim-lp-a',
        signedNotionalUsd: 250_000,
      },
    ],
  }

  const baseRules: readonly MandateRule[] = [
    {
      ruleId: 'r-inst-conc',
      layer: 'instrument',
      scopeKey: 'BTC-USD',
      metric: 'instrument_concentration_pct',
      limit: 35,
      warnThresholdPct: 80,
      severity: 'block',
    },
    {
      ruleId: 'r-strat-net',
      layer: 'strategy',
      scopeKey: 'strat-alpha',
      metric: 'net_exposure_usd',
      limit: 300_000,
      warnThresholdPct: 85,
      severity: 'block',
      pendingRelaxedLimit: 500_000,
      cooldownUntilMs: 20_000,
    },
    {
      ruleId: 'r-settled-cash',
      layer: 'account',
      scopeKey: 'acc-1',
      metric: 'settled_cash_required_usd',
      limit: 500_000,
      warnThresholdPct: 80,
      severity: 'block',
    },
  ]

  const compliantDraft: PreTradeOrderDraft = {
    draftId: 'd-ok',
    accountId: 'acc-1',
    strategyId: 'strat-alpha',
    instrument: 'BTC-USD',
    venueId: 'sim-lp-a',
    side: 'buy',
    quantity: 0.4,
    markPriceUsd: 100_000,
    requiredCashUsd: 40_000,
    expectedRuleVersion: 3,
  }

  it('passes compliant draft and enforces stricter limit during relaxation cooldown', () => {
    const res = evaluatePreTradeMandateWhatIf(compliantDraft, baseSnapshot, baseRules, 12_000)
    expect(res.overallStatus === 'pass' || res.overallStatus === 'warn').toBe(true)
    expect(res.canExecute).toBe(true)
    expect(res.allowFrontendBypass).toBe(false)
    expect(res.unsettledCashExcludedUsd).toBe(500_000)

    // Draft of 100k exceeds cooldown-protected strategy limit 300k (250k + 100k = 350k > 300k)
    const duringCooldown = evaluatePreTradeMandateWhatIf(
      { ...compliantDraft, draftId: 'd-cool', quantity: 1, requiredCashUsd: 100_000 },
      baseSnapshot,
      baseRules,
      12_000,
    )
    expect(duringCooldown.overallStatus).toBe('block')
    expect(duringCooldown.canExecute).toBe(false)
    const stratCheck = duringCooldown.checks.find((c) => c.ruleId === 'r-strat-net')
    expect(stratCheck?.cooldownActive).toBe(true)
    expect(stratCheck?.effectiveLimit).toBe(300_000)
  })

  it('blocks excess concentration, missing price (unknown), expired snapshot (stale), and unsettled cash misuse', () => {
    // 1. Concentration block: 250k + 150k = 400k / 1M = 40% > 35%
    const conc = evaluatePreTradeMandateWhatIf(
      { ...compliantDraft, draftId: 'd-conc', quantity: 1.5, requiredCashUsd: 150_000 },
      baseSnapshot,
      baseRules,
      12_000,
    )
    expect(conc.overallStatus).toBe('block')
    expect(conc.checks.find((c) => c.ruleId === 'r-inst-conc')?.verdict).toBe('block')

    // 2. Missing price -> unknown_data_blocked
    const missingPx = evaluatePreTradeMandateWhatIf(
      { ...compliantDraft, draftId: 'd-unk', markPriceUsd: null },
      baseSnapshot,
      baseRules,
      12_000,
    )
    expect(missingPx.overallStatus).toBe('unknown_data_blocked')
    expect(missingPx.canExecute).toBe(false)

    // 3. Stale snapshot (16000 - 10000 = 6000 > 5000)
    const stale = evaluatePreTradeMandateWhatIf(compliantDraft, baseSnapshot, baseRules, 16_000)
    expect(stale.overallStatus).toBe('stale')
    expect(stale.staleReason).toBe('snapshot_expired')
    expect(stale.canExecute).toBe(false)

    // 4. Unsettled cash cannot be spent: required 250k > settled 200k even though unsettled = 500k
    const cashBlock = evaluatePreTradeMandateWhatIf(
      { ...compliantDraft, draftId: 'd-cash', instrument: 'ETH-USD', requiredCashUsd: 250_000 },
      baseSnapshot,
      baseRules,
      12_000,
    )
    expect(cashBlock.overallStatus).toBe('block')
    expect(cashBlock.checks.find((c) => c.ruleId === 'r-settled-cash')?.verdict).toBe('block')
  })

  it('emits self_offset_warning when opposing strategy trades opposite direction on same account+instrument', () => {
    const opposingDraft: PreTradeOrderDraft = {
      ...compliantDraft,
      draftId: 'd-offset',
      strategyId: 'strat-beta',
      side: 'sell',
      quantity: 0.5,
      requiredCashUsd: 50_000,
    }
    const res = evaluatePreTradeMandateWhatIf(opposingDraft, baseSnapshot, baseRules, 12_000)
    expect(res.selfOffsetWarnings).toHaveLength(1)
    expect(res.selfOffsetWarnings[0]?.opposingStrategyId).toBe('strat-alpha')
    expect(res.selfOffsetWarnings[0]?.action).toBe('warn_only_no_auto_merge')
  })
})

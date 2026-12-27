// SPDX-License-Identifier: AGPL-3.0-only
// Pure DOM-free view-model builders for institutional RFQ, options chain, P&L attribution,
// settlement/credit exposure, and extended OTC asset UI components (#2025, #2030, #2039, #2043, #2448, #2450).

import type { OptionPnlAttribution, OptionRight } from '@katanaview/options'
import {
  evaluateExtendedAssetRfqGate,
  evaluateOtcLoanOrRepo,
  evaluatePredictionQuote,
  priceOtcForward,
  settlePredictionPosition,
  summarizeCounterpartyCredit,
  toLedgerCashflowEntries,
  type CounterpartyCreditExposure,
  type ExtendedAssetGateDecision,
  type OtcForwardBooking,
  type OtcForwardValuation,
  type OtcLoanOrRepoBooking,
  type OtcLoanOrRepoValuation,
  type PredictionEventQuote,
  type PredictionPositionInput,
  type PredictionQuoteEvaluation,
  type PredictionSettlementValuation,
  type RfqAllocationResult,
  type RfqLedgerCashflowProjection,
  type RfqProductKind,
  type RfqProviderCapabilities,
  type SettlementRecord,
} from '@katanaview/rfq-core'

export interface OptionChainQuoteRow {
  readonly instrumentId: string
  readonly expiryDays: number
  readonly expiryMs: number
  readonly strike: number
  readonly right: OptionRight
  readonly forward: number
  readonly impliedVol: number
  readonly markPriceUsd: number
  readonly markPriceCoin: number
  readonly delta: number
  readonly gamma: number
  readonly vega: number
  readonly theta: number
  readonly vanna: number
  readonly volga: number
  readonly charm: number
}

export interface OptionChainStrikePair {
  readonly strike: number
  readonly logMoneynessPct: number
  readonly isAtm: boolean
  readonly call: OptionChainQuoteRow | null
  readonly put: OptionChainQuoteRow | null
}

export interface OptionChainGroupedView {
  readonly expiries: readonly number[]
  readonly activeExpiryDays: number | null
  readonly atmStrike: number | null
  readonly pairs: readonly OptionChainStrikePair[]
}

export function groupOptionChainByStrike(
  rows: readonly OptionChainQuoteRow[],
  forward: number,
  selectedExpiryDays?: number | null,
): OptionChainGroupedView {
  const expirySet = new Set<number>()
  for (const row of rows) expirySet.add(row.expiryDays)
  const expiries = [...expirySet].sort((a, b) => a - b)
  if (expiries.length === 0) {
    return { expiries: [], activeExpiryDays: null, atmStrike: null, pairs: [] }
  }
  const activeExpiryDays =
    selectedExpiryDays !== undefined && selectedExpiryDays !== null && expirySet.has(selectedExpiryDays)
      ? selectedExpiryDays
      : (expiries[0] ?? null)

  const filtered = rows.filter((r) => r.expiryDays === activeExpiryDays)
  const byStrike = new Map<number, { call: OptionChainQuoteRow | null; put: OptionChainQuoteRow | null }>()
  for (const row of filtered) {
    const slot = byStrike.get(row.strike) ?? { call: null, put: null }
    if (row.right === 'call') slot.call = row
    else slot.put = row
    byStrike.set(row.strike, slot)
  }
  const strikes = [...byStrike.keys()].sort((a, b) => a - b)
  let atmStrike: number | null = null
  let minDist = Number.POSITIVE_INFINITY
  for (const k of strikes) {
    const dist = Math.abs(k - forward)
    if (dist < minDist) {
      minDist = dist
      atmStrike = k
    }
  }
  const pairs: OptionChainStrikePair[] = strikes.map((strike) => {
    const slot = byStrike.get(strike) ?? { call: null, put: null }
    const logMoneynessPct = forward > 0 && strike > 0 ? Math.log(strike / forward) * 100 : 0
    return {
      strike,
      logMoneynessPct,
      isAtm: strike === atmStrike,
      call: slot.call,
      put: slot.put,
    }
  })
  return { expiries, activeExpiryDays, atmStrike, pairs }
}

export interface PnlAttributionSummary {
  readonly actualPnlUsd: number
  readonly explainedPnlUsd: number
  readonly residualPnlUsd: number
  readonly residualSharePct: number
  readonly highResidualWarning: boolean
  readonly dominantDriver: string
  readonly buckets: readonly {
    readonly key: string
    readonly label: string
    readonly value: number
  }[]
}

export function summarizePnlAttribution(attribution: OptionPnlAttribution): PnlAttributionSummary {
  const buckets = [
    { key: 'delta', label: 'Delta', value: attribution.deltaPnlUsd },
    { key: 'gamma', label: 'Gamma', value: attribution.gammaPnlUsd },
    { key: 'vega', label: 'Vega', value: attribution.vegaPnlUsd },
    { key: 'theta', label: 'Theta', value: attribution.thetaPnlUsd },
    { key: 'vanna', label: 'Vanna', value: attribution.vannaPnlUsd },
    { key: 'volga', label: 'Volga', value: attribution.volgaPnlUsd },
    { key: 'charm', label: 'Charm', value: attribution.charmPnlUsd },
    { key: 'residual', label: 'Unexplained Residual', value: attribution.residualPnlUsd },
  ]
  const denom = Math.max(Math.abs(attribution.actualPnlUsd), 1e-6)
  const residualSharePct = (Math.abs(attribution.residualPnlUsd) / denom) * 100
  let dominantDriver = 'Delta'
  let maxAbs = -1
  for (const b of buckets) {
    if (Math.abs(b.value) > maxAbs) {
      maxAbs = Math.abs(b.value)
      dominantDriver = b.label
    }
  }
  return {
    actualPnlUsd: attribution.actualPnlUsd,
    explainedPnlUsd: attribution.explainedPnlUsd,
    residualPnlUsd: attribution.residualPnlUsd,
    residualSharePct,
    highResidualWarning: Math.abs(attribution.actualPnlUsd) >= 1 && residualSharePct > 10,
    dominantDriver,
    buckets,
  }
}

export interface SettlementCreditSummary {
  readonly exposures: readonly CounterpartyCreditExposure[]
  readonly cashflows: readonly RfqLedgerCashflowProjection[]
  readonly openSettlementCount: number
  readonly disputedCount: number
  readonly totalUnattributedSlices: number
  readonly hasUnattributedResidual: boolean
}

export function buildSettlementCreditSummary(input: {
  readonly settlements: readonly SettlementRecord[]
  readonly allocations?: readonly RfqAllocationResult[]
  readonly creditExposures?: readonly CounterpartyCreditExposure[]
  readonly cashflowProjections?: readonly RfqLedgerCashflowProjection[]
}): SettlementCreditSummary {
  const exposures = input.creditExposures ?? summarizeCounterpartyCredit(input.settlements)
  const cashflows = input.cashflowProjections ?? toLedgerCashflowEntries(input.settlements)
  const openSettlementCount = exposures.reduce((acc, e) => acc + e.openSettlementCount, 0)
  const disputedCount = exposures.reduce((acc, e) => acc + e.disputedCount, 0)
  const allocations = input.allocations ?? []
  const totalUnattributedSlices = allocations.reduce((acc, a) => acc + a.unattributedSlices.length, 0)
  const hasUnattributedResidual = allocations.some((a) => a.hasUnattributedResidual)
  return {
    exposures,
    cashflows,
    openSettlementCount,
    disputedCount,
    totalUnattributedSlices,
    hasUnattributedResidual,
  }
}

export interface EvaluatedLoanOrRepoRow {
  readonly booking: OtcLoanOrRepoBooking
  readonly valuation: OtcLoanOrRepoValuation | null
  readonly error: string | null
}

export interface EvaluatedForwardRow {
  readonly booking: OtcForwardBooking
  readonly valuation: OtcForwardValuation | null
  readonly error: string | null
}

export interface EvaluatedPredictionQuoteRow {
  readonly quote: PredictionEventQuote
  readonly evaluation: PredictionQuoteEvaluation | null
  readonly error: string | null
}

export interface EvaluatedPredictionPositionRow {
  readonly position: PredictionPositionInput
  readonly settlement: PredictionSettlementValuation | null
  readonly error: string | null
}

export interface ExtendedOtcBookView {
  readonly gates: Readonly<Record<'loan' | 'repo' | 'forward' | 'prediction_market', ExtendedAssetGateDecision | null>>
  readonly loansAndRepos: readonly EvaluatedLoanOrRepoRow[]
  readonly forwards: readonly EvaluatedForwardRow[]
  readonly predictionQuotes: readonly EvaluatedPredictionQuoteRow[]
  readonly predictionPositions: readonly EvaluatedPredictionPositionRow[]
}

const EXTENDED_PRODUCTS = ['loan', 'repo', 'forward', 'prediction_market'] as const

export function evaluateExtendedOtcBook(input: {
  readonly capabilities?: RfqProviderCapabilities | null
  readonly loansAndRepos?: readonly OtcLoanOrRepoBooking[]
  readonly forwards?: readonly OtcForwardBooking[]
  readonly predictionQuotes?: readonly PredictionEventQuote[]
  readonly predictionPositions?: readonly PredictionPositionInput[]
  readonly asOfMs: number
}): ExtendedOtcBookView {
  const gateFor = (product: RfqProductKind): ExtendedAssetGateDecision | null =>
    input.capabilities ? evaluateExtendedAssetRfqGate(input.capabilities, product) : null

  const gates = {
    loan: gateFor(EXTENDED_PRODUCTS[0]),
    repo: gateFor(EXTENDED_PRODUCTS[1]),
    forward: gateFor(EXTENDED_PRODUCTS[2]),
    prediction_market: gateFor(EXTENDED_PRODUCTS[3]),
  }

  const loansAndRepos: EvaluatedLoanOrRepoRow[] = (input.loansAndRepos ?? []).map((booking) => {
    const res = evaluateOtcLoanOrRepo(booking)
    return res.ok
      ? { booking, valuation: res.value, error: null }
      : { booking, valuation: null, error: res.error.message }
  })

  const forwards: EvaluatedForwardRow[] = (input.forwards ?? []).map((booking) => {
    const res = priceOtcForward(booking)
    return res.ok
      ? { booking, valuation: res.value, error: null }
      : { booking, valuation: null, error: res.error.message }
  })

  const predictionQuotes: EvaluatedPredictionQuoteRow[] = (input.predictionQuotes ?? []).map((quote) => {
    const res = evaluatePredictionQuote(quote, input.asOfMs)
    return res.ok
      ? { quote, evaluation: res.value, error: null }
      : { quote, evaluation: null, error: res.error.message }
  })

  const predictionPositions: EvaluatedPredictionPositionRow[] = (input.predictionPositions ?? []).map((position) => {
    const res = settlePredictionPosition(position)
    return res.ok
      ? { position, settlement: res.value, error: null }
      : { position, settlement: null, error: res.error.message }
  })

  return { gates, loansAndRepos, forwards, predictionQuotes, predictionPositions }
}

export function formatSignedUsd(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return 'n/a'
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toFixed(digits)} USD`
}

export function formatFixedOrDash(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value.toFixed(digits)
}

// SPDX-License-Identifier: AGPL-3.0-only
// Native KatanaUI extended OTC book card for Loans, Repos, Forwards/NDFs, and Prediction Markets
// (#2043, #2039, #2031, Talos RFQ Platform T10/T13).
// Fail-closed capability badges and strictly non-custodial read-only valuations.

import '../../../styles/rfq-quant.css'
import { Meter } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactElement } from 'react'
import type {
  OtcCollateralHealth,
  OtcForwardBooking,
  OtcLoanOrRepoBooking,
  PredictionEventQuote,
  PredictionPositionInput,
  RfqProviderCapabilities,
} from '@katanaview/rfq-core'
import { Led } from '../../../ui/Led'
import { Segmented } from '../../../ui/Segmented'
import { evaluateExtendedOtcBook } from './state/rfq-component-models.ts'

export interface RfqExtendedOtcBookCardProps {
  readonly capabilities?: RfqProviderCapabilities | null
  readonly loansAndRepos?: readonly OtcLoanOrRepoBooking[]
  readonly forwards?: readonly OtcForwardBooking[]
  readonly predictionQuotes?: readonly PredictionEventQuote[]
  readonly predictionPositions?: readonly PredictionPositionInput[]
  readonly asOfMs: number
}

type ExtendedOtcTab = 'credit' | 'forwards' | 'prediction'

function healthTone(health: OtcCollateralHealth): 'ok' | 'warn' | 'danger' {
  if (health === 'liquidation_breach') return 'danger'
  if (health === 'margin_call' || health === 'uncollateralized') return 'warn'
  return 'ok'
}

function ltvPct(raw: string | null): number {
  if (!raw) return 0
  const n = Number(raw)
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n * 100)) : 0
}

export function RfqExtendedOtcBookCard({
  capabilities = null,
  loansAndRepos = [],
  forwards = [],
  predictionQuotes = [],
  predictionPositions = [],
  asOfMs,
}: RfqExtendedOtcBookCardProps): ReactElement | null {
  const { t } = useLingui()
  const [tab, setTab] = useState<ExtendedOtcTab>('credit')

  const view = useMemo(
    () =>
      evaluateExtendedOtcBook({
        capabilities,
        loansAndRepos,
        forwards,
        predictionQuotes,
        predictionPositions,
        asOfMs,
      }),
    [capabilities, loansAndRepos, forwards, predictionQuotes, predictionPositions, asOfMs],
  )

  if (
    loansAndRepos.length === 0 &&
    forwards.length === 0 &&
    predictionQuotes.length === 0 &&
    predictionPositions.length === 0
  ) {
    return null
  }

  const tabOptions: readonly (readonly [ExtendedOtcTab, string])[] = [
    ['credit', t`Loans & Repos (${loansAndRepos.length})`],
    ['forwards', t`Forwards / NDF (${forwards.length})`],
    ['prediction', t`Prediction (${predictionQuotes.length + predictionPositions.length})`],
  ]

  const activeGate =
    tab === 'credit'
      ? (view.gates.loan ?? view.gates.repo)
      : tab === 'forwards'
        ? view.gates.forward
        : view.gates.prediction_market

  return (
    <section className="kc-rfq-viz-panel" aria-label={t`Extended OTC Assets (Read-Only)`}>
      <header className="kc-rfq-viz-head">
        <span className="kc-rfq-viz-title">
          <Led
            state={activeGate && !activeGate.allowed ? 'warn' : 'ok'}
            label={t`Extended OTC capability status`}
          />
          <strong>{t`Extended OTC Book (Loans · Repos · Forwards · Events)`}</strong>
        </span>
        <div className="kc-rfq-viz-controls">
          <Segmented
            size="sm"
            label={t`Extended OTC asset class`}
            value={tab}
            options={tabOptions}
            onValue={(v) => setTab(v as ExtendedOtcTab)}
          />
        </div>
      </header>

      {activeGate && !activeGate.allowed && (
        <p className="kc-rfq-viz-warn" role="status">
          {t`Fail-closed gate (${activeGate.product}: ${activeGate.status}): ${activeGate.reason}`}
        </p>
      )}

      {tab === 'credit' && (
        <div className="kc-rfq-table-wrap">
          <table className="kc-rfq-data-table">
            <thead>
              <tr>
                <th>{t`Booking`}</th>
                <th>{t`Type`}</th>
                <th>{t`Counterparty`}</th>
                <th>{t`Principal`}</th>
                <th>{t`Accrued (ACT/365)`}</th>
                <th>{t`Total Obligation`}</th>
                <th>{t`LTV`}</th>
                <th>{t`Health`}</th>
              </tr>
            </thead>
            <tbody>
              {view.loansAndRepos.map(({ booking, valuation, error }) => (
                <tr
                  key={booking.bookingId}
                  data-flag={valuation?.healthStatus === 'liquidation_breach' ? 'arb' : undefined}
                >
                  <td>{booking.bookingId}</td>
                  <td>
                    {booking.kind}/{booking.termKind}
                  </td>
                  <td>{booking.counterpartyId}</td>
                  <td>
                    {booking.principalAmount} {booking.principalCurrency}
                  </td>
                  <td>{valuation ? valuation.accruedInterest : (error ?? 'n/a')}</td>
                  <td>{valuation ? valuation.totalObligation : 'n/a'}</td>
                  <td>
                    {valuation?.currentLtv ? (
                      <div className="kc-rfq-ltv-cell">
                        <span>{ltvPct(valuation.currentLtv).toFixed(1)}%</span>
                        <Meter
                          value={ltvPct(valuation.currentLtv)}
                          tone={healthTone(valuation.healthStatus)}
                          label={t`Collateral LTV`}
                        />
                      </div>
                    ) : (
                      t`uncollateralized`
                    )}
                  </td>
                  <td>{valuation ? valuation.healthStatus : t`invalid`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'forwards' && (
        <div className="kc-rfq-table-wrap">
          <table className="kc-rfq-data-table">
            <thead>
              <tr>
                <th>{t`Booking`}</th>
                <th>{t`Instrument`}</th>
                <th>{t`Mode`}</th>
                <th>{t`Spot`}</th>
                <th>{t`Implied Fwd`}</th>
                <th>{t`Basis`}</th>
                <th>{t`Carry (bps/yr)`}</th>
                <th>{t`MTM (USD)`}</th>
              </tr>
            </thead>
            <tbody>
              {view.forwards.map(({ booking, valuation, error }) => (
                <tr key={booking.bookingId}>
                  <td>{booking.bookingId}</td>
                  <td>{booking.instrument}</td>
                  <td>{booking.pricingMode}</td>
                  <td>{booking.spotPrice}</td>
                  <td>{valuation ? valuation.impliedForwardPrice : (error ?? 'n/a')}</td>
                  <td>{valuation ? valuation.basis : 'n/a'}</td>
                  <td>{valuation ? valuation.annualizedCarryBps : 'n/a'}</td>
                  <td>{valuation?.markToMarketUsd ?? t`n/a`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'prediction' && (
        <div className="kc-rfq-viz-block">
          {view.predictionQuotes.length > 0 && (
            <div className="kc-rfq-table-wrap">
              <table className="kc-rfq-data-table">
                <thead>
                  <tr>
                    <th>{t`Event`}</th>
                    <th>{t`YES / NO`}</th>
                    <th>{t`Fair YES %`}</th>
                    <th>{t`Overround (bps)`}</th>
                    <th>{t`Resolution`}</th>
                    <th>{t`Gate`}</th>
                  </tr>
                </thead>
                <tbody>
                  {view.predictionQuotes.map(({ quote, evaluation, error }) => (
                    <tr
                      key={quote.quoteId}
                      data-flag={evaluation && !evaluation.executable ? 'arb' : undefined}
                    >
                      <td title={quote.marketQuestion}>{quote.eventId}</td>
                      <td>
                        {quote.yesPrice} / {quote.noPrice}
                      </td>
                      <td>
                        {evaluation ? `${(Number(evaluation.fairYesProbability) * 100).toFixed(1)}%` : (error ?? 'n/a')}
                      </td>
                      <td>{evaluation ? evaluation.overroundBps : 'n/a'}</td>
                      <td>{quote.resolutionStatus}</td>
                      <td>{evaluation ? (evaluation.executable ? t`executable` : evaluation.blockReason) : t`invalid`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {view.predictionPositions.length > 0 && (
            <div className="kc-rfq-table-wrap">
              <table className="kc-rfq-data-table">
                <thead>
                  <tr>
                    <th>{t`Event`}</th>
                    <th>{t`Side`}</th>
                    <th>{t`Cost Basis`}</th>
                    <th>{t`Max Payout`}</th>
                    <th>{t`State`}</th>
                    <th>{t`Realized P&L`}</th>
                  </tr>
                </thead>
                <tbody>
                  {view.predictionPositions.map(({ position, settlement, error }, idx) => (
                    <tr key={`${position.eventId}:${position.outcomeSide}:${idx}`}>
                      <td>{position.eventId}</td>
                      <td>{position.outcomeSide.toUpperCase()}</td>
                      <td>{settlement ? settlement.costBasisUsd : (error ?? 'n/a')}</td>
                      <td>{settlement ? settlement.maxPayoutUsd : 'n/a'}</td>
                      <td>{settlement ? settlement.settlementState : t`invalid`}</td>
                      <td>{settlement?.realizedPnlUsd ?? t`unresolved`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <footer className="kc-rfq-viz-foot">
        <span>{t`Non-custodial valuation only · read_only_no_transfer`}</span>
        <span>{t`Discrete OTC RFQ contracts isolated from continuous exchange L2 books`}</span>
      </footer>
    </section>
  )
}

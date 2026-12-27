// SPDX-License-Identifier: AGPL-3.0-only
// Per-leg OTC/basket execution status, confirmed-only Greeks, and 4-bucket RFQ TCA drill-down
// (#2043, #2445, #2627, #1992, #2025).

import { useLingui } from '@lingui/react/macro'
import type {
  ConfirmedOtcPositionSummary,
  ReconciledRfqBasket,
  RfqTcaReport,
} from '@katanaview/rfq-core'

export interface RfqLegAndTcaDrawerProps {
  readonly reconciledBasket: ReconciledRfqBasket | null
  readonly confirmedOtcSummary: ConfirmedOtcPositionSummary | null
  readonly tcaReport: RfqTcaReport | null
}

export function RfqLegAndTcaDrawer({
  reconciledBasket,
  confirmedOtcSummary,
  tcaReport,
}: RfqLegAndTcaDrawerProps) {
  const { t } = useLingui()

  return (
    <section className="kc-rfq-legs-tca" aria-label={t`RFQ Execution Legs and Post-Trade TCA`}>
      {reconciledBasket ? (
        <div className="kc-rfq-legs">
          <h4>
            {t`Reconciled RFQ Legs`} ({reconciledBasket.overallStatus})
          </h4>
          {reconciledBasket.hasUnverifiedLegs ? (
            <p role="status">{t`Some legs remain pending verification; do not resubmit automatically.`}</p>
          ) : null}
          <table className="kc-rfq-table">
            <thead>
              <tr>
                <th>{t`Leg`}</th>
                <th>{t`Instrument`}</th>
                <th>{t`Status`}</th>
                <th>{t`Confirmed Fill`}</th>
                <th>{t`Unfilled`}</th>
                <th>{t`Fill Price`}</th>
                <th>{t`Fee`}</th>
                <th>{t`Settlement`}</th>
              </tr>
            </thead>
            <tbody>
              {reconciledBasket.legs.map((leg) => (
                <tr key={leg.legId}>
                  <td>{leg.legId}</td>
                  <td>{String(leg.instrument)}</td>
                  <td>{leg.status}</td>
                  <td>{leg.confirmedFilledQty}</td>
                  <td>{leg.unfilledQty}</td>
                  <td>{leg.fillPrice ?? t`unknown`}</td>
                  <td>
                    {leg.feeAmount} {leg.feeCurrency}
                  </td>
                  <td>{leg.settlementStatus}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {confirmedOtcSummary ? (
        <div className="kc-rfq-otc-summary">
          <h4>{t`Confirmed OTC Options Exposure`}</h4>
          <p>
            {t`Confirmed Legs`}: {confirmedOtcSummary.confirmedLegCount} | {t`Pending/Missing`}:{' '}
            {confirmedOtcSummary.pendingOrMissingLegCount} | {t`Residual Status`}:{' '}
            {confirmedOtcSummary.residualExposureStatus} | {t`Confirmed Net Delta`}:{' '}
            {confirmedOtcSummary.confirmedNetDelta ?? t`unknown`}
          </p>
        </div>
      ) : null}

      {tcaReport ? (
        <div className="kc-rfq-tca">
          <h4>{t`Post-Trade RFQ TCA (4-Bucket Decomposition)`}</h4>
          <ul>
            <li>
              {t`Selection Cost`}:{' '}
              {tcaReport.selectionCost.status === 'computed'
                ? `${tcaReport.selectionCost.bps ?? 'n/a'} bp`
                : `${t`unknown`} (${tcaReport.selectionCost.reason ?? ''})`}
            </li>
            <li>
              {t`Implementation Cost`}:{' '}
              {tcaReport.implementationCost.status === 'computed'
                ? `${tcaReport.implementationCost.bps ?? 'n/a'} bp / ${tcaReport.implementationCost.amount ?? 'n/a'}`
                : `${t`unknown`} (${tcaReport.implementationCost.reason ?? ''})`}
            </li>
            <li>
              {t`Unfilled Opportunity Cost`}:{' '}
              {tcaReport.unfilledOpportunityCost.status === 'computed'
                ? `${tcaReport.unfilledOpportunityCost.amount ?? '0'}`
                : `${t`unknown`} (${tcaReport.unfilledOpportunityCost.reason ?? ''})`}
            </li>
          </ul>
          {tcaReport.ineligibleBetterQuotes.length > 0 ? (
            <p>
              {t`Better-priced ineligible LPs`}:{' '}
              {tcaReport.ineligibleBetterQuotes
                .map((item) => `${String(item.lpId)} (${item.reasons.join(', ')})`)
                .join('; ')}
            </p>
          ) : null}
          {tcaReport.residuals.length > 0 ? (
            <p role="alert">
              {t`Reconciliation Residuals`}:{' '}
              {tcaReport.residuals.map((r) => `${r.kind}:${r.residual} ${r.currencyOrUnit}`).join('; ')}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

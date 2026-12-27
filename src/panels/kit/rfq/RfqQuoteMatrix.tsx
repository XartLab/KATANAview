// SPDX-License-Identifier: AGPL-3.0-only
// Discrete multi-LP RFQ quote comparison matrix (#2629).
// Strictly separates LP quotes from continuous L2 orderbook depth and confirmed executions.

import { useLingui } from '@lingui/react/macro'
import type { RfqQuoteId } from '@katanaview/domain-primitives'
import type {
  PendingAuthorizationAction,
  RfqProviderCapabilities,
  RfqQuoteComparisonResult,
  SpreadToFixValuation,
} from '@katanaview/rfq-core'

export interface RfqQuoteMatrixProps {
  readonly capabilities: RfqProviderCapabilities | null
  readonly comparison: RfqQuoteComparisonResult | null
  readonly spreadToFixValuations: Readonly<Record<string, SpreadToFixValuation>>
  readonly pendingAction: PendingAuthorizationAction | null
  readonly authorizationError: string | null
  readonly onPrepareAccept?: (quoteId: RfqQuoteId) => void
}

export function RfqQuoteMatrix({
  capabilities,
  comparison,
  spreadToFixValuations,
  pendingAction,
  authorizationError,
  onPrepareAccept,
}: RfqQuoteMatrixProps) {
  const { t } = useLingui()
  const acceptAllowed =
    capabilities !== null && capabilities.supportsRfq && capabilities.acceptMode !== 'none'

  if (!comparison) {
    return (
      <div className="kc-rfq-empty" role="status">
        {t`No active OTC RFQ request loaded.`}
      </div>
    )
  }

  return (
    <section className="kc-rfq-matrix" aria-label={t`Discrete LP RFQ Quotes`}>
      <header className="kc-rfq-matrix-head">
        <span>{t`Discrete LP Quotes (Not Orderbook / Not Fills)`}</span>
        {!comparison.comparable && comparison.summaryReason !== null ? (
          <span className="kc-rfq-warn">{comparison.summaryReason}</span>
        ) : null}
      </header>

      <table className="kc-rfq-table">
        <thead>
          <tr>
            <th>{t`Rank`}</th>
            <th>{t`LP`}</th>
            <th>{t`Metric`}</th>
            <th>{t`Agreed Fix Price`}</th>
            <th>{t`Fees`}</th>
            <th>{t`Fillable Qty`}</th>
            <th>{t`TTL (ms)`}</th>
            <th>{t`Action`}</th>
          </tr>
        </thead>
        <tbody>
          {comparison.eligibleRanked.map((entry) => {
            const stf = spreadToFixValuations[String(entry.quote.quoteId)]
            const fixLabel =
              entry.quote.quoteMode === 'spread_to_fix'
                ? stf?.status === 'published'
                  ? stf.agreedPrice
                  : t`unknown (pre-fix)`
                : (entry.quote.netPrice ?? t`unknown`)
            return (
              <tr key={String(entry.quote.quoteId)} data-rfq-quote-rank={entry.rank}>
                <td>{entry.rank}</td>
                <td>{String(entry.quote.lpId)}</td>
                <td>
                  {entry.comparableMetric}{' '}
                  {entry.comparableMetricKind === 'signed_spread_bps' ? 'bp' : entry.quote.quoteCurrency}
                </td>
                <td>{fixLabel}</td>
                <td>
                  {entry.feeAmount} {entry.feeCurrency}
                </td>
                <td>{entry.quote.fillableQty}</td>
                <td>{entry.remainingTtlMs}</td>
                <td>
                  {acceptAllowed && onPrepareAccept ? (
                    <button type="button" onClick={() => onPrepareAccept(entry.quote.quoteId)}>
                      {t`Prepare Authorization`}
                    </button>
                  ) : (
                    <span>{t`Read-only`}</span>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>

      {comparison.ineligible.length > 0 ? (
        <div className="kc-rfq-ineligible">
          <h4>{t`Excluded LP Quotes`}</h4>
          <ul>
            {comparison.ineligible.map((rej) => (
              <li key={String(rej.quoteId)}>
                <span>{String(rej.lpId)}</span>: <span>{rej.reasons.join(', ')}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {pendingAction ? (
        <div className="kc-rfq-pending-auth" role="status">
          <strong>{t`Pending Gateway Authorization`}</strong>
          <span>
            {String(pendingAction.lpId)} / {String(pendingAction.quoteId)} (v{pendingAction.quoteVersion})
          </span>
        </div>
      ) : null}

      {authorizationError ? (
        <div className="kc-rfq-auth-error" role="alert">
          {authorizationError}
        </div>
      ) : null}
    </section>
  )
}

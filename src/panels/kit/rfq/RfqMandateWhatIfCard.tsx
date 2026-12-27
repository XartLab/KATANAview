// SPDX-License-Identifier: AGPL-3.0-only
// Read-only 4-layer pre-trade Mandate compliance and Aladdin-style What-If card (#2041, #2626, #2039).
// Never mutates orders or allows frontend bypass (allowFrontendBypass is always false).

import type { ReactElement } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { MandateWhatIfResult, RfqTcaReport } from '@katanaview/rfq-core'
import { RfqTcaMandateChart } from './RfqTcaMandateChart.tsx'

export interface RfqMandateWhatIfCardProps {
  readonly result: MandateWhatIfResult
  readonly tcaReport?: RfqTcaReport | null
  readonly showChart?: boolean
}

function fmtNum(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return 'unknown'
  return value.toFixed(digits)
}

export function RfqMandateWhatIfCard({ result, tcaReport, showChart }: RfqMandateWhatIfCardProps): ReactElement {
  const { t } = useLingui()
  const blocked = !result.canExecute

  return (
    <section
      className={`kc-rfq-mandate-card is-${result.overallStatus}`}
      aria-label={t`Pre-Trade Mandate What-If`}
      data-mandate-status={result.overallStatus}
    >
      <header className="kc-rfq-mandate-head">
        <strong>{t`Pre-Trade Mandate What-If`}</strong>
        <span className="kc-rfq-mandate-verdict" role="status">
          {blocked ? t`Blocked (${result.overallStatus})` : t`Executable (${result.overallStatus})`}
        </span>
        <span className="kc-rfq-mandate-meta">
          {t`Rule v${result.ruleVersion} | Server Gate Enforced (No Frontend Bypass)`}
        </span>
      </header>

      {result.staleReason !== 'none' && (
        <p className="kc-rfq-mandate-stale" role="alert">
          {t`What-If Invalidated: ${result.staleReason}. Refresh account snapshot before execution.`}
        </p>
      )}

      {result.unsettledCashExcludedUsd > 0 && (
        <p className="kc-rfq-mandate-cash">
          {t`Unsettled receivables excluded from tradable cash: ${result.unsettledCashExcludedUsd.toFixed(2)} USD`}
        </p>
      )}

      {result.selfOffsetWarnings.length > 0 && (
        <ul className="kc-rfq-mandate-offsets" aria-label={t`Cross-Strategy Self-Offset Warnings`}>
          {result.selfOffsetWarnings.map((w) => (
            <li key={`${w.accountId}:${w.instrument}:${w.opposingStrategyId}`}>
              {t`Self-offset alert (${w.instrument}): strategy ${w.draftStrategyId} opposes ${w.opposingStrategyId} (${w.opposingNotionalUsd.toFixed(2)} USD) - warn only, no auto-merge`}
            </li>
          ))}
        </ul>
      )}

      <table className="kc-rfq-mandate-table">
        <thead>
          <tr>
            <th>{t`Layer`}</th>
            <th>{t`Scope`}</th>
            <th>{t`Metric`}</th>
            <th>{t`Before`}</th>
            <th>{t`After`}</th>
            <th>{t`Limit`}</th>
            <th>{t`Util %`}</th>
            <th>{t`Verdict`}</th>
          </tr>
        </thead>
        <tbody>
          {result.checks.map((chk) => (
            <tr key={chk.ruleId} data-verdict={chk.verdict}>
              <td>{chk.layer}</td>
              <td>{chk.scopeKey}</td>
              <td>{chk.metric}</td>
              <td>{fmtNum(chk.before)}</td>
              <td>{fmtNum(chk.projectedAfter)}</td>
              <td>
                {fmtNum(chk.effectiveLimit)}
                {chk.cooldownActive ? ' (cooldown)' : ''}
              </td>
              <td>{fmtNum(chk.utilizationPct, 1)}</td>
              <td>{chk.verdict}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {showChart && <RfqTcaMandateChart mandateResult={result} tcaReport={tcaReport ?? null} />}
    </section>
  )
}

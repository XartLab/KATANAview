// SPDX-License-Identifier: AGPL-3.0-only
// Native KatanaUI cross-venue AccountRail & CashLedger summary card (#2039, institutional parity C10).
// Strictly observational: isolates unsettled receivables from tradable cash and never initiates transfers.

import '../../../styles/rfq-quant.css'
import { Meter } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useMemo, type ReactElement } from 'react'
import { Led } from '../../../ui/Led'
import { StatStrip, type StatItem } from '../../../ui/StatStrip'
import {
  summarizeAccountRail,
  type AccountRailHealth,
  type AccountRailSnapshot,
} from './state/rfq-account-rail.ts'

export interface RfqAccountRailCardProps {
  readonly snapshots: readonly AccountRailSnapshot[]
  readonly title?: string
}

function fmtUsd(value: number): string {
  if (!Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return value.toFixed(2)
}

function ledState(health: AccountRailHealth): 'ok' | 'warn' | 'danger' {
  if (health === 'danger') return 'danger'
  if (health === 'warn') return 'warn'
  return 'ok'
}

export function RfqAccountRailCard({ snapshots, title }: RfqAccountRailCardProps): ReactElement | null {
  const { t } = useLingui()

  const summary = useMemo(() => summarizeAccountRail(snapshots), [snapshots])
  if (summary.rows.length === 0) return null

  const overallState: 'ok' | 'warn' | 'danger' =
    summary.dangerCount > 0 ? 'danger' : summary.warnCount > 0 ? 'warn' : 'ok'

  const stats: StatItem[] = [
    {
      id: 'rail-equity',
      label: t`Total Equity`,
      value: `${fmtUsd(summary.totalEquityUsd)} USD`,
      tone: 'neutral',
      hint: t`${summary.rows.length} venues`,
    },
    {
      id: 'rail-tradable-cash',
      label: t`Tradable Cash (Settled)`,
      value: `${fmtUsd(summary.totalTradableCashUsd)} USD`,
      tone: 'info',
      hint: t`Excludes unsettled`,
    },
    {
      id: 'rail-unsettled-cash',
      label: t`Unsettled Receivables`,
      value: `${fmtUsd(summary.totalUnsettledCashUsd)} USD`,
      tone: summary.totalUnsettledCashUsd > 0 ? 'warn' : 'muted',
      hint: t`Non-tradable`,
    },
    {
      id: 'rail-headroom',
      label: t`Margin Headroom`,
      value: `${fmtUsd(summary.totalMarginHeadroomUsd)} USD`,
      tone: summary.weightedMarginUtilizationPct >= 80 ? 'danger' : 'neutral',
      hint: t`Util ${summary.weightedMarginUtilizationPct.toFixed(1)}%`,
    },
    {
      id: 'rail-min-liq',
      label: t`Nearest Liq Dist`,
      value:
        summary.minLiquidationDistancePct !== null ? `${summary.minLiquidationDistancePct.toFixed(1)}%` : '—',
      tone:
        summary.minLiquidationDistancePct !== null && summary.minLiquidationDistancePct <= 5
          ? 'danger'
          : summary.minLiquidationDistancePct !== null && summary.minLiquidationDistancePct <= 15
            ? 'warn'
            : 'muted',
      hint: t`Notional ${fmtUsd(summary.totalNotionalExposureUsd)}`,
    },
  ]

  return (
    <section
      className="kc-rfq-card kc-rfq-account-rail"
      aria-label={title ?? t`Cross-Venue Account Rail & Cash Ledger`}
    >
      <header className="kc-rfq-card-head">
        <div className="kc-rfq-card-title-row">
          <Led state={overallState} label={t`Cross-venue margin and cash status`} />
          <strong className="kc-rfq-card-title">{title ?? t`Account Rail & Cash Ledger`}</strong>
          <span className="kc-rfq-card-sub">
            {t`Read-only · Non-custodial · Unsettled cash excluded from tradable balance`}
          </span>
        </div>
      </header>

      <StatStrip items={stats} />

      {summary.staleCount > 0 && (
        <p className="kc-rfq-rail-note is-warn" role="alert">
          {t`${summary.staleCount} venue snapshot(s) are stale; refresh before sizing new risk.`}
        </p>
      )}

      <table className="kc-rfq-data-table">
        <thead>
          <tr>
            <th>{t`Venue / Account`}</th>
            <th>{t`Tradable Cash`}</th>
            <th>{t`Unsettled`}</th>
            <th>{t`Margin Util`}</th>
            <th>{t`Headroom`}</th>
            <th>{t`Liq Dist`}</th>
            <th>{t`Top-1 Conc`}</th>
            <th>{t`Share`}</th>
          </tr>
        </thead>
        <tbody>
          {summary.rows.map((row) => (
            <tr key={row.accountId} data-health={row.health}>
              <td>
                <span className="kc-rfq-rail-venue">
                  <Led state={ledState(row.health)} label={row.health} />
                  <span>
                    {row.venue} · {row.label}
                    {row.stale ? ` (${t`stale`})` : ''}
                  </span>
                </span>
              </td>
              <td>
                {fmtUsd(row.tradableCashUsd)} {row.currency}
              </td>
              <td>{fmtUsd(row.unsettledCashUsd)}</td>
              <td>
                <div className="kc-rfq-ltv-cell">
                  <span>{row.marginUtilizationPct.toFixed(1)}%</span>
                  <Meter
                    value={row.marginUtilizationPct}
                    max={100}
                    tone={ledState(row.health)}
                    label={t`Margin utilization for ${row.label}`}
                  />
                </div>
              </td>
              <td>{fmtUsd(row.marginHeadroomUsd)}</td>
              <td>
                {row.nearestLiquidationDistancePct !== null
                  ? `${row.nearestLiquidationDistancePct.toFixed(1)}%`
                  : '—'}
              </td>
              <td>
                {row.topSymbolConcentrationPct !== null ? `${row.topSymbolConcentrationPct.toFixed(1)}%` : '—'}
              </td>
              <td>{row.venueSharePct.toFixed(1)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

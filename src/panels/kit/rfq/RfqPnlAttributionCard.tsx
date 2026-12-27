// SPDX-License-Identifier: AGPL-3.0-only
// Native KatanaUI Greek P&L Attribution card (Delta/Gamma/Vega/Theta/Vanna/Volga/Charm + Unexplained Residual)
// using @katana-ui/react/blocks AttributionBars (#2025, #2442, #2450, Talos Risk T12).

import '../../../styles/rfq-quant.css'
import { AttributionBars } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useMemo, type ReactElement } from 'react'
import type { OptionPnlAttribution, PortfolioGreeksSummary } from '@katanaview/options'
import { Led } from '../../../ui/Led'
import { StatStrip, type StatItem } from '../../../ui/StatStrip'
import { formatSignedUsd, summarizePnlAttribution } from './state/rfq-component-models.ts'

export interface RfqPnlAttributionCardProps {
  readonly attribution: OptionPnlAttribution | null
  readonly portfolioGreeks?: PortfolioGreeksSummary | null
  readonly underlying?: string
}

export function RfqPnlAttributionCard({
  attribution,
  portfolioGreeks = null,
  underlying,
}: RfqPnlAttributionCardProps): ReactElement | null {
  const { t } = useLingui()

  const summary = useMemo(() => (attribution ? summarizePnlAttribution(attribution) : null), [attribution])

  if (!summary) return null

  const labelUnderlying = underlying ?? portfolioGreeks?.underlying ?? 'Portfolio'
  const stats: StatItem[] = [
    {
      id: 'pnl-actual',
      label: t`Actual P&L`,
      value: formatSignedUsd(summary.actualPnlUsd),
      tone: summary.actualPnlUsd < 0 ? 'danger' : 'neutral',
      hint: labelUnderlying,
    },
    {
      id: 'pnl-explained',
      label: t`Explained by Greeks`,
      value: formatSignedUsd(summary.explainedPnlUsd),
      tone: 'info',
      hint: t`Top driver: ${summary.dominantDriver}`,
    },
    {
      id: 'pnl-residual',
      label: t`Unexplained Residual`,
      value: formatSignedUsd(summary.residualPnlUsd),
      tone: summary.highResidualWarning ? 'warn' : 'muted',
      hint: `${summary.residualSharePct.toFixed(1)}% of |P&L|`,
    },
    ...(portfolioGreeks
      ? [
          {
            id: 'pnl-hedge',
            label: t`Perp Delta Hedge`,
            value: `${portfolioGreeks.perpHedgeQuantityToNeutralizeDelta >= 0 ? 'BUY' : 'SELL'} ${Math.abs(portfolioGreeks.perpHedgeQuantityToNeutralizeDelta).toFixed(4)}`,
            tone: 'muted' as const,
            hint: t`Read-only suggestion`,
          },
        ]
      : []),
  ]

  return (
    <section className="kc-rfq-viz-panel" aria-label={t`Options Greek P&L Attribution`}>
      <header className="kc-rfq-viz-head">
        <span className="kc-rfq-viz-title">
          <Led
            state={summary.highResidualWarning ? 'warn' : 'ok'}
            label={summary.highResidualWarning ? t`High unexplained P&L residual` : t`Greek attribution aligned`}
          />
          <strong>{t`Options Greek P&L Attribution (${labelUnderlying})`}</strong>
        </span>
        <span className="kc-rfq-viz-subhead">{t`1st + 2nd order Greeks · explicit residual`}</span>
      </header>

      <StatStrip items={stats} label={t`Options P&L attribution metrics`} />

      {summary.highResidualWarning && (
        <p className="kc-rfq-viz-warn" role="status">
          {t`Unexplained P&L residual exceeds 10% (${summary.residualSharePct.toFixed(1)}%). Review higher-order convexity or vol surface shift.`}
        </p>
      )}

      <AttributionBars
        title={t`Greek P&L Decomposition (USD)`}
        label={t`Options Greek P&L Decomposition`}
        items={summary.buckets}
        meta={() => t`Delta · Gamma · Vega · Theta · Vanna · Volga · Charm · Residual`}
        readouts={[
          {
            key: 'actual',
            label: t`Actual`,
            text: formatSignedUsd(summary.actualPnlUsd),
            value: summary.actualPnlUsd,
          },
          {
            key: 'residual',
            label: t`Residual`,
            text: formatSignedUsd(summary.residualPnlUsd),
            value: summary.residualPnlUsd,
          },
        ]}
      />
    </section>
  )
}

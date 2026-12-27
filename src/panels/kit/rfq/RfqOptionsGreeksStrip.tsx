// SPDX-License-Identifier: AGPL-3.0-only
// Read-only options portfolio 1st+2nd order Greeks, SVI arbitrage guard,
// perp delta-hedge suggestion, and 2D scenario worst-case strip (#2448, #2442, #2449, #2450, #2042, #2043).

import type { ReactElement } from 'react'
import { useLingui } from '@lingui/react/macro'
import type {
  ButterflyArbitrageCheck,
  CalendarArbitrageCheck,
  PortfolioGreeksSummary,
  ScenarioGridCell,
  ScenarioGridResult,
  SmileSkewMetrics,
} from '@katanaview/options'
import type { ConfirmedOtcPositionSummary } from '@katanaview/rfq-core'
import { RfqScenarioHeatmapCanvas, type RfqScenarioHeatmapCanvasProps } from './RfqScenarioHeatmapCanvas.tsx'
import { RfqVolSurfaceCanvas, type RfqVolSurfaceCanvasProps } from './RfqVolSurfaceCanvas.tsx'

export interface RfqOptionsGreeksStripProps {
  readonly portfolioGreeks: PortfolioGreeksSummary | null
  readonly butterflyCheck?: ButterflyArbitrageCheck | null
  readonly calendarCheck?: CalendarArbitrageCheck | null
  readonly skew25Delta?: SmileSkewMetrics | null
  readonly scenarioGrid?: ScenarioGridResult | null
  readonly confirmedOtcSummary?: ConfirmedOtcPositionSummary | null
  readonly volSurfaceVisual?: RfqVolSurfaceCanvasProps | null
  readonly scenarioVisual?: RfqScenarioHeatmapCanvasProps | null
}

function fmt(value: number, digits = 2): string {
  return Number.isFinite(value) ? value.toFixed(digits) : 'n/a'
}

function findWorstCell(grid: ScenarioGridResult): ScenarioGridCell | null {
  let worst: ScenarioGridCell | null = null
  for (const cell of grid.cells) {
    if (!worst || cell.fullRevalPnlUsd < worst.fullRevalPnlUsd) {
      worst = cell
    }
  }
  return worst
}

export function RfqOptionsGreeksStrip({
  portfolioGreeks,
  butterflyCheck,
  calendarCheck,
  skew25Delta,
  scenarioGrid,
  confirmedOtcSummary,
  volSurfaceVisual,
  scenarioVisual,
}: RfqOptionsGreeksStripProps): ReactElement | null {
  const { t } = useLingui()
  if (!portfolioGreeks && !butterflyCheck && !calendarCheck && !scenarioGrid && !volSurfaceVisual && !scenarioVisual) return null

  const worstCell = scenarioGrid ? findWorstCell(scenarioGrid) : null
  const hedgeQty = portfolioGreeks ? portfolioGreeks.perpHedgeQuantityToNeutralizeDelta : 0
  const hedgeSide = hedgeQty >= 0 ? 'BUY' : 'SELL'

  return (
    <section className="kc-rfq-options-strip" aria-label={t`Options Greeks and Scenario Summary`}>
      <header className="kc-rfq-options-head">
        <strong>{t`Options Risk (Confirmed Positions Only)`}</strong>
        {confirmedOtcSummary && confirmedOtcSummary.pendingOrMissingLegCount > 0 && (
          <span className="kc-rfq-tag is-warn">
            {t`Excluded unconfirmed legs: ${confirmedOtcSummary.pendingOrMissingLegCount}`}
          </span>
        )}
      </header>

      {portfolioGreeks && (
        <>
          <dl className="kc-rfq-greeks-grid">
            <div>
              <dt>{t`Delta`}</dt>
              <dd>{fmt(portfolioGreeks.netDelta, 4)}</dd>
            </div>
            <div>
              <dt>{t`Gamma`}</dt>
              <dd>{fmt(portfolioGreeks.netGamma, 6)}</dd>
            </div>
            <div>
              <dt>{t`Vega`}</dt>
              <dd>{fmt(portfolioGreeks.netVega, 2)}</dd>
            </div>
            <div>
              <dt>{t`Theta/d`}</dt>
              <dd>{fmt(portfolioGreeks.netThetaPerDay, 2)}</dd>
            </div>
            <div>
              <dt>{t`Vanna`}</dt>
              <dd>{fmt(portfolioGreeks.netVanna, 4)}</dd>
            </div>
            <div>
              <dt>{t`Volga`}</dt>
              <dd>{fmt(portfolioGreeks.netVolga, 2)}</dd>
            </div>
            <div>
              <dt>{t`Charm/d`}</dt>
              <dd>{fmt(portfolioGreeks.netCharmPerDay, 4)}</dd>
            </div>
          </dl>
          <p className="kc-rfq-hedge-note">
            {t`Perp Delta Hedge Suggestion (Read-Only): ${hedgeSide} ${fmt(Math.abs(hedgeQty), 4)} ${portfolioGreeks.underlying} (net delta ${fmt(portfolioGreeks.netDelta, 4)} -> 0.0000)`}
          </p>
        </>
      )}

      {(butterflyCheck || calendarCheck) && (
        <p className="kc-rfq-svi-status" role="status">
          {(!butterflyCheck || butterflyCheck.arbitrageFree) && (!calendarCheck || calendarCheck.arbitrageFree)
            ? t`SVI Surface: Arbitrage-Free`
            : t`SVI Surface Alert: butterfly=${String(butterflyCheck?.arbitrageFree ?? true)}, calendar=${String(calendarCheck?.arbitrageFree ?? true)}`}
          {skew25Delta &&
            t` | ATM IV ${fmt(skew25Delta.atmIv * 100, 2)}% | 25D RR ${fmt(skew25Delta.riskReversal25d * 100, 2)}% | 25D BF ${fmt(skew25Delta.butterfly25d * 100, 2)}%`}
        </p>
      )}

      {scenarioGrid && (
        <p className="kc-rfq-scenario-note">
          {worstCell
            ? t`Full-Reval 2D Stress Worst P&L: ${fmt(scenarioGrid.worstCasePnlUsd, 2)} USD (spot ${fmt(worstCell.spotShiftPct * 100, 1)}%, vol ${fmt(worstCell.volShiftAbs * 100, 1)} pts, gap vs Taylor ${fmt(worstCell.nonlinearityGapUsd, 2)} USD)`
            : t`Full-Reval 2D Stress Worst P&L: ${fmt(scenarioGrid.worstCasePnlUsd, 2)} USD`}
        </p>
      )}
      {volSurfaceVisual && <RfqVolSurfaceCanvas {...volSurfaceVisual} />}
      {scenarioVisual && <RfqScenarioHeatmapCanvas {...scenarioVisual} />}
    </section>
  )
}

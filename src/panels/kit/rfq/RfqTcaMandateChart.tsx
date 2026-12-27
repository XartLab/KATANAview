// SPDX-License-Identifier: AGPL-3.0-only
// Native KatanaUI TCA & RiskBoard panel: @katana-ui/react/blocks AttributionBars (zero-axis 4-bucket RFQ TCA)
// and Meter + Lcd + Led (4-layer Pre-Trade Mandate utilization matching RiskCellBox) (#2627, #2041, #2626, #2039).

import '../../../styles/rfq-quant.css'
import { AttributionBars, Meter } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import type { ReactElement } from 'react'
import type { MandateWhatIfResult, RfqTcaReport } from '@katanaview/rfq-core'
import { Lcd } from '../../../ui/Lcd'
import { Led } from '../../../ui/Led'
import { StatStrip, type StatItem } from '../../../ui/StatStrip'

export interface RfqTcaMandateChartProps {
  readonly tcaReport?: RfqTcaReport | null
  readonly mandateResult?: MandateWhatIfResult | null
}

function parseNum(raw: string | null | undefined): number {
  if (!raw) return 0
  const n = Number(raw)
  return Number.isFinite(n) ? n : 0
}

function sumCurrencyMap(map: Readonly<Record<string, string>>): number {
  let total = 0
  for (const val of Object.values(map)) {
    total += parseNum(val)
  }
  return total
}

function meterTone(verdict: string, pct: number): 'ok' | 'warn' | 'danger' {
  if (verdict === 'block' || pct >= 100) return 'danger'
  if (verdict === 'warn' || pct >= 80) return 'warn'
  return 'ok'
}

export function RfqTcaMandateChart({ tcaReport, mandateResult }: RfqTcaMandateChartProps): ReactElement | null {
  const { t } = useLingui()
  if (!tcaReport && !mandateResult) return null

  const feeAndFunding = tcaReport
    ? sumCurrencyMap(tcaReport.settledFeesByCurrency) + sumCurrencyMap(tcaReport.fundingAdjustmentsByCurrency)
    : 0
  const selectionUsd = tcaReport ? parseNum(tcaReport.selectionCost.amount) : 0
  const implUsd = tcaReport ? parseNum(tcaReport.implementationCost.amount) : 0
  const residualUsd = tcaReport ? parseNum(tcaReport.unfilledOpportunityCost.amount) : 0
  const netCostUsd = selectionUsd + implUsd + feeAndFunding + residualUsd

  const tcaItems = tcaReport
    ? [
        { key: 'selection', label: t`Selection Cost`, value: selectionUsd },
        { key: 'implementation', label: t`Implementation vs Benchmark`, value: implUsd },
        { key: 'fees', label: t`Fees & Financing`, value: feeAndFunding, kind: 'fee' as const },
        { key: 'residual', label: t`Unfilled / Residual`, value: residualUsd },
      ]
    : []

  const mandateStats: StatItem[] = mandateResult
    ? [
        {
          id: 'mandate-verdict',
          label: t`Pre-Trade Gate`,
          value: mandateResult.canExecute ? t`EXECUTABLE` : t`BLOCKED`,
          tone: mandateResult.canExecute ? 'neutral' : 'danger',
          hint: t`Rule v${mandateResult.ruleVersion} · server enforced`,
        },
        {
          id: 'mandate-unsettled',
          label: t`Unsettled Cash Excluded`,
          value: `${mandateResult.unsettledCashExcludedUsd.toFixed(2)} USD`,
          tone: mandateResult.unsettledCashExcludedUsd > 0 ? 'warn' : 'muted',
          hint: t`Settled cash isolation`,
        },
      ]
    : []

  return (
    <section className="kc-rfq-tca-mandate-chart" aria-label={t`RFQ TCA and Mandate Utilization`}>
      {tcaReport && (
        <div className="kc-rfq-viz-panel">
          <AttributionBars
            title={t`4-Bucket RFQ TCA Decomposition`}
            label={t`RFQ Transaction Cost Attribution`}
            items={tcaItems}
            meta={() => t`Signed cost impact (USD) · negative = price improvement`}
            readouts={[
              {
                key: 'total',
                label: t`Net Cost`,
                text: `${netCostUsd >= 0 ? '+' : ''}${netCostUsd.toFixed(2)} USD`,
                value: netCostUsd,
              },
            ]}
            formatValue={(value) => `${value >= 0 ? '+' : ''}${value.toFixed(2)} USD`}
            formatShare={(share) => `${(share * 100).toFixed(1)}%`}
            labels={{ share: t`Share`, other: (n) => t`Other ${n} items` }}
            heads={{
              index: t`#`,
              item: t`Bucket`,
              value: t`USD`,
              share: t`Share`,
            }}
            actionLabels={{ group: t`Actions`, table: t`Table`, exportCsv: t`Export CSV`, fullscreen: t`Fullscreen` }}
            footer={{
              count: t`${tcaItems.length} buckets`,
              source: t`RFQ Audit Log`,
              note: t`Zero-axis decomposition (dataviz.md)`,
            }}
          />
        </div>
      )}

      {mandateResult && (
        <div className="kc-rfq-viz-panel">
          <header className="kc-rfq-viz-head">
            <span className="kc-rfq-viz-title">
              <Led
                state={mandateResult.canExecute ? 'ok' : 'danger'}
                label={mandateResult.canExecute ? t`Mandate passed` : t`Mandate blocked`}
              />
              <strong>{t`4-Layer Pre-Trade Mandate RiskBoard`}</strong>
            </span>
          </header>

          <StatStrip label={t`Pre-Trade Mandate summary`} items={mandateStats} />

          <ul className="kc-rfq-mandate-grid" aria-label={t`Mandate rule meters`}>
            {mandateResult.checks.map((chk) => {
              const pct = chk.utilizationPct ?? 0
              const tone = meterTone(chk.verdict, pct)
              const cellCls = chk.verdict === 'block' ? 'is-block' : chk.verdict === 'warn' ? 'is-warn' : 'is-pass'
              return (
                <li key={chk.ruleId} className={`kc-rfq-mandate-cell ${cellCls}`} data-verdict={chk.verdict}>
                  <div className="kc-rfq-mandate-cell-head">
                    <span className="kc-rfq-mandate-layer">{`${chk.layer} · ${chk.metric}`}</span>
                    <span className="kc-rfq-mandate-scope">{chk.scopeKey}</span>
                  </div>
                  <div className="kc-rfq-mandate-read">
                    <Lcd
                      label={t`Projected`}
                      value={chk.projectedAfter !== null ? chk.projectedAfter.toFixed(2) : '—'}
                      tone={tone === 'danger' ? 'danger' : tone === 'warn' ? 'warn' : undefined}
                    />
                    <span className="kc-rfq-mandate-limit">
                      {t`Limit ${chk.effectiveLimit !== null ? chk.effectiveLimit.toFixed(2) : '—'}`}
                      {chk.cooldownActive ? t` · cooldown` : ''}
                    </span>
                  </div>
                  <Meter
                    label={t`${chk.layer} ${chk.metric} utilization`}
                    value={pct}
                    valueText={`${chk.verdict.toUpperCase()} ${pct.toFixed(1)}%`}
                    warnAt={80}
                    hardAt={100}
                    limitLabels={{ warn: t`Warn 80%`, hard: t`Hard 100%` }}
                    tone={tone}
                  />
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}

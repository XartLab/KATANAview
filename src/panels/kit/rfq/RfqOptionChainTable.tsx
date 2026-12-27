// SPDX-License-Identifier: AGPL-3.0-only
// Native KatanaUI T-quote options chain matrix with expiry switcher and 1st/2nd-order Greeks toggle
// (#2043, #2448, #2566, Talos Risk / Cloudwall T11/T12).

import '../../../styles/rfq-quant.css'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactElement } from 'react'
import type { OptionSettlementKind, SmileSkewMetrics } from '@katanaview/options'
import { Segmented } from '../../../ui/Segmented'
import { StatStrip, type StatItem } from '../../../ui/StatStrip'
import {
  formatFixedOrDash,
  groupOptionChainByStrike,
  type OptionChainQuoteRow,
} from './state/rfq-component-models.ts'

export interface RfqOptionChainTableProps {
  readonly underlying: string
  readonly forward: number
  readonly rows: readonly OptionChainQuoteRow[]
  readonly settlement?: OptionSettlementKind
  readonly skew25Delta?: SmileSkewMetrics | null
  readonly selectedExpiryDays?: number | null
  readonly onSelectRow?: (row: OptionChainQuoteRow) => void
}

type GreeksOrderMode = 'first' | 'second'

export function RfqOptionChainTable({
  underlying,
  forward,
  rows,
  settlement = 'linear',
  skew25Delta = null,
  selectedExpiryDays = null,
  onSelectRow,
}: RfqOptionChainTableProps): ReactElement | null {
  const { t } = useLingui()
  const [userExpiry, setUserExpiry] = useState<number | null>(selectedExpiryDays)
  const [greeksMode, setGreeksMode] = useState<GreeksOrderMode>('first')

  const grouped = useMemo(
    () => groupOptionChainByStrike(rows, forward, userExpiry ?? selectedExpiryDays),
    [rows, forward, userExpiry, selectedExpiryDays],
  )

  if (grouped.pairs.length === 0) return null

  const expiryOptions: readonly (readonly [string, string])[] = grouped.expiries.map((d) => [String(d), `${d}D`])
  const modeOptions: readonly (readonly [GreeksOrderMode, string])[] = [
    ['first', t`1st Greeks (Δ/Γ/V)`],
    ['second', t`2nd Greeks (Vanna/Volga/Charm)`],
  ]

  const stats: StatItem[] = [
    { id: 'oc-underlying', label: t`Underlying`, value: underlying, hint: settlement === 'inverse' ? t`Coin-settled` : t`Linear USD` },
    { id: 'oc-forward', label: t`Forward`, value: formatFixedOrDash(forward, 2), hint: t`Black-76 reference` },
    {
      id: 'oc-atm',
      label: t`ATM Strike`,
      value: grouped.atmStrike !== null ? formatFixedOrDash(grouped.atmStrike, 0) : '—',
      hint: grouped.activeExpiryDays !== null ? `${grouped.activeExpiryDays}D` : undefined,
    },
    ...(skew25Delta
      ? [
          {
            id: 'oc-skew',
            label: t`25D RR / BF`,
            value: `${(skew25Delta.riskReversal25d * 100).toFixed(2)}% / ${(skew25Delta.butterfly25d * 100).toFixed(2)}%`,
            hint: t`ATM IV ${(skew25Delta.atmIv * 100).toFixed(2)}%`,
          },
        ]
      : []),
  ]

  const priceOf = (row: OptionChainQuoteRow | null): string => {
    if (!row) return '—'
    return settlement === 'inverse' ? `${row.markPriceCoin.toFixed(5)} coin` : row.markPriceUsd.toFixed(2)
  }

  return (
    <section className="kc-rfq-viz-panel" aria-label={t`Options Chain T-Quote Matrix`}>
      <header className="kc-rfq-viz-head">
        <span className="kc-rfq-viz-title">
          <strong>{t`Options Chain (${underlying})`}</strong>
        </span>
        <div className="kc-rfq-viz-controls">
          {expiryOptions.length > 1 && (
            <Segmented
              size="sm"
              label={t`Option expiry`}
              value={grouped.activeExpiryDays !== null ? String(grouped.activeExpiryDays) : null}
              options={expiryOptions}
              onValue={(v) => setUserExpiry(Number(v))}
            />
          )}
          <Segmented
            size="sm"
            label={t`Greeks order`}
            value={greeksMode}
            options={modeOptions}
            onValue={(v) => setGreeksMode(v as GreeksOrderMode)}
          />
        </div>
      </header>

      <StatStrip items={stats} label={t`Option chain header metrics`} />

      <div className="kc-rfq-table-wrap">
        <table className="kc-rfq-data-table">
          <thead>
            <tr>
              {greeksMode === 'first' ? (
                <>
                  <th>{t`C Vega`}</th>
                  <th>{t`C Gamma`}</th>
                  <th>{t`C Delta`}</th>
                </>
              ) : (
                <>
                  <th>{t`C Charm`}</th>
                  <th>{t`C Volga`}</th>
                  <th>{t`C Vanna`}</th>
                </>
              )}
              <th>{t`C IV%`}</th>
              <th>{t`Call Mark`}</th>
              <th className="kc-rfq-chain-strike-col">{t`Strike (m%)`}</th>
              <th>{t`Put Mark`}</th>
              <th>{t`P IV%`}</th>
              {greeksMode === 'first' ? (
                <>
                  <th>{t`P Delta`}</th>
                  <th>{t`P Gamma`}</th>
                  <th>{t`P Vega`}</th>
                </>
              ) : (
                <>
                  <th>{t`P Vanna`}</th>
                  <th>{t`P Volga`}</th>
                  <th>{t`P Charm`}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {grouped.pairs.map((pair) => (
              <tr key={pair.strike} data-atm={pair.isAtm ? 'true' : undefined}>
                {greeksMode === 'first' ? (
                  <>
                    <td>{formatFixedOrDash(pair.call?.vega, 2)}</td>
                    <td>{formatFixedOrDash(pair.call?.gamma, 6)}</td>
                    <td>{formatFixedOrDash(pair.call?.delta, 4)}</td>
                  </>
                ) : (
                  <>
                    <td>{formatFixedOrDash(pair.call?.charm, 4)}</td>
                    <td>{formatFixedOrDash(pair.call?.volga, 2)}</td>
                    <td>{formatFixedOrDash(pair.call?.vanna, 4)}</td>
                  </>
                )}
                <td>{pair.call ? `${(pair.call.impliedVol * 100).toFixed(1)}%` : '—'}</td>
                <td>
                  {pair.call && onSelectRow ? (
                    <button type="button" className="kc-rfq-chain-btn" onClick={() => onSelectRow(pair.call!)}>
                      {priceOf(pair.call)}
                    </button>
                  ) : (
                    priceOf(pair.call)
                  )}
                </td>
                <td className="kc-rfq-chain-strike-col">
                  <strong>{pair.strike.toFixed(0)}</strong> ({pair.logMoneynessPct >= 0 ? '+' : ''}
                  {pair.logMoneynessPct.toFixed(1)}%)
                </td>
                <td>
                  {pair.put && onSelectRow ? (
                    <button type="button" className="kc-rfq-chain-btn" onClick={() => onSelectRow(pair.put!)}>
                      {priceOf(pair.put)}
                    </button>
                  ) : (
                    priceOf(pair.put)
                  )}
                </td>
                <td>{pair.put ? `${(pair.put.impliedVol * 100).toFixed(1)}%` : '—'}</td>
                {greeksMode === 'first' ? (
                  <>
                    <td>{formatFixedOrDash(pair.put?.delta, 4)}</td>
                    <td>{formatFixedOrDash(pair.put?.gamma, 6)}</td>
                    <td>{formatFixedOrDash(pair.put?.vega, 2)}</td>
                  </>
                ) : (
                  <>
                    <td>{formatFixedOrDash(pair.put?.vanna, 4)}</td>
                    <td>{formatFixedOrDash(pair.put?.volga, 2)}</td>
                    <td>{formatFixedOrDash(pair.put?.charm, 4)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// SPDX-License-Identifier: AGPL-3.0-only
import { REPLAY_SIDES } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { translateMessage } from '../../i18n/translate-message'
import type { MetricRow } from './replay-trading-view'

// 一页指标表：指标 | 全部 | 多头 | 空头（TradingView 的绩效页也是 All / Long / Short 三列）。口径在悬停提示里。

export function MetricTable({
  rows,
  label,
  currency,
}: {
  rows: readonly MetricRow[]
  label: string
  currency: string
}) {
  const { t } = useLingui()
  return (
    <table className="kc-rt-table" aria-label={label}>
      <thead>
        <tr>
          <th scope="col">{t`指标（${currency}）`}</th>
          {REPLAY_SIDES.map(([side, name]) => (
            <th key={side} scope="col">
              {translateMessage(name)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} data-metric={row.id} title={row.hint}>
            <th scope="row">{row.label}</th>
            {row.cells.map((cell, index) => (
              <td key={REPLAY_SIDES[index][0]} className={cell?.tone ?? ''}>
                {cell?.text ?? '—'}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

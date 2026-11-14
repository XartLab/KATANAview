// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { formatMoneyAmount } from '@katanaview/ledger'
import type { ReconcileState, StructureBar } from './reconcile-model'
import { layoutColumns, type Column } from './structure-layout'

// 盈亏结构图（#1952，产品稿「对账与盈亏结构」）：按下单价 → 滑点 → 手续费 → 资金费 → 到手，浮动盈亏一根，最后「没对上」「OKX 账户实际」。
// 照 TradingView 策略报告的 Profit structure 柱状图（出处与读取日期见产品稿）。对上了「没对上」不画，只给一个勾；对不上画灰色斜纹，点开就是对账列表。

export function StructureChart({
  bars,
  state,
  currency,
  onOpenList,
}: {
  bars: readonly StructureBar[]
  state: ReconcileState
  currency: string
  onOpenList: () => void
}) {
  const { t } = useLingui()
  const names: Record<Column['id'], string> = {
    arrival: t`按下单价`,
    slippage: t`滑点`,
    fees: t`手续费`,
    funding: t`资金费`,
    'take-home': t`到手`,
    floating: t`浮动盈亏`,
    mismatch: t`没对上`,
    actual: t`OKX 账户实际`,
  }
  const emptyText = (column: Column): string => {
    if (column.id === 'mismatch') {
      if (state.kind === 'ok') return t`✓ 对上了`
      if (state.kind === 'incomplete') return t`没法对`
      if (state.kind === 'diff') return t`有差异，金额算不出`
      return t`还没对过`
    }
    if (column.note === 'not-implemented') return t`未实装`
    if (column.note === 'no-arrival') return t`无下单时刻价格`
    return t`没有现价`
  }
  const columns = layoutColumns(bars, state)
  const money = (value: string) => formatMoneyAmount(value, currency)
  return (
    <ol className="kc-rc-chart" aria-label={t`盈亏结构`}>
      {columns.map((column, index) => (
        <li
          key={column.id}
          className={`kc-rc-col is-${column.id}${column.box ? '' : ' is-slot'}`}
          data-column={column.id}
        >
          <span className="kc-rc-no" aria-hidden="true">
            {String(index + 1).padStart(2, '0')}
          </span>
          <span className="kc-rc-value">{column.value === null ? '' : money(column.value)}</span>
          <div className="kc-rc-plot">
            {column.box && column.id === 'mismatch' ? (
              <button
                type="button"
                className="kc-rc-bar is-hatch"
                style={{ top: `${column.box.top}%`, height: `${column.box.height}%` }}
                aria-label={t`没对上，点开看对账列表`}
                title={t`没对上，点开看对账列表`}
                onClick={onOpenList}
              />
            ) : column.box ? (
              <span
                className={`kc-rc-bar is-${column.tone}`}
                style={{ top: `${column.box.top}%`, height: `${column.box.height}%` }}
              />
            ) : (
              <span className="kc-rc-empty">{emptyText(column)}</span>
            )}
          </div>
          <span className="kc-rc-name">{names[column.id]}</span>
        </li>
      ))}
    </ol>
  )
}

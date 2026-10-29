// SPDX-License-Identifier: AGPL-3.0-only
import { formatValue, plainText } from '../format'
import type { TableColumn, TableRow } from '../table-rows'
import { useDisplayZone } from '../../time/use-display-zone'

/** toneVs：这一格比同一行的另一个数大是涨色、小是跌色，相等、缺一个或不是数不上色。 */
function toneAgainst(value: unknown, other: unknown): 'up' | 'down' | undefined {
  if (typeof value !== 'number' || typeof other !== 'number' || !Number.isFinite(value) || !Number.isFinite(other))
    return undefined
  return value > other ? 'up' : value < other ? 'down' : undefined
}

/**
 * 表格与分组列表的一格（#443）：读数照格式写；徽标按值查颜色；进度条与居中条在数的旁边画一条，数照样写出来
 * （颜色只是辅助）。居中条照 TradingView「板块表现」：中线是 0，正的往右、负的往左，长度按这一列绝对值最大的那个数（scale）。
 */
export function CellView({ column, row, scale = 1 }: { column: TableColumn; row: TableRow; scale?: number }) {
  // 时间列按显示时区写，时区变了要重画（决策记录 0023）。
  useDisplayZone()
  const value = row[column.key]
  if (column.item === 'badge') {
    const text = plainText(value)
    const tone = column.tones?.[text] ?? 'neutral'
    return <td>{text ? <span className={`kc-an-badge is-${tone}`}>{text}</span> : '—'}</td>
  }
  if (!column.format || column.format === 'text')
    return <td>{value === undefined || value === null ? '—' : (column.map?.[plainText(value)] ?? plainText(value))}</td>
  const cell = formatValue(value, column.format, { digits: column.digits, signed: column.signed })
  // unitKey：数后面接这一行另一个字段当单位；toneVs：跟这一行另一个字段比大小上色（#634 经济日历）。
  const unit = column.unitKey ? row[column.unitKey] : undefined
  const shown = typeof value === 'number' && typeof unit === 'string' ? `${cell.text}${unit}` : cell.text
  const toned = column.toneVs ? toneAgainst(value, row[column.toneVs]) : cell.tone
  const tone = toned ? ` is-${toned}` : ''
  const number = typeof value === 'number' && Number.isFinite(value) ? value : null
  if (column.item === 'bar' && number !== null) {
    const share = Math.max(0, Math.min(1, number / (column.max ?? 1)))
    return (
      <td className={`is-num is-bar${tone}`}>
        <span className="kc-an-cell-bar" aria-hidden="true">
          <span style={{ width: `${share * 100}%` }} />
        </span>
        <span className="kc-an-cell-num">{shown}</span>
      </td>
    )
  }
  if (column.item === 'centerBar' && number !== null) {
    const share = Math.min(1, Math.abs(number) / scale) * 50
    const side = number < 0 ? 'is-neg' : 'is-pos'
    return (
      <td className={`is-num is-bar${tone}`}>
        <span className="kc-an-cell-center" aria-hidden="true">
          <span className={side} style={{ width: `${share}%` }} />
        </span>
        <span className="kc-an-cell-num">{shown}</span>
      </td>
    )
  }
  return <td className={`is-num${tone}`}>{shown}</td>
}

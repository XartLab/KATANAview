// SPDX-License-Identifier: AGPL-3.0-only
import { formatValue } from '../format'
import { columnScale, type TableRow } from '../table-rows'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

/** 列表模式里一个板块的前几只成分股。 */
export type BarMember = { name: string; change: unknown }

export type BarItem = {
  row: TableRow
  name: string
  value: unknown
  /** 列表模式：上涨、下跌家数（画涨跌家数比例条）。 */
  up?: number
  down?: number
  members?: readonly BarMember[]
}

/**
 * 居中条列表（#443）：照 TradingView「板块表现」，每行名称、以中线为零的正负条、涨跌幅；条长按这一列绝对值最大的那个。
 * detailed 是长桥「热门板块」的列表模式：名称下面再画一条涨跌家数比例条（涨色在左、跌色在右）和前几只成分股及涨跌幅。
 * 给了 onRow 的行能点、能用回车（联动板块）。
 */
export function BarListView({
  items,
  detailed,
  reason,
  onRow,
  rowLabel,
}: {
  items: readonly BarItem[]
  detailed?: boolean
  reason?: string | Problem | null
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
}) {
  if (items.length === 0)
    return (
      <p className="kc-an-table-reason">
        <ReasonText reason={reason} />
      </p>
    )
  const scale = columnScale(
    items.map((item) => ({ value: item.value })),
    'value',
  )
  return (
    <ul className={`kc-an-barlist${detailed ? ' is-detailed' : ''}`}>
      {items.map((item, i) => {
        const value = typeof item.value === 'number' && Number.isFinite(item.value) ? item.value : null
        const cell = formatValue(item.value, 'percent')
        const share = value === null ? 0 : Math.min(1, Math.abs(value) / scale) * 50
        const total = (item.up ?? 0) + (item.down ?? 0)
        return (
          <li key={i}>
            <div
              className={`kc-an-barlist-row${onRow ? ' is-link' : ''}`}
              role={onRow ? 'button' : undefined}
              tabIndex={onRow ? 0 : undefined}
              aria-label={onRow && rowLabel ? rowLabel(item.row) : undefined}
              onClick={onRow ? () => onRow(item.row) : undefined}
              onKeyDown={
                onRow
                  ? (event) => {
                      if (event.key === 'Enter') onRow(item.row)
                    }
                  : undefined
              }
            >
              <span className="kc-an-barlist-name">{item.name}</span>
              <span className="kc-an-barlist-track" aria-hidden="true">
                {value !== null && value !== 0 && (
                  <span className={value < 0 ? 'is-neg' : 'is-pos'} style={{ width: `${share}%` }} />
                )}
              </span>
              <span className={`kc-an-barlist-value${cell.tone ? ` is-${cell.tone}` : ''}`}>{cell.text}</span>
            </div>
            {detailed && (
              <div className="kc-an-barlist-detail">
                {total > 0 && (
                  <span className="kc-an-barlist-breadth">
                    <span className="kc-an-barlist-ratio" aria-hidden="true">
                      <span className="is-up" style={{ flexGrow: item.up ?? 0, flexBasis: 0 }} />
                      <span className="is-down" style={{ flexGrow: item.down ?? 0, flexBasis: 0 }} />
                    </span>
                    <span className="is-up">{item.up ?? 0}</span>
                    <span className="is-down">{item.down ?? 0}</span>
                  </span>
                )}
                {item.members?.map((member) => {
                  const change = formatValue(member.change, 'percent')
                  return (
                    <span key={member.name} className="kc-an-barlist-member">
                      {member.name} <span className={change.tone ? `is-${change.tone}` : undefined}>{change.text}</span>
                    </span>
                  )
                })}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

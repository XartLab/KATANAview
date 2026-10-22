// SPDX-License-Identifier: AGPL-3.0-only
// 横条列表：每行一个名字、一条横条、一个数（按品种盈亏、按品种成交额）。可以有正有负：有负值时中间是零线，正的往右绿，负的往左红；
// 全是非负的（占比）横条从左起，一种颜色。图表包只有时间轴的图，做不了类目轴，所以这几张图在这里自己画（HTML，没有画布）。

export type RowBarItem = { id: string; label: string; value: number; text: string; title?: string }

export function RowBars({
  items,
  label,
  signed,
  empty,
}: {
  items: readonly RowBarItem[]
  label: string
  /** true：按正负上色、有零线；false：占比，一种颜色。 */
  signed: boolean
  empty: string
}) {
  if (items.length === 0) return <p className="kc-jr-empty-note">{empty}</p>
  const max = Math.max(...items.map((item) => Math.abs(item.value)), Number.MIN_VALUE)
  const hasNegative = signed && items.some((item) => item.value < 0)
  return (
    <ul className="kc-jr-rowbars" aria-label={label}>
      {items.map((item) => {
        const width = (Math.abs(item.value) / max) * 100
        return (
          <li key={item.id} title={item.title ?? `${item.label}：${item.text}`}>
            <span className="kc-jr-rowbar-name">{item.label}</span>
            <span className={`kc-jr-rowbar-track${hasNegative ? ' has-negative' : ''}`} aria-hidden="true">
              <span
                className={`kc-jr-rowbar-fill${signed ? (item.value < 0 ? ' is-down' : ' is-up') : ''}`}
                style={
                  hasNegative
                    ? item.value < 0
                      ? { right: '50%', width: `${width / 2}%` }
                      : { left: '50%', width: `${width / 2}%` }
                    : { left: 0, width: `${width}%` }
                }
              />
            </span>
            <span
              className={`kc-jr-rowbar-value${signed ? (item.value < 0 ? ' is-down' : item.value > 0 ? ' is-up' : '') : ''}`}
            >
              {item.text}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

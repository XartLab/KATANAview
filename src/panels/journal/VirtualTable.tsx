import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useRef, type ReactNode } from 'react'

// 日志面板的几张表（日志、委托、成交）共用的虚拟滚动表：行高固定，只画看得见的那一段；表头粘在上面，窄了横向滚动。
// 照 logs 面板的写法（@tanstack/react-virtual）；表头可点排序的列带 aria-sort。

export type TableColumn<T> = {
  id: string
  label: string
  /** 最窄多少像素。 */
  width: number
  /** 多出来的宽度给这一列（备注这类）。 */
  grow?: boolean
  align?: 'end'
  render: (row: T) => ReactNode
  /** 可点表头排序：当前是不是这一列在排、方向、点一下做什么。 */
  sort?: { dir: 'asc' | 'desc' | null; onSort: () => void }
}

export const ROW_HEIGHT = 28

export function VirtualTable<T>({
  label,
  columns,
  rows,
  rowKey,
  rowClass,
  rowTitle,
}: {
  label: string
  columns: readonly TableColumn<T>[]
  rows: readonly T[]
  rowKey: (row: T) => string
  rowClass?: (row: T) => string
  rowTitle?: (row: T) => string | undefined
}) {
  const scroller = useRef<HTMLDivElement>(null)
  // 返回的函数不能被 React Compiler 记忆化，只在这个组件里用，不传给别的记忆化组件。
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    // 没量到滚动区之前（第一帧、服务端渲染）按 20 行高估，量到以后以真实高度为准。
    initialRect: { width: 0, height: ROW_HEIGHT * 20 },
    getItemKey: (index) => rowKey(rows[index]),
  })
  const template = columns.map((c) => (c.grow ? `minmax(${c.width}px, 1fr)` : `${c.width}px`)).join(' ')
  const minWidth = columns.reduce((sum, c) => sum + c.width, 0)
  return (
    <div ref={scroller} className="kc-jr-table" role="table" aria-label={label} aria-rowcount={rows.length + 1}>
      <div className="kc-jr-inner" style={{ minWidth }}>
        <div className="kc-jr-head" role="row" aria-rowindex={1} style={{ gridTemplateColumns: template }}>
          {columns.map((c) => (
            <span
              key={c.id}
              role="columnheader"
              className={c.align === 'end' ? 'is-end' : undefined}
              aria-sort={
                c.sort
                  ? c.sort.dir === 'asc'
                    ? 'ascending'
                    : c.sort.dir === 'desc'
                      ? 'descending'
                      : 'none'
                  : undefined
              }
            >
              {c.sort ? (
                <button type="button" className="kc-jr-sort" onClick={c.sort.onSort}>
                  {c.label}
                  {c.sort.dir === 'asc' && <ArrowUp aria-hidden="true" />}
                  {c.sort.dir === 'desc' && <ArrowDown aria-hidden="true" />}
                </button>
              ) : (
                c.label
              )}
            </span>
          ))}
        </div>
        <div className="kc-jr-rows" role="rowgroup" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index]
            return (
              <div
                key={rowKey(row)}
                role="row"
                aria-rowindex={item.index + 2}
                className={`kc-jr-row${rowClass ? ` ${rowClass(row)}` : ''}`}
                title={rowTitle?.(row)}
                style={{ top: item.start, height: ROW_HEIGHT, gridTemplateColumns: template }}
              >
                {columns.map((c) => (
                  <span key={c.id} role="cell" className={c.align === 'end' ? 'is-end' : undefined}>
                    {c.render(row)}
                  </span>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

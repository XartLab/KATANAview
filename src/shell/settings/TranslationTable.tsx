// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { isHashId } from '../../i18n/inspect'
import type { TranslationRow } from '../../i18n/translation-rows'

// 翻译页的条目表（#1513）：照 Poedit 的条目表（源文、译文），多一列「来源」标明现在显示的是哪一层。皮肤用包里 DataGrid 的皮（.k-grid-*，#1869；kc-dt-* 留作钩子），
// 行高固定、只画看得见的一段（@tanstack/react-virtual，同 panels/kit/table/DataTable.tsx），条目上万也不卡。
// 通用的 DataTable 绑着面板的设置与列配置，这里没有面板，所以只借皮肤，不借组件。
// 语义是 ARIA grid：焦点停在表上，aria-activedescendant 指着选中的行；↑↓ Home End 移动。

const ROW_HEIGHT = 24
const TEMPLATE = 'minmax(110px, 1fr) minmax(120px, 1.4fr) minmax(120px, 1.4fr) 96px'

export function TranslationTable({
  rows,
  selected,
  onSelect,
}: {
  rows: readonly TranslationRow[]
  selected: string | null
  onSelect: (id: string) => void
}) {
  const { t } = useLingui()
  const prefix = useId()
  const scroller = useRef<HTMLDivElement>(null)
  // 返回的函数不能被 React Compiler 记忆化，只在这个组件里用，不传给别的记忆化组件。
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 0, height: ROW_HEIGHT * 12 },
    getItemKey: (index) => rows[index].id,
  })
  const at = selected === null ? -1 : rows.findIndex((row) => row.id === selected)
  useEffect(() => {
    if (at >= 0) virtualizer.scrollToIndex(at, { align: 'auto' })
    // 只在选中的那一行变了（或表换了一批行）时跟着滚，行内容变了不拉回用户滚开的位置
    // oxlint-disable-next-line react/exhaustive-deps
  }, [selected, rows])

  const originLabel = (row: TranslationRow): string =>
    row.origin === 'user'
      ? t`用户`
      : row.origin === 'pack'
        ? (row.pack ?? t`扩展包`)
        : row.origin === 'builtin'
          ? t`内置`
          : t`源文回退`
  const idLabel = (id: string) => (isHashId(id) ? `#${id}` : id)

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = ({ ArrowUp: -1, ArrowDown: 1 } as const)[event.key as 'ArrowUp' | 'ArrowDown']
    let next = -1
    if (step) next = Math.min(rows.length - 1, Math.max(0, (at < 0 ? (step > 0 ? -1 : rows.length) : at) + step))
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = rows.length - 1
    else if (event.key === 'PageDown') next = Math.min(rows.length - 1, Math.max(at, 0) + 10)
    else if (event.key === 'PageUp') next = Math.max(0, Math.max(at, 0) - 10)
    if (next < 0 || rows.length === 0) return
    event.preventDefault()
    onSelect(rows[next].id)
  }

  return (
    <div className="k-grid kc-dt kc-tr-table">
      <div
        className="k-grid-body kc-dt-grid"
        tabIndex={0}
        role="grid"
        aria-label={t`翻译条目：上下键挑一条`}
        aria-rowcount={rows.length + 1}
        aria-activedescendant={at >= 0 ? `${prefix}-${at}` : undefined}
        onKeyDown={onKeyDown}
      >
        <div ref={scroller} className="k-grid-scroll kc-dt-scroll">
          <div className="k-grid-inner kc-dt-inner">
            <div
              role="row"
              aria-rowindex={1}
              className="k-grid-head kc-dt-head"
              style={{ gridTemplateColumns: TEMPLATE }}
            >
              {[t`id`, t`源文`, t`译文`, t`来源`].map((title, index) => (
                <div key={index} role="columnheader" className="k-grid-col kc-dt-col">
                  <span className="kc-tr-head">{title}</span>
                </div>
              ))}
            </div>
            <div className="k-grid-rows kc-dt-rows" role="rowgroup" style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((item) => {
                const row = rows[item.index]
                const isSelected = row.id === selected
                return (
                  <div
                    key={row.id}
                    id={`${prefix}-${item.index}`}
                    role="row"
                    aria-rowindex={item.index + 2}
                    aria-selected={isSelected}
                    data-row={row.id}
                    className={`k-grid-row is-interactive kc-dt-row${isSelected ? ' is-selected is-cursor' : ''}${row.problem ? ' has-problem' : ''}`}
                    style={{ top: item.start, height: ROW_HEIGHT, gridTemplateColumns: TEMPLATE }}
                    onClick={() => onSelect(row.id)}
                  >
                    <div role="gridcell" className="k-grid-cell kc-dt-cell is-muted" title={row.id}>
                      {idLabel(row.id)}
                    </div>
                    <div role="gridcell" className="k-grid-cell kc-dt-cell" title={row.source ?? undefined}>
                      {row.source ?? ''}
                    </div>
                    <div role="gridcell" className="k-grid-cell kc-dt-cell" title={row.current}>
                      {row.current}
                    </div>
                    <div
                      role="gridcell"
                      className={`k-grid-cell kc-dt-cell kc-tr-origin${row.origin === 'user' ? ' is-user' : ''}`}
                      data-origin={row.origin}
                    >
                      {originLabel(row)}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

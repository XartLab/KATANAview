// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import type { WatchlistSection } from '../kit/watchlists'
import { formatChange } from '../kit/watchlist-model'
import { watchlistName } from '../kit/watchlist-name'

// 自选的分组标题行（照 TradingView 自选的 section，2026-10-26 读自其帮助文章与网页版自选）：左边折叠箭头、组名，
// 后面是组里几个品种；组内平均 24h 涨跌（TSP 分组的平均涨跌，#305 ②，等权、只算有行情的品种）落在「24h 涨跌」那一列下面，跟品种行的数对齐。
// 点这一行（组名以外）折叠 / 展开，双击组名改名（Enter 存、Esc 不改）；右键菜单在表上（WatchlistTable）。拖品种落在这一行的下半是进这个分组的最前面，
// 上半是上一个分组的末尾，横线由父组件按 drop 画。

type Props = {
  section: WatchlistSection
  total: number
  average: number | null
  rowIndex: number
  /** 显示着的列（id），平均涨跌落在「24h 涨跌」那一列下面，那一列关了就落在最后一列。 */
  columns: readonly string[]
  editing: boolean
  /** 程序按资产类 / 交易所算出来的组标题：不折叠、不改名、不接拖放。 */
  readOnly?: boolean
  /** 拖动时横线画在这一行的上边（before）还是下边（after）。 */
  drop: 'before' | 'after' | null
  onToggle: () => void
  onStartEdit: () => void
  /** 返回 false 时留在编辑里（名字不合法，父组件已经说了为什么）。 */
  onRename: (name: string) => boolean
  onCancelEdit: () => void
  /** 能拖时给；不给标题行不能拖。 */
  onDragStart?: (event: DragEvent<HTMLElement>) => void
  onDragEnd?: () => void
  onDragOver: (event: DragEvent<HTMLElement>) => void
  onDrop: (event: DragEvent<HTMLElement>) => void
}

export function WatchlistSectionRow({
  section,
  total,
  average,
  rowIndex,
  columns,
  editing,
  readOnly = false,
  drop,
  onToggle,
  onStartEdit,
  onRename,
  onCancelEdit,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: Props) {
  const { t } = useLingui()
  const [draft, setDraft] = useState(watchlistName(section))
  const input = useRef<HTMLInputElement>(null)
  // 双击改名、新加分组时马上能打字：进编辑时聚焦并全选。
  useEffect(() => {
    if (!editing) return
    input.current?.focus()
    input.current?.select()
  }, [editing])
  // 每次进编辑都从现在的名字开始：跟上一次的 editing 比，在渲染时调整。
  const [wasEditing, setWasEditing] = useState(editing)
  if (editing !== wasEditing) {
    setWasEditing(editing)
    if (editing) setDraft(watchlistName(section))
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') onRename(draft)
    if (event.key === 'Escape') onCancelEdit()
  }
  const tone = average === null || average === 0 ? '' : average > 0 ? ' is-up' : ' is-down'
  const name = watchlistName(section)
  const avgColumn = columns.includes('change') ? 'change' : columns[columns.length - 1]
  const avg = (
    <span className={`kc-wl-section-avg${tone}`} title={t`组内平均 24h 涨跌：组里有行情的品种等权平均`}>
      <span className="kc-visually-hidden">{t`平均涨跌`}</span>
      {average === null ? '—' : formatChange(average)}
    </span>
  )
  return (
    <div
      role="row"
      aria-rowindex={rowIndex}
      data-section={section.id}
      className={`kc-wl-section${drop ? ` is-drop-${drop}` : ''}${readOnly ? ' is-auto' : ''}`}
      title={readOnly ? undefined : t`点一下折叠或展开`}
      onClick={editing || readOnly ? undefined : onToggle}
      draggable={!readOnly && !editing && onDragStart !== undefined}
      onDragStart={readOnly ? undefined : onDragStart}
      onDragEnd={readOnly ? undefined : onDragEnd}
      onDragOver={readOnly ? undefined : onDragOver}
      onDrop={readOnly ? undefined : onDrop}
    >
      <div role="gridcell" className="kc-wl-section-cell">
        {/* 点击冒到行上折叠（行的 onClick），按钮只给键盘与读屏一个落点。 */}
        {!readOnly && (
          <button
            type="button"
            className="kc-wl-section-caret"
            aria-expanded={!section.collapsed}
            aria-label={section.collapsed ? t`展开分组「${name}」` : t`折叠分组「${name}」`}
          >
            {section.collapsed ? <ChevronRight aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
          </button>
        )}
        {editing ? (
          <input
            className="k-in sm kc-wl-section-input"
            ref={input}
            aria-label={t`分组名`}
            maxLength={64}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKey}
            onBlur={() => {
              if (!onRename(draft)) onCancelEdit()
            }}
            onClick={(event) => event.stopPropagation()}
          />
        ) : (
          <b
            className="kc-wl-section-name"
            title={readOnly ? undefined : t`双击改名`}
            // 单击组名不折叠：双击改名的头两下不该先把组折起来又展开。
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => {
              event.stopPropagation()
              if (!readOnly) onStartEdit()
            }}
          >
            {watchlistName(section)}
          </b>
        )}
        <span className="kc-wl-section-count" title={t`组里 ${total} 个品种`}>
          {total}
          <span className="kc-visually-hidden">{t`个品种`}</span>
        </span>
        {avgColumn === columns[0] && avg}
      </div>
      {columns.slice(1).map((column) => (
        <div key={column} role="gridcell" className="kc-wl-section-num">
          {column === avgColumn && avg}
        </div>
      ))}
    </div>
  )
}

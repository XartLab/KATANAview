// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { TextInput } from '../../ui/TextInput'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import type { WatchlistSection } from '../kit/symbol/watchlists'
import { formatChange, type GroupStatKey, type GroupStats } from '../kit/symbol/watchlist-model'
import { watchlistName } from '../kit/symbol/watchlist-name'

// 自选的分组标题行（照 TradingView 自选的 section，2026-10-26 读自其帮助文章与网页版自选）：左边折叠箭头、组名，
// 后面是组里几个品种；组内平均 24h 涨跌（TSP 分组的平均涨跌，#305 ②，等权、只算有行情的品种）落在「24h 涨跌」那一列下面，跟品种行的数对齐。
// 点这一行（组名以外）折叠 / 展开，双击组名改名（Enter 存、Esc 不改）；右键菜单在表上（WatchlistTable）。拖品种落在这一行的下半是进这个分组的最前面，
// 上半是上一个分组的末尾，横线由父组件按 drop 画。

type Props = {
  section: WatchlistSection
  total: number
  average: number | null
  /** 标题行上显示组内哪一个统计（W13）；不给是等权平均。stats 是整组的数（不管筛选）。 */
  stat?: { key: GroupStatKey; stats: GroupStats }
  rowIndex: number
  /** 显示着的列（id），平均涨跌落在「24h 涨跌」那一列下面，那一列关了就落在最后一列。 */
  columns: readonly string[]
  editing: boolean
  /** 拖动时横线画在这一行的上边（before）还是下边（after）。 */
  drop: 'before' | 'after' | null
  onToggle: () => void
  onStartEdit: () => void
  /** 返回 false 时留在编辑里（名字不合法，父组件已经说了为什么）。 */
  onRename: (name: string) => boolean
  onCancelEdit: () => void
  onDragOver: (event: DragEvent<HTMLElement>) => void
  onDrop: (event: DragEvent<HTMLElement>) => void
}

export function WatchlistSectionRow({
  section,
  total,
  average,
  stat,
  rowIndex,
  columns,
  editing,
  drop,
  onToggle,
  onStartEdit,
  onRename,
  onCancelEdit,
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
  /** 标题行上那个统计怎么写：名字（读屏）、悬停的话、数（决定颜色）与字。 */
  const statView = (
    stat: Props['stat'],
    average: number | null,
  ): { name: string; title: string; value: number | null; text: string } => {
    const key = stat?.key ?? 'avg'
    const stats = stat?.stats
    const pct = (value: number | null | undefined) =>
      value === null || value === undefined ? '—' : formatChange(value)
    switch (key) {
      case 'median':
        return {
          name: t`中位涨跌`,
          title: t`组内中位 24h 涨跌：组里有行情的品种取中间那只`,
          value: stats?.median ?? null,
          text: pct(stats?.median),
        }
      case 'up': {
        const up = stats?.up ?? 0
        const count = stats?.count ?? 0
        return {
          name: t`上涨占比`,
          title: t`组内上涨占比：${count} 只有行情的品种里 ${up} 只在涨`,
          value: stats?.upShare === null || stats?.upShare === undefined ? null : stats.upShare - 50,
          text: stats?.upShare === null || stats?.upShare === undefined ? '—' : `${Math.round(stats.upShare)}%`,
        }
      }
      case 'best':
      case 'worst': {
        const pick = key === 'best' ? stats?.best : stats?.worst
        const code = pick?.code ?? ''
        return {
          name: key === 'best' ? t`最强` : t`最弱`,
          title: pick ? (key === 'best' ? t`组内涨得最多的：${code}` : t`组内跌得最多的：${code}`) : t`组里还没有行情`,
          value: pick?.change ?? null,
          text: pct(pick?.change),
        }
      }
      default:
        return {
          name: t`平均涨跌`,
          title: t`组内平均 24h 涨跌：组里有行情的品种等权平均`,
          value: average,
          text: pct(average),
        }
    }
  }
  const shown = statView(stat, average)
  const tone = shown.value === null || shown.value === 0 ? '' : shown.value > 0 ? ' is-up' : ' is-down'
  const name = watchlistName(section)
  const avgColumn = columns.includes('change') ? 'change' : columns[columns.length - 1]
  const avg = (
    <span className={`kc-wl-section-avg${tone}`} title={shown.title}>
      <span className="kc-visually-hidden">{shown.name}</span>
      {shown.text}
    </span>
  )
  return (
    <div
      role="row"
      aria-rowindex={rowIndex}
      data-section={section.id}
      className={`kc-wl-section${drop ? ` is-drop-${drop}` : ''}`}
      title={t`点一下折叠或展开`}
      onClick={editing ? undefined : onToggle}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div role="gridcell" className="kc-wl-section-cell">
        {/* 点击冒到行上折叠（行的 onClick），按钮只给键盘与读屏一个落点。 */}
        <Button
          variant="icon"
          size="icon"
          className="kc-wl-section-caret"
          aria-expanded={!section.collapsed}
          aria-label={section.collapsed ? t`展开分组「${name}」` : t`折叠分组「${name}」`}
        >
          {section.collapsed ? <ChevronRight aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
        </Button>
        {editing ? (
          <TextInput
            size="sm"
            className="kc-wl-section-input"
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
            title={t`双击改名`}
            // 单击组名不折叠：双击改名的头两下不该先把组折起来又展开。
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => {
              event.stopPropagation()
              onStartEdit()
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

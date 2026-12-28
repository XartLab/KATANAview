// SPDX-License-Identifier: AGPL-3.0-only
import { Kbd } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ArrowDown, ArrowUp, Search, Shuffle, Star, X } from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { MARKET_SCOPES, type MarketScope } from '../../panels/catalog'
import type { MyWorkspaceTemplate } from '../../panels/kit/host'
import { Button } from '../../ui/Button'
import { CellThumb } from '../../ui/CellThumb'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { IconButton } from '../../ui/IconButton'
import { Segmented } from '../../ui/Segmented'
import { TemplateCard } from '../../ui/TemplateCard'
import { TextInput } from '../../ui/TextInput'
import {
  featuredEntries,
  groupShortName,
  libraryEntries,
  matchedTools,
  queryLibrary,
  type LibraryEntry,
  type LibrarySort,
  type LibraryTag,
} from '../../workspace/templates/template-library'
import { templateGroupsFor } from '../../workspace/templates/templates'

// 模板库（#2723，对齐复盘吧首页模板库 Z106，84x.cn `/`，只看思路，不拷代码）：「新建 › 从模板新建 › 浏览全部模板…」打开。
// 搜索、标签（多选取并集）、四种排序、卡片 / 列表两种看法、收藏、精选；新建仍走 controller.createWorkspaceFromTemplate（模板 → buildLayout 那条路）。
// 键盘：打开即聚焦搜索框；↓ 进卡片，方向键在卡片间移动，Enter 照它新建，/ 回到搜索，Esc 关闭。
// 标题前不画状态灯（ConsoleDialog 的 plain）：模板库没有状态可说，灯常灭只是个孤立的点；份数只写在底栏，不在标题栏重复。
// 卡片之间移动、切换标签与排序都不加动效（一天几十上百次的操作，见 .claude/skills/animate 第 1 步）；只有悬停换底色走 --dur-hover。

type View = 'cards' | 'list'

// 随机排序的种子：每次打开对话框换一个（组件挂载时取一次），「换一批」再换。
const freshSeed = () => Math.floor(Math.random() * 2 ** 31)

/** 「最近用过」的时间：今天写时分，今年写月日，更早写年月日；没用过是「—」。 */
function usedAt(at: number | undefined, now: number): string {
  if (at === undefined) return '—'
  const date = new Date(at)
  const today = new Date(now)
  const pad = (value: number) => String(value).padStart(2, '0')
  if (date.toDateString() === today.toDateString()) return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return date.getFullYear() === today.getFullYear() ? day : `${date.getFullYear()}-${day}`
}

/** 方向键在卡片间移动：左右按 DOM 次序，上下找上一行 / 下一行里横向离得最近的那张（精选与全部两段连着走）。 */
function neighbour(items: readonly HTMLElement[], from: number, key: string, grid: boolean): number {
  if (key === 'ArrowLeft' || (!grid && key === 'ArrowUp')) return Math.max(0, from - 1)
  if (key === 'ArrowRight' || (!grid && key === 'ArrowDown')) return Math.min(items.length - 1, from + 1)
  const rects = items.map((item) => item.getBoundingClientRect())
  const here = rects[from]
  const centre = here.left + here.width / 2
  const down = key === 'ArrowDown'
  const rows = rects
    .map((rect, index) => ({ rect, index }))
    .filter(({ rect }) => (down ? rect.top > here.top + 1 : rect.top < here.top - 1))
  if (rows.length === 0) return from
  const rowTop = down ? Math.min(...rows.map(({ rect }) => rect.top)) : Math.max(...rows.map(({ rect }) => rect.top))
  const row = rows.filter(({ rect }) => Math.abs(rect.top - rowTop) < 1)
  return row.reduce((best, item) =>
    Math.abs(item.rect.left + item.rect.width / 2 - centre) < Math.abs(best.rect.left + best.rect.width / 2 - centre)
      ? item
      : best,
  ).index
}

export function TemplateLibraryDialog({
  market,
  myTemplates,
  favorites,
  recents,
  onToggleFavorite,
  onPick,
  onRemoveMine,
  onClose,
}: {
  /** 当前工作区的市场：对口的分组排在推荐序前面。 */
  market: MarketScope
  myTemplates: readonly MyWorkspaceTemplate[]
  favorites: readonly string[]
  recents: Readonly<Record<string, number>>
  onToggleFavorite: (templateId: string) => void
  /** 照这份模板新建；建成了宿主关掉对话框。 */
  onPick: (templateId: string) => void
  onRemoveMine: (templateId: string) => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const [text, setText] = useState('')
  const [tags, setTags] = useState<ReadonlySet<LibraryTag>>(new Set())
  const [sort, setSort] = useState<LibrarySort>('recommend')
  const [reverse, setReverse] = useState(false)
  const [view, setView] = useState<View>('cards')
  const [seed, setSeed] = useState(freshSeed)
  const [now] = useState(() => Date.now())
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)

  const entries = useMemo(() => libraryEntries(market, myTemplates), [market, myTemplates])
  const memory = useMemo(() => ({ favorites: new Set(favorites), recents }), [favorites, recents])
  const shown = queryLibrary(entries, { text, tags, sort, reverse, seed }, memory)
  const idle = text.trim() === '' && tags.size === 0
  const featured = idle && view === 'cards' ? featuredEntries(entries, memory) : []

  // 标签：已收藏、我的模板（有才列），其后按推荐序的分组（有模板的才列）；每个标签带它下面有几份。
  const tagList: { id: LibraryTag; name: string; count: number }[] = [
    { id: 'favorites', name: t`已收藏`, count: entries.filter((entry) => memory.favorites.has(entry.id)).length },
    ...(entries.some((entry) => entry.mine)
      ? [{ id: 'mine' as const, name: groupShortName('mine'), count: entries.filter((entry) => entry.mine).length }]
      : []),
    ...templateGroupsFor(market)
      .map((group) => ({
        id: group.id,
        name: groupShortName(group.id),
        count: entries.filter((entry) => entry.group === group.id).length,
      }))
      .filter((tag) => tag.count > 0),
  ]

  const toggleTag = (id: LibraryTag) =>
    setTags((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const clearFilters = () => {
    setText('')
    setTags(new Set())
    search.current?.focus()
  }
  const pickSort = (next: LibrarySort) => {
    setReverse(next === sort ? !reverse : false)
    setSort(next)
  }

  const marketName = (scope: MarketScope | null) =>
    scope === null ? t`不限市场` : (MARKET_SCOPES.find((item) => item.id === scope)?.name ?? scope)
  const toolCount = (entry: LibraryEntry) => t`${entry.tools.length} 个工具`
  const starLabel = (entry: LibraryEntry) =>
    memory.favorites.has(entry.id) ? t`取消收藏：${entry.name}` : t`收藏：${entry.name}`
  const hintFor = (entry: LibraryEntry) => {
    const tools = matchedTools(entry, text)
    return tools.length > 0 ? t`含 ${tools.join('、')}` : undefined
  }

  // 键盘焦点：只有当前那张 tabIndex 0（没有当前的就是第一张），Tab 从搜索框进来正好落在它上面。
  const keys = [...featured.map((entry) => `f:${entry.id}`), ...shown.map((entry) => `a:${entry.id}`)]
  const focusKey = activeKey !== null && keys.includes(activeKey) ? activeKey : (keys[0] ?? null)
  const navItems = () => [...(results.current?.querySelectorAll<HTMLElement>('[data-nav]') ?? [])]
  const focusFirst = () => {
    const first = navItems()[0]
    if (!first) return
    setActiveKey(first.dataset.nav ?? null)
    first.focus()
  }
  const onResultsKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (event.key === '/') {
      event.preventDefault()
      search.current?.focus()
      search.current?.select()
      return
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const items = navItems()
    const from = items.findIndex((item) => item === target || item.parentElement?.contains(target))
    if (from < 0) return
    event.preventDefault()
    if (event.key === 'ArrowUp' && from === 0) return search.current?.focus()
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : neighbour(items, from, event.key, view === 'cards')
    if (to === from && event.key === 'ArrowUp' && view === 'cards') return search.current?.focus()
    setActiveKey(items[to].dataset.nav ?? null)
    items[to].focus()
    items[to].scrollIntoView({ block: 'nearest' })
  }

  const card = (entry: LibraryEntry, section: 'f' | 'a') => {
    const key = `${section}:${entry.id}`
    return (
      <TemplateCard
        key={key}
        navKey={key}
        name={entry.name}
        description={entry.description}
        hint={section === 'a' ? hintFor(entry) : undefined}
        compact={section === 'f'}
        tags={[entry.groupName, marketName(entry.market)]}
        count={toolCount(entry)}
        thumb={<CellThumb cells={entry.cells} />}
        starred={memory.favorites.has(entry.id)}
        starLabel={starLabel(entry)}
        onToggleStar={() => onToggleFavorite(entry.id)}
        {...(entry.mine ? { removeLabel: t`删除模板：${entry.name}`, onRemove: () => onRemoveMine(entry.id) } : {})}
        onOpen={() => onPick(entry.id)}
        active={focusKey === key}
        current={activeKey === key}
      />
    )
  }

  const sortHead = (id: LibrarySort, label: string, className?: string) => {
    const on = sort === id
    return (
      <th scope="col" className={className} aria-sort={on ? (reverse ? 'descending' : 'ascending') : undefined}>
        <button type="button" className="kc-tlib-head" onClick={() => pickSort(id)}>
          {label}
          {on ? reverse ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" /> : null}
        </button>
      </th>
    )
  }

  const empty =
    shown.length === 0 ? (
      <div className="kc-tlib-empty" role="status">
        <p>
          {text.trim() !== ''
            ? t`没有匹配「${text.trim()}」的模板`
            : tags.size === 1 && tags.has('favorites')
              ? t`还没有收藏的模板：点卡片名字右边的星收藏`
              : t`这些标签下没有模板`}
        </p>
        <Button size="sm" onClick={clearFilters}>
          {t`清除筛选`}
        </Button>
      </div>
    ) : null

  return (
    <ConsoleDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`模板库`}
      plain
      description={t`搜索、筛选、收藏模板，选一份照它新建工作区`}
      width={1080}
      height={760}
      initialFocus={search}
      className="kc-tlib"
      footer={
        <>
          <span className="kc-tlib-status" role="status">
            {idle ? t`共 ${entries.length} 份` : t`共 ${shown.length} 份 / ${entries.length}`}
          </span>
          <span className="k-spacer" />
          <span className="kc-tlib-keys">
            <span>
              <Kbd parts={['↑', '↓', '←', '→']} label={t`方向键`} /> {t`移动`}
            </span>
            <span>
              <Kbd parts={['Enter']} label="Enter" /> {t`新建`}
            </span>
            <span>
              <Kbd parts={['/']} label="/" /> {t`搜索`}
            </span>
            <span>
              <Kbd parts={['Esc']} label="Esc" /> {t`关闭`}
            </span>
          </span>
        </>
      }
    >
      <div className="kc-tlib-body">
        <div className="kc-tlib-bar">
          <div className="kc-tlib-search">
            <Search aria-hidden="true" />
            <TextInput
              ref={search}
              type="search"
              aria-label={t`搜索模板`}
              placeholder={t`搜模板名、说明或里面的工具，如「龙虎榜」`}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  focusFirst()
                } else if (event.key === 'Enter') {
                  event.preventDefault()
                  const first = shown[0]
                  if (first) onPick(first.id)
                }
              }}
            />
            {text !== '' && (
              <IconButton
                className="kc-tlib-clear"
                label={t`清空搜索`}
                onClick={() => {
                  setText('')
                  search.current?.focus()
                }}
              >
                <X />
              </IconButton>
            )}
          </div>
          <Segmented
            size="sm"
            label={t`排序`}
            value={sort === 'tools' ? null : sort}
            options={[
              ['recommend', t`推荐`],
              ['recent', t`最近用过`],
              ['name', t`名称`],
              ['random', t`随机`],
            ]}
            onValue={(next) => {
              setSort(next as LibrarySort)
              setReverse(false)
            }}
          />
          {sort === 'random' && (
            <Button size="sm" onClick={() => setSeed(freshSeed())}>
              <Shuffle aria-hidden="true" />
              {t`换一批`}
            </Button>
          )}
          <Segmented
            size="sm"
            label={t`看法`}
            value={view}
            options={[
              ['cards', t`卡片`],
              ['list', t`列表`],
            ]}
            onValue={(next) => setView(next as View)}
          />
        </div>
        <div className="kc-tlib-tags" role="group" aria-label={t`按标签筛选`}>
          <button
            type="button"
            className="kc-tlib-tag"
            aria-pressed={tags.size === 0}
            onClick={() => setTags(new Set())}
          >
            {t`全部`}
            <span className="kc-tlib-tag-count">{entries.length}</span>
          </button>
          {tagList.map((tag) => (
            <button
              key={tag.id}
              type="button"
              className="kc-tlib-tag"
              aria-pressed={tags.has(tag.id)}
              onClick={() => toggleTag(tag.id)}
            >
              {tag.id === 'favorites' && <Star aria-hidden="true" />}
              {tag.name}
              <span className="kc-tlib-tag-count">{tag.count}</span>
            </button>
          ))}
        </div>
        <div
          className="kc-tlib-results"
          ref={results}
          onKeyDown={onResultsKey}
          onFocus={(event) => {
            // 焦点落到哪张（鼠标点、Tab 进星）就记成当前那张：下一次方向键从它走。
            const holder = (event.target as HTMLElement).closest('.kc-tcard, tr')
            const nav = holder?.querySelector<HTMLElement>('[data-nav]')?.dataset.nav
            if (nav) setActiveKey(nav)
          }}
        >
          {featured.length > 0 && (
            <section className="kc-tlib-section" aria-labelledby="kc-tlib-featured">
              <h3 className="kc-tlib-section-head" id="kc-tlib-featured">
                {t`精选`}
                <span className="kc-tlib-section-note">{t`按产品分组挑的，不是热度`}</span>
              </h3>
              <div className="kc-tlib-grid is-featured" role="list" aria-label={t`精选`}>
                {featured.map((entry) => card(entry, 'f'))}
              </div>
            </section>
          )}
          {view === 'cards' ? (
            <section className="kc-tlib-section" aria-labelledby="kc-tlib-all">
              {featured.length > 0 && (
                <h3 className="kc-tlib-section-head" id="kc-tlib-all">
                  {t`全部模板`}
                </h3>
              )}
              {empty ?? (
                <div className="kc-tlib-grid" role="list" aria-label={t`模板`}>
                  {shown.map((entry) => card(entry, 'a'))}
                </div>
              )}
            </section>
          ) : (
            (empty ?? (
              <table className="kc-tlib-table">
                <thead>
                  <tr>
                    <th scope="col" className="kc-tlib-col-star">
                      <span className="kc-visually-hidden">{t`收藏`}</span>
                    </th>
                    {sortHead('name', t`名字`)}
                    {sortHead('recommend', t`分组`, 'kc-tlib-col-group')}
                    {sortHead('tools', t`工具数`, 'kc-tlib-col-num')}
                    {sortHead('recent', t`最近用过`, 'kc-tlib-col-num')}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((entry) => {
                    const key = `a:${entry.id}`
                    const starred = memory.favorites.has(entry.id)
                    const hint = hintFor(entry)
                    return (
                      <tr key={key} className={activeKey === key ? 'is-current' : undefined}>
                        <td className="kc-tlib-col-star">
                          <button
                            type="button"
                            className={`kc-tcard-icon kc-tcard-star${starred ? ' is-on' : ''}`}
                            tabIndex={focusKey === key ? 0 : -1}
                            aria-pressed={starred}
                            aria-label={starLabel(entry)}
                            title={starLabel(entry)}
                            onClick={() => onToggleFavorite(entry.id)}
                          >
                            <Star />
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="kc-tlib-row-main"
                            data-nav={key}
                            tabIndex={focusKey === key ? 0 : -1}
                            onClick={() => onPick(entry.id)}
                            title={entry.description}
                          >
                            <CellThumb cells={entry.cells} size="sm" />
                            <span className="kc-tlib-row-name">{entry.name}</span>
                            {hint && <span className="kc-tlib-row-hint">{hint}</span>}
                          </button>
                        </td>
                        <td className="kc-tlib-col-group">
                          {entry.groupName} · {marketName(entry.market)}
                        </td>
                        <td className="kc-tlib-col-num">{entry.tools.length}</td>
                        <td className="kc-tlib-col-num">{usedAt(recents[entry.id], now)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ))
          )}
        </div>
      </div>
    </ConsoleDialog>
  )
}

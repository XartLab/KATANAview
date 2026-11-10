// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connection'
import { useSelector } from '@tanstack/react-store'
import { Search, X } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { anyConnected, useDirectory, useLiveQuotes } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSections, watchlistSymbols } from '../kit/watchlists'
import { GROUP_BYS, groupRows, watchRow, type GroupBy, type RowFilter } from '../kit/watchlist-model'
import { WatchlistTable } from './WatchlistTable'
import { watchlistName } from '../kit/watchlist-name'
import { filterLabel, filterValue, type FilterKind } from './watchlist-filters'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'

// 自选主体：列表里的品种拼上品种目录（名字、类型、精度）与实时 24 小时行情，按筛选与排序显示成表（WatchlistTable）。
// 列表不要连接也能看能改：数据源没连时价格都是「—」，上面一行说明。搜索框照 OpenMarket 在品种列上面，只筛这个面板看到的行，
// 不存。没联动时点一行打不开图，下面一行说明。列表有分组（#468）时按组显示，排序在组内排。

export function WatchlistBody({ ctx }: { ctx: PanelContext }) {
  useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const list = resolveWatchlist(lists, ctx.settings.list)
  const refs = watchlistSymbols(list)
  const directory = useDirectory(connections)
  const live = useLiveQuotes(refs, connections)
  const anyOn = anyConnected(connections)
  const [typed, setText] = useState('')
  // 搜索框默认收着（在「⋮」菜单里打开）；收着时搜过的字不再筛。
  const searchOpen = ctx.settings.search === true
  const text = searchOpen ? typed : ''
  const searchInput = useRef<HTMLInputElement>(null)
  // 提示记着是哪个列表的：换了列表，上一句就不显示了。
  const [said, setSaid] = useState<{ list: string; text: string; bad: boolean } | null>(null)
  const message = said?.list === list.id ? said : null
  const table = useRef<HTMLDivElement>(null)

  // 菜单关上后焦点会回到「⋮」按钮：等它回去以后再把焦点放进搜索框。
  useEffect(() => {
    if (!searchOpen) return
    const timer = setTimeout(() => searchInput.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [searchOpen])

  const rowOf = (ref: string) => {
    // 数据源断开了，留着的旧价不算。
    const connected = sourceFor(ref, connections) !== null
    return watchRow(
      ref,
      directory?.byRef.get(ref),
      connected ? (live.get(ref) ?? directory?.quotes.get(ref) ?? null) : null,
    )
  }
  const filter: RowFilter = {
    text,
    assetClass: String(ctx.settings.assetClass ?? 'all'),
    venue: String(ctx.settings.venue ?? 'all'),
    product: String(ctx.settings.product ?? 'all'),
  }
  const groupBy: GroupBy = GROUP_BYS.find((item) => item === ctx.settings.groupBy) ?? 'custom'
  // 自动分组的折叠不存进列表（组是算出来的），记在面板里；换列表或换分组依据都从头来（组 id 里带着依据）。
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const toggleFolded = (id: string) =>
    setFolded((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const groups = groupRows(list, rowOf, filter, ctx.settings.rowMode === 'aggregated', groupBy, folded)
  const shown = groups.reduce((sum, group) => sum + group.rows.length, 0)
  const sectioned = watchlistSections(list).length > 0
  const filtered =
    text.trim() !== '' || filter.assetClass !== 'all' || filter.venue !== 'all' || filter.product !== 'all'
  const listName = watchlistName(list)
  const clearFilters = () => {
    setText('')
    for (const key of ['assetClass', 'venue', 'product']) ctx.dispatch({ type: 'set', key, value: 'all' })
  }
  const closeSearch = () => {
    setText('')
    ctx.dispatch({ type: 'set', key: 'search', value: false })
  }
  // 筛选收进了「⋮」菜单，工具条上不再有亮着的 chip：筛着的时候这里写一行，免得不知道为什么少了行。
  const activeFilters = (['assetClass', 'venue', 'product'] as FilterKind[]).filter(
    (kind) => filterValue(ctx, kind) !== 'all',
  )
  const addSymbols = () => ctx.openDialog({ type: 'instruments', mode: 'watchlist', list: list.id })
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (text) setText('')
      else closeSearch()
    }
    // 往下进表：接着用上下键挑。
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      table.current?.focus()
    }
  }

  let content
  if (refs.length === 0 && !sectioned && !anyOn) {
    // 没连数据源也就没处搜品种：写一句状态，不放按钮。连上第一个数据源时会用它的主要品种填上（store 的 seedEmptyWatchlist）。
    content = <PanelState title={t`连上行情后放入主要品种`} />
  } else if (refs.length === 0 && !sectioned) {
    content = (
      <PanelState title={t`「${listName}」还没有品种`} actions={<Button onClick={addSymbols}>{t`添加品种…`}</Button>}>
        <p>{t`在品种搜索里点一下加一个，可以连着加几个。`}</p>
      </PanelState>
    )
  } else if (shown === 0 && filtered) {
    content = (
      <PanelState title={t`没有匹配的品种`} actions={<Button onClick={clearFilters}>{t`清除筛选`}</Button>}>
        <p>{t`列表里有 ${plural(refs.length, { other: '# 个品种' })}，都被搜索或筛选挡住了。`}</p>
      </PanelState>
    )
  } else {
    content = (
      <WatchlistTable
        key={list.id}
        ctx={ctx}
        list={list}
        lists={lists}
        groups={groups}
        tableRef={table}
        onAdd={addSymbols}
        onMessage={(next, bad) => setSaid({ list: list.id, text: next, bad })}
        filtered={filtered}
        regrouped={groupBy !== 'custom'}
        onToggleAuto={toggleFolded}
      />
    )
  }

  return (
    <div className="kc-wl">
      {!anyOn && refs.length > 0 && (
        <div className="kc-wl-note" role="status">
          <span>{t`没连数据源，价格都不显示。`}</span>
          <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections' })}>
            {t({ message: '连接…', context: 'button' })}
          </Button>
        </div>
      )}
      {searchOpen && (
        <label className="kc-wl-search">
          <Search aria-hidden="true" />
          <input
            ref={searchInput}
            aria-label={t`在「${listName}」里搜索`}
            placeholder={t`搜索品种…`}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onSearchKey}
          />
          <button type="button" aria-label={t`关闭搜索`} onClick={closeSearch}>
            <X />
          </button>
        </label>
      )}
      {activeFilters.length > 0 && (
        <div className="kc-wl-note kc-wl-filters" role="status">
          <span>{t`已筛选：${activeFilters.map((kind) => filterLabel(ctx, kind)).join(' · ')}`}</span>
          <Button size="sm" onClick={clearFilters}>
            {t`清除筛选`}
          </Button>
        </div>
      )}
      <div className="kc-wl-body">{content}</div>
      {ctx.instance.group === null && refs.length > 0 && (
        <p className="kc-wl-note is-foot">
          {t`没联动：给自选和图表选同一个联动组（左上角的圆点），点一行就在那张图上打开。`}
        </p>
      )}
      {/* 状态一直挂着、只换字：读屏才念得出来。 */}
      <p className={`kc-wl-message${message?.bad ? ' is-bad' : ''}`} role="status">
        {message?.text ?? ''}
      </p>
      <span className="kc-visually-hidden" role="status">
        {filtered && shown > 0 ? t`显示 ${shown} / ${plural(refs.length, { other: '# 个品种' })}` : ''}
      </span>
    </div>
  )
}

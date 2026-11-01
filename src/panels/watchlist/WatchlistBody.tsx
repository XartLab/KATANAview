// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connection'
import { useSelector } from '@tanstack/react-store'
import { Search, X } from 'lucide-react'
import { useRef, useState, type KeyboardEvent } from 'react'
import { anyConnected, useDirectory, useLiveQuotes } from '../../connections/data-sources'
import { sourceFor } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { resolveWatchlist, watchlistSections, watchlistSymbols } from '../kit/watchlists'
import { groupRows, watchRow, type RowFilter } from '../kit/watchlist-model'
import { WatchlistTable } from './WatchlistTable'
import { watchlistName } from '../kit/watchlist-name'
import { t } from '@lingui/core/macro'

// 自选主体：列表里的品种拼上品种目录（名字、类型、精度）与实时 24 小时行情，按筛选与排序显示成表（WatchlistTable）。
// 列表不要连接也能看能改：数据源没连时价格都是「—」，上面一行说明。搜索框照 OpenMarket 在品种列上面，只筛这个面板看到的行，
// 不存。没联动时点一行打不开图，下面一行说明。列表有分组（#468）时按组显示，排序在组内排。

export function WatchlistBody({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  const list = resolveWatchlist(lists, ctx.settings.list)
  const refs = watchlistSymbols(list)
  const directory = useDirectory(connections)
  const live = useLiveQuotes(refs, connections)
  const anyOn = anyConnected(connections)
  const [text, setText] = useState('')
  // 提示记着是哪个列表的：换了列表，上一句就不显示了。
  const [said, setSaid] = useState<{ list: string; text: string; bad: boolean } | null>(null)
  const message = said?.list === list.id ? said : null
  const table = useRef<HTMLDivElement>(null)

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
  const groups = groupRows(list, rowOf, filter, ctx.settings.rowMode === 'aggregated')
  const shown = groups.reduce((sum, group) => sum + group.rows.length, 0)
  const sectioned = watchlistSections(list).length > 0
  const filtered =
    text.trim() !== '' || filter.assetClass !== 'all' || filter.venue !== 'all' || filter.product !== 'all'
  const clearFilters = () => {
    setText('')
    for (const key of ['assetClass', 'venue', 'product']) ctx.dispatch({ type: 'set', key, value: 'all' })
  }
  const addSymbols = () => ctx.openDialog({ type: 'instruments', mode: 'watchlist', list: list.id })
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && text) {
      event.stopPropagation()
      setText('')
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
    content = <PanelState title="连上行情后放入主要品种" />
  } else if (refs.length === 0 && !sectioned) {
    content = (
      <PanelState
        title={`「${watchlistName(list)}」还没有品种`}
        actions={<Button onClick={addSymbols}>添加品种…</Button>}
      >
        <p>在品种搜索里点一下加一个，可以连着加几个。</p>
      </PanelState>
    )
  } else if (shown === 0 && filtered) {
    content = (
      <PanelState title="没有匹配的品种" actions={<Button onClick={clearFilters}>清除筛选</Button>}>
        <p>列表里有 {refs.length} 个品种，都被搜索或筛选挡住了。</p>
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
      />
    )
  }

  return (
    <div className="kc-wl">
      {!anyOn && refs.length > 0 && (
        <div className="kc-wl-note" role="status">
          <span>没连数据源，价格都不显示。</span>
          <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections' })}>
            {t({ message: '连接…', context: 'button' })}
          </Button>
        </div>
      )}
      <label className="kc-wl-search">
        <Search aria-hidden="true" />
        <input
          aria-label={`在「${watchlistName(list)}」里搜索`}
          placeholder="搜索品种…"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onSearchKey}
        />
        {text && (
          <button type="button" aria-label="清空搜索" onClick={() => setText('')}>
            <X />
          </button>
        )}
      </label>
      <div className="kc-wl-body">{content}</div>
      {ctx.instance.group === null && refs.length > 0 && (
        <p className="kc-wl-note is-foot">
          没联动：给自选和图表选同一个联动组（左上角的圆点），点一行就在那张图上打开。
        </p>
      )}
      {/* 状态一直挂着、只换字：读屏才念得出来。 */}
      <p className={`kc-wl-message${message?.bad ? ' is-bad' : ''}`} role="status">
        {message?.text ?? ''}
      </p>
      <span className="kc-visually-hidden" role="status">
        {filtered && shown > 0 ? `显示 ${shown} / ${refs.length} 个品种` : ''}
      </span>
    </div>
  )
}

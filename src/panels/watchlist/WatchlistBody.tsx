// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { Plus, Search, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useRef, useState, type KeyboardEvent } from 'react'
import { useSearchDirectory } from '../../connections/sources/search-directory'
import { anyConnected, useLiveQuotes } from '../../connections/sources/data-sources'
import { sourceFor } from '../../connections/sources/sources'
import { FillMainSymbols } from './FillMainSymbols'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { isVirtualView, resolveView, watchlistSections, watchlistSymbols } from '../kit/symbol/watchlists'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { now as clockNow } from '../../connections/clock'
import { resolveColumns } from '../kit/config'
import {
  filterActive,
  groupRows,
  parseRanges,
  watchRow,
  withAdded,
  type RowFilter,
  type WatchRow,
} from '../kit/symbol/watchlist-model'
import { useCnColumns } from '../kit/table/use-cn-columns'
import { useCnFinancials } from '../kit/table/use-cn-financials'
import { FIN_READING_KEYS } from '@katanaview/market/cn-fin-reading'
import { finIneligible, finRowState } from './fin-columns'
import { addWatchlistSymbols, selectWatchlistSymbol } from './watchlist-actions'
import './watchlist.css'
import { WatchlistMiniK } from './WatchlistMiniK'
import { WatchlistQuote } from './WatchlistQuote'
import { referenceQuotes, sortReferencePrices } from './reference-data'
import { WatchlistTable } from './WatchlistTable'
import { useDailyPrepare } from './use-daily-prepare'
import { watchlistName } from '../kit/symbol/watchlist-name'
import { plural, t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'

// 自选主体：列表里的品种拼上品种目录（名字、类型、精度）与实时 24 小时行情，按筛选与排序显示成表（WatchlistTable）。
// 列表不要连接也能看能改：没接实时源的目录品种只显示标注过的参考值，上面一行说明。搜索框照 OpenMarket 在品种列上面，只筛这个面板看到的行，
// 不存。没联动时点一行打不开图，下面一行说明。列表有分组（#468）时按组显示，排序在组内排。

export function WatchlistBody({ ctx }: { ctx: PanelContext }) {
  useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const lists = useSelector(host.store, (state) => state.prefs.watchlists)
  // 「全部」「未分组」（W12）是几个列表合起来现算的：排序记在面板上（viewSort）
  const list = resolveView(lists, ctx.settings.list, ctx.settings.viewSort)
  const virtual = isVirtualView(list.id)
  const refs = watchlistSymbols(list)
  const directory = useSearchDirectory(connections, refs.length > 0)
  const references = referenceQuotes(refs, directory)
  const liveRefs = refs.filter((ref) => !references.has(ref))
  const live = useLiveQuotes(liveRefs, connections)
  const anyOn = anyConnected(connections)
  // 缺日 K 按需补齐（W19）：只问这张列表里的品种，没连数据源不问
  const daily = useDailyPrepare(liveRefs, connections, anyOn)
  const [text, setText] = useState('')
  // 提示记着是哪个列表的：换了列表，上一句就不显示了。
  const [said, setSaid] = useState<{ list: string; text: string; bad: boolean } | null>(null)
  const message = said?.list === list.id ? said : null
  const table = useRef<HTMLDivElement>(null)

  // A 股列（#2168）：只在这几列显示着、或有换手 / 量比的范围筛选时才去取全市场快照；连板数才取涨停池。
  const shownColumns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns)
    .filter((column) => column.visible)
    .map((column) => column.id)
  const ranges = parseRanges(ctx.settings.ranges)
  const hasAshare = refs.some((ref) => ['XSHG', 'XSHE', 'BJSE'].includes(parseSymbolRef(ref).venue?.id ?? ''))
  const cn = useCnColumns({
    snapshot:
      hasAshare &&
      (['turnover', 'volRatio', 'mcap', 'fmcap'].some((id) => shownColumns.includes(id)) ||
        ranges.turnover !== undefined ||
        ranges.volRatio !== undefined),
    limitUp: hasAshare && shownColumns.includes('streak'),
  })
  // 财务列：只在这一组有列显示着时才取，只取列表里的 A 股股票（ETF、指数、别的市场不取，格里写原因）。
  const finShown = FIN_READING_KEYS.some((id) => shownColumns.includes(id))
  const finSymbols = finShown
    ? refs
        .filter((ref) => finIneligible(parseSymbolRef(ref).venue?.id ?? null, directory?.byRef.get(ref)) === null)
        .sort()
    : []
  // 按这些品种的数据源的时钟对齐（回放、测试车道拨的时间也走它）；没有数据源时用本机时钟，反正也取不到。
  const finSource = finSymbols.length ? sourceFor(finSymbols[0], connections) : null
  const fin = useCnFinancials(finSymbols, finShown, () => finSource?.now() ?? clockNow())
  /** 这只品种的财务读数，或为什么没有（先判资格，见 fin-columns.ts 的 finRowState）。 */
  const finOf = (ref: string, price: number | null) =>
    finRowState(
      finShown,
      finIneligible(parseSymbolRef(ref).venue?.id ?? null, directory?.byRef.get(ref)),
      fin,
      ref,
      price,
    )
  const added = new Map(list.items.flatMap((item) => (item.type === 'symbol' ? [[item.ref, item] as const] : [])))
  const at = clockNow()
  /** 这只品种的 A 股列为什么没数（悬停用）；有数或没要是 undefined。 */
  const cnWhyOf = (ref: string): string | undefined => {
    if (cn.status === 'off' || cn.byRef.has(ref)) return undefined
    if (cn.why.snapshot ?? cn.why.limitUp) return cn.why.snapshot ?? cn.why.limitUp
    if (cn.status === 'loading') return t`正在取 A 股快照…`
    return t`A 股快照里没有这只品种（只含沪深京股票，不含 ETF、指数）`
  }
  const rowOf = (ref: string): WatchRow => {
    // A 股公开目录里的价格是盘后包收盘。等首笔和断流时留空，只有订阅结果能当最新价。
    const source = references.has(ref) ? null : sourceFor(ref, connections)
    const initial = source?.id === 'service:ashare' ? null : directory?.quotes.get(ref)
    const row = withAdded(
      watchRow(ref, directory?.byRef.get(ref), source ? (live.get(ref) ?? initial ?? null) : null, at),
      added.get(ref),
    )
    const fields = cn.byRef.get(ref)
    const why = cnWhyOf(ref)
    return {
      ...row,
      ...(fields ? { cn: fields } : {}),
      ...(why ? { cnWhy: why } : {}),
      ...finOf(ref, row.data?.last ?? null),
    }
  }
  const filter: RowFilter = {
    text,
    assetClass: String(ctx.settings.assetClass ?? 'all'),
    venue: String(ctx.settings.venue ?? 'all'),
    product: String(ctx.settings.product ?? 'all'),
    board: String(ctx.settings.board ?? 'all'),
    ranges,
  }
  const miniK = ctx.settings.miniK === true
  // 摘要只用本次订阅的实价，目录快照、盘后参考价都不进走势。
  const symbol = ctx.instance.symbol
  const current = !miniK && anyOn && symbol ? live.get(symbol) : undefined
  const byPrice = references.size > 0 && list.sort?.column === 'price'
  const groups = groupRows(
    byPrice ? { ...list, sort: null } : list,
    rowOf,
    filter,
    !miniK && ctx.settings.rowMode === 'aggregated',
  )
  if (byPrice) {
    for (const group of groups) group.rows = sortReferencePrices(group.rows, list.sort, references)
  }
  const shown = groups.reduce((sum, group) => sum + group.rows.length, 0)
  const sectioned = watchlistSections(list).length > 0
  const filtered = filterActive(filter)
  const hidden = filtered && (miniK || ctx.settings.rowMode !== 'aggregated') && shown > 0 ? refs.length - shown : 0
  const listName = watchlistName(list)
  const dailySum = daily.summary(liveRefs)
  const codes = (items: readonly string[]) => items.map((ref) => parseSymbolRef(ref).code).join(t`、`)
  const { reason: lockReason, refs: locked } = dailySum.locked
  const [lockShown, lockTip] =
    lockReason === 'no_hard_links'
      ? [
          t`存不了 ${locked.length}（磁盘不支持硬链接）`,
          t`数据目录所在的磁盘不支持硬链接（如 exFAT），换到 NTFS、ext4、APFS 的磁盘才能存日 K：${codes(locked)}`,
        ]
      : lockReason === 'lock_failed'
        ? [
            t`存不了 ${locked.length}（写入锁建不了）`,
            t`本地仓库的写入锁建不了，现在补不了日 K，每隔一会儿自动再试，原因见本机服务的日志：${codes(locked)}`,
          ]
        : [
            t`存不了 ${locked.length}（别的进程在写）`,
            t`本地仓库被别的进程占着，只能读不能写，补不了日 K：${codes(locked)}`,
          ]
  const dailyTip = [
    dailySum.preparing.length
      ? t`正在补近一年的日 K（后台优先级，实时行情与正在看的图先走，可能要几十秒）：${codes(dailySum.preparing)}`
      : '',
    dailySum.data.length ? t`日 K 缺或没取到（悬停行上的标签看原因，点「重试」再补）：${codes(dailySum.data)}` : '',
    dailySum.config.length
      ? t`数据源不在本机服务里（或没装配），补不了日 K，要在「连接」里接一个能给日 K 的源：${codes(dailySum.config)}`
      : '',
    locked.length ? lockTip : '',
  ]
    .filter(Boolean)
    .join('\n')
  const clearFilters = () => {
    setText('')
    for (const key of ['assetClass', 'venue', 'product', 'board']) ctx.dispatch({ type: 'set', key, value: 'all' })
    ctx.dispatch({ type: 'set', key: 'ranges', value: '' })
  }
  const addSymbols = () => addWatchlistSymbols(ctx, lists)
  const openSymbol = (symbol: string) => {
    const error = selectWatchlistSymbol(ctx, symbol)
    setSaid(error === null ? null : { list: list.id, text: error, bad: true })
  }
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && text) {
      event.stopPropagation()
      setText('')
    }
    // 往下进表：接着用上下键挑。
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (miniK) table.current?.querySelector('button')?.focus()
      else table.current?.focus()
    }
  }

  let content
  if (refs.length === 0 && !sectioned && !anyOn) {
    content = (
      <PanelState
        title={t`连上行情后放入主要品种`}
        actions={
          <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections' })}>
            {t({ message: '连接…', context: 'button' })}
          </Button>
        }
      />
    )
  } else if (refs.length === 0 && virtual) {
    content = (
      <PanelState title={list.id === '@all' ? t`所有列表都还没有品种` : t`没有未分组的品种`}>
        <p>
          {list.id === '@all'
            ? t`「全部」把所有列表的品种去重合在一起看。`
            : t`每个品种都归进了某个列表里的分组。「未分组」列出在任何列表里都没归进分组的品种。`}
        </p>
      </PanelState>
    )
  } else if (refs.length === 0 && !sectioned) {
    content = (
      <PanelState
        title={t`「${listName}」还没有品种`}
        actions={<FillMainSymbols listId={list.id} connections={connections} />}
      >
        <p>{t`在品种搜索里点一下加一个，可以连着加几个。`}</p>
      </PanelState>
    )
  } else if (shown === 0 && filtered) {
    content = (
      <PanelState title={t`没有匹配的品种`} actions={<Button onClick={clearFilters}>{t`清除筛选`}</Button>}>
        <p>{t`列表里有 ${plural(refs.length, { other: '# 个品种' })}，都被搜索或筛选挡住了。`}</p>
      </PanelState>
    )
  } else if (miniK) {
    content = (
      <WatchlistMiniK
        key={list.id}
        frame={table}
        active={ctx.instance.symbol}
        stocks={groups.flatMap((group) =>
          group.section?.collapsed
            ? []
            : group.rows.map(({ ref, code, precision }) => ({
                code: ref,
                precision,
                name: directory?.byRef.get(ref)?.name ?? code,
                source:
                  !references.has(ref) && directory?.byRef.has(ref)
                    ? sourceFor(ref, connections, ctx.instance.id)
                    : null,
                preparing: daily.of(ref)?.state === 'preparing',
              })),
        )}
        onSelect={openSymbol}
      />
    )
  } else {
    content = (
      <WatchlistTable
        key={list.id}
        ctx={ctx}
        list={list}
        lists={lists}
        groups={groups}
        references={references}
        tableRef={table}
        onAdd={addSymbols}
        onOpen={openSymbol}
        onMessage={(next, bad) => setSaid({ list: list.id, text: next, bad })}
        filtered={filtered}
        daily={daily}
        sourceOf={(ref) => sourceFor(ref, connections)}
      />
    )
  }

  return (
    <div className="kc-wl">
      <div className="kc-wl-actions">
        <label className="kc-wl-search">
          <Search aria-hidden="true" />
          <input
            aria-label={t`在「${listName}」里搜索`}
            placeholder={t`筛选自选`}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onSearchKey}
          />
          {text && (
            <button type="button" aria-label={t`清空搜索`} onClick={() => setText('')}>
              <X />
            </button>
          )}
        </label>

        <Button size="sm" onClick={addSymbols}>
          <Plus aria-hidden="true" size={14} />
          {t`添加品种`}
        </Button>
      </div>
      {!anyOn && refs.length > 0 && (
        <div className="kc-wl-note" role="status">
          <span>{references.size ? t`未连接实时行情。` : t`没连数据源，价格都不显示。`}</span>
          <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections' })}>
            {t({ message: '连接…', context: 'button' })}
          </Button>
        </div>
      )}
      <motion.div className="kc-wl-body" layoutScroll>
        {content}
      </motion.div>
      {hidden > 0 && (
        <p className="kc-wl-note is-foot kc-wl-hidden" role="status">
          <span>{t`筛选隐藏了 ${plural(hidden, { other: '# 只' })}`}</span>
          <Button size="sm" onClick={clearFilters}>
            {t`清除筛选`}
          </Button>
        </p>
      )}
      {dailyTip && (
        <p className="kc-wl-note is-foot kc-wl-daily-foot" role="status">
          <span title={dailyTip}>
            {t`日 K：`}
            {dailySum.preparing.length > 0 && <span>{t`补齐中 ${dailySum.preparing.length}`}</span>}
            {dailySum.data.length > 0 && <span>{t`待数据 ${dailySum.data.length}`}</span>}
            {dailySum.config.length > 0 && <span>{t`待配置 ${dailySum.config.length}`}</span>}
            {locked.length > 0 && <span>{lockShown}</span>}
          </span>
          {dailySum.data.length > 0 && (
            <Button size="sm" onClick={() => dailySum.data.forEach((ref) => daily.retry(ref))}>
              {t({ message: '重试', context: '补日K' })}
            </Button>
          )}
        </p>
      )}
      {ctx.instance.group === null && refs.length > 0 && (
        <p className="kc-wl-note is-foot">
          {t`没联动：给自选和图表选同一个联动组（左上角的圆点），点一行就在那张图上打开。`}
        </p>
      )}
      {/* 状态一直挂着、只换字：读屏才念得出来。 */}
      <p className={`kc-wl-message${message?.bad ? ' is-bad' : ''}`} role="status">
        {message?.text ?? ''}
      </p>
      {symbol && current && Number.isFinite(current.last) && (
        <WatchlistQuote
          key={symbol}
          row={watchRow(symbol, directory?.byRef.get(symbol), current, at)}
          quote={current}
        />
      )}
      <span className="kc-visually-hidden" role="status">
        {filtered && shown > 0 ? t`显示 ${shown} / ${plural(refs.length, { other: '# 个品种' })}` : ''}
      </span>
    </div>
  )
}

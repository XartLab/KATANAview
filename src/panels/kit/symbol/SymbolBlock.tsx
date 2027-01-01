// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverAnchor, PopoverContent, useHoverOpen } from '@katana-ui/react'
import { ChangeText } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { plural } from '@lingui/core/macro'
import { translateText } from '../../../i18n/translate-message'
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { ChevronDown, ChevronRight, ChevronUp, Maximize2, Search, X } from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import {
  CATEGORIES,
  CN_VENUES,
  categoryName,
  emptyFilter,
  parseSymbolRef,
  productName,
  venueById,
  type Category,
  type CnSegment,
} from '@katanaview/market/catalog'
import { QUICK_TOKENS, TOKEN_LEGEND, parseSymbolQuery } from '@katanaview/market/query'
import { searchInstruments, type AssetRow } from '@katanaview/market/instruments'
import { AssetIcon, rowName } from '../../../ui/AssetIcon'
import { Badges } from '../../../ui/Badges'
import { useBadges } from '../../../ui/use-badge-names'
import { useSearchDirectory, useSearchQuotes } from '../../../connections/sources/search-directory'
import { loadDirectory, useDirectory } from '../../../connections/sources/data-sources'
import { VenueLogo } from '../../../ui/VenueLogo'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { TextInput } from '../../../ui/TextInput'
import { CnSegmentNav } from '../table/CnSegmentNav'
import { focusChartPlot, useHoverGuard } from './hover-guard'
import { listRecentSymbols } from './recent-symbols'
import { searchMarket } from './search-market'
import { usePanelHost } from '../host'
import { PanelState } from '../PanelState'
import { symbolCode, symbolTip } from './symbol-identity'
import { SymbolFlash, useSymbolFlash } from './SymbolFlash'
import { DirectoryFailures } from '../market/DirectoryFailures'
import type { PanelContext } from '../types'

// 工具条品种块照 OpenMarket tb-symbol：上行交易所、下行代码。点击开完整搜索；悬停弹快速下拉（quick-symbol-search-dropdown）：
// 当前品种 + 更换代码 + 展开；一行常用关键词（「更多」展开全部词表）；分类；结果。没有连接时结果如实为空。

export function SymbolBlock({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  // 悬停 200ms 开、离开 150ms 收（OpenMarket tb-symbol 的实测值，原 Base UI 的 delay / closeDelay 沿用）；点击不开浮层，直接开完整搜索。
  const { open, onOpenChange: setOpen, hover: hoverEvents } = useHoverOpen({ openDelay: 200, closeDelay: 150 })
  // 用户把浮层关掉（选中、Esc、点开完整搜索）以后，停着的鼠标被浏览器补发「指针进入」会把它重开：鼠标真动过才放行（hover-guard.ts）。
  const guard = useHoverGuard()
  const onOpenChange = (next: boolean) => {
    if (!next) guard.dismiss()
    setOpen(next)
  }
  const hover = {
    ...hoverEvents,
    onPointerEnter: (event: PointerEvent) => {
      if (guard.allows()) hoverEvents.onPointerEnter(event)
    },
  }
  const symbol = ctx.instance.symbol
  // 品种换了，品种块闪一次（#1647）：联动组里点一下自选，哪些面板跟着换了一眼看得出；不在这一组的面板不换，也就不闪。
  // 换一次加一，浮层的 key 跟着变，动画重新开始；首次渲染不闪。
  const flash = useSymbolFlash(symbol)
  const ref = symbol ? parseSymbolRef(symbol) : null
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  const instrument =
    symbol && directory?.status === 'ready' ? directory.instruments.find((item) => item.ref === symbol) : undefined
  const badgeNames = useBadges(instrument)
    .map((item) => item.text)
    .join(t`，`)
  const openSearch = (query?: string) => {
    onOpenChange(false)
    ctx.openDialog({ type: 'instruments', ...(query?.trim() ? { query: query.trim() } : {}) })
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <Button
          variant="ghost"
          className="kc-symbol-block"
          title={symbol ? symbolTip(symbol, instrument) : undefined}
          aria-label={symbol ? (badgeNames ? t`品种：${symbol}（${badgeNames}）` : t`品种：${symbol}`) : t`选择品种`}
          onPointerEnter={hover.onPointerEnter}
          onPointerLeave={hover.onPointerLeave}
          onClick={() => openSearch()}
        >
          <SymbolFlash count={flash} group={ctx.instance.group} />
          {/* 没选品种只写「选择品种」一行：小字写「未连接」会跟右上角的「已连接本机服务」打架（#352 评审）；交易所不知道时也不放「—」。 */}
          {ref?.venue?.name && <span className="kc-symbol-block-venue">{translateText(ref.venue.name)}</span>}
          <span className="kc-symbol-block-code">
            {symbol ? symbolCode(symbol) : t`选择品种`}
            <Badges instrument={instrument} />
          </span>
        </Button>
      </PopoverAnchor>
      <PopoverContent
        appearance={{ variant: 'bare' }}
        side="bottom"
        align="start"
        sideOffset={4}
        className="kc-qs"
        aria-label={t`快速换品种`}
        {...hover}
        // 悬停打开时不抢页面上正在用的焦点。
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <QuickSymbolSearch ctx={ctx} onSearch={openSearch} onPicked={() => onOpenChange(false)} />
      </PopoverContent>
    </Popover>
  )
}

function QuickSymbolSearch({
  ctx,
  onSearch,
  onPicked,
}: {
  ctx: PanelContext
  onSearch: (query?: string) => void
  onPicked: () => void
}) {
  const { t } = useLingui()
  const [query, setQuery] = useState('')
  const [legend, setLegend] = useState(false)
  const [category, setCategory] = useState<Category>('all')
  // A 股语境（search-market.ts）：筷子与分类换成沪 / 深 / 北 / 指数 / ETF；点「其他市场」换回通用的。
  const [segment, setSegment] = useState<CnSegment | null>(null)
  const [leftCn, setLeftCn] = useState(false)
  const cn = searchMarket(ctx.instance.symbol, ctx.market) === 'cn' && !leftCn
  const searchInput = useRef<HTMLInputElement>(null)
  // 离开 A 股语境时按钮会被换掉，焦点还给搜索框，Enter 才选得中第一行。
  const leaveCn = () => {
    setLeftCn(true)
    searchInput.current?.focus()
  }
  const [expanded, setExpanded] = useState<string | null>(null)
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useSearchDirectory(connections)
  const recentRefs = useSelector(host.store, (state) => state.prefs.recentSymbols)
  const recents = useMemo(
    () =>
      listRecentSymbols(
        recentRefs,
        directory?.status === 'ready' ? new Set(directory.instruments.map((item) => item.ref)) : null,
      ),
    [directory, recentRefs],
  )
  const matches = useMemo(
    () =>
      directory?.status === 'ready'
        ? searchInstruments(
            directory.instruments,
            directory.quotes,
            parseSymbolQuery(query),
            cn ? { ...emptyFilter(), venues: [...CN_VENUES], segment } : { ...emptyFilter(), category },
            8,
            'markets',
          )
        : [],
    [directory, query, category, cn, segment],
  )
  const rows = useSearchQuotes(matches, connections)
  const pick = (ref: string) => {
    ctx.dispatch({ type: 'symbol', symbol: ref })
    onPicked()
    // 换完焦点回到图上：接着敲下一个代码；浮层关着时 Radix 不会把焦点还给谁（悬停打开的不抢焦点）。
    focusChartPlot(ctx.instance.id)
  }
  const symbol = ctx.instance.symbol
  const ref = symbol ? parseSymbolRef(symbol) : null
  const addToken = (word: string) =>
    setQuery((value) => (value.split(/\s+/).includes(word) ? value : `${value.trim()} ${word}`.trim()))
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (rows[0]) pick(rows[0].instruments[0].instrument.ref)
    else onSearch(query)
  }
  return (
    <>
      <div className="kc-qs-bar">
        <label className="kc-qs-field">
          <Search />
          {ref && (
            <span className="kc-qs-pill" title={symbol!}>
              {ref.venue && <VenueLogo venue={ref.venue} size={14} />}
              {ref.code}
            </span>
          )}
          <TextInput
            ref={searchInput}
            aria-label={t`更换代码`}
            placeholder={cn ? t`代码、拼音首字母或名称…` : t`更换代码…`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
          />
          {query && (
            <IconButton label={t`清空`} className="kc-ss-clear" onClick={() => setQuery('')}>
              <X />
            </IconButton>
          )}
        </label>
        <IconButton
          label={t`展开完整搜索`}
          title={t({ message: `展开完整搜索`, context: 'tooltip' })}
          className="kc-qs-expand"
          onClick={() => onSearch(query)}
        >
          <Maximize2 />
        </IconButton>
      </div>
      {recents.length > 0 && (
        <div className="kc-qs-recents" role="group" aria-label={t`最近品种`}>
          <span>{t`最近`}</span>
          {recents.map((item) => {
            const recent = parseSymbolRef(item)
            return (
              <Button
                variant="ghost"
                size="sm"
                className="kc-qs-recent"
                key={item}
                title={item}
                aria-label={t`换成 ${item}`}
                aria-current={item === symbol ? 'true' : undefined}
                onClick={() => pick(item)}
              >
                {recent.venue && <VenueLogo venue={recent.venue} size={14} />}
                {recent.code}
              </Button>
            )
          })}
        </div>
      )}
      {cn ? (
        <CnSegmentNav className="kc-qs-cats" value={segment} onValue={setSegment} onOther={leaveCn} />
      ) : (
        <>
          {legend ? (
            <div className="kc-qs-legend">
              <header>
                <span>{t`这些词可以直接输入，顺序不限`}</span>
                <Button variant="ghost" size="sm" className="kc-qs-more" onClick={() => setLegend(false)}>
                  {t`收起`}
                  <ChevronUp />
                </Button>
              </header>
              {TOKEN_LEGEND.map(([label, words]) => (
                <div className="kc-qs-legend-row" key={label.id}>
                  <span>{translateText(label)}</span>
                  <div>
                    {words.map((word) => (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="kc-qs-token"
                        key={word}
                        onClick={() => addToken(word)}
                      >
                        {word}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="kc-qs-tokens">
              <div className="kc-qs-token-row">
                {QUICK_TOKENS.map((word) => (
                  <Button variant="ghost" size="sm" className="kc-qs-token" key={word} onClick={() => addToken(word)}>
                    {word}
                  </Button>
                ))}
              </div>
              <Button variant="ghost" size="sm" className="kc-qs-more" onClick={() => setLegend(true)}>
                {t`更多`}
                <ChevronDown />
              </Button>
            </div>
          )}
          <nav className="kc-qs-cats" aria-label={t`分类`}>
            {CATEGORIES.map(([id, label]) => (
              <Button variant="ghost" key={id} aria-pressed={category === id} onClick={() => setCategory(id)}>
                {translateText(label)}
              </Button>
            ))}
          </nav>
        </>
      )}
      {(directory?.status === 'ready' || directory?.status === 'error') && (
        <DirectoryFailures
          failures={directory.failures}
          onRetry={(source) => loadDirectory(connections, true, source)}
          onFix={() => ctx.openDialog({ type: 'connections' })}
        />
      )}
      <div className="kc-qs-results">
        {!directory ? (
          <PanelState
            title={t`没有可用的品种`}
            actions={
              <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections', add: { market: true } })}>
                {t({ message: '添加连接', context: 'button' })}
              </Button>
            }
          >
            <p>{t`品种来自已连接的数据源。`}</p>
          </PanelState>
        ) : directory.status === 'error' ? (
          <PanelState title={t`品种目录没取到`}>
            <p>{t`原因在上面，修好连接后点「重试」。`}</p>
          </PanelState>
        ) : directory.status !== 'ready' ? (
          <PanelState tag={t`加载中`} title={t`正在取品种目录`} />
        ) : rows.length === 0 ? (
          <PanelState
            title={t`没有匹配的品种`}
            actions={
              cn ? (
                <Button size="sm" onClick={leaveCn}>
                  {t({ message: '在其他市场里找', context: 'button' })}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <QuickRows
            rows={rows}
            expanded={expanded}
            onExpand={(base) => setExpanded((value) => (value === base ? null : base))}
            onPick={pick}
            onMore={(base) => onSearch(base)}
          />
        )}
      </div>
    </>
  )
}

/** 结果照 OpenMarket：按资产类别分组，每行「N 个市场 ›」，点开原地列前 5 个合约 + 「查看全部」。 */
function QuickRows({
  rows,
  expanded,
  onExpand,
  onPick,
  onMore,
}: {
  rows: AssetRow[]
  expanded: string | null
  onExpand: (base: string) => void
  onPick: (ref: string) => void
  onMore: (base: string) => void
}) {
  const { t } = useLingui()
  const groups = [...new Set(rows.map((row) => row.category))]
  return (
    <div className="kc-qs-list">
      {groups.map((group) => (
        <section key={group}>
          <div className="kc-qs-group">
            <span>{translateText(categoryName(group))}</span>
            <i />
            <b>{rows.filter((row) => row.category === group).length}</b>
          </div>
          {rows
            .filter((row) => row.category === group)
            .map((row) => {
              const lead = row.instruments[0]
              const key = row.category + ':' + row.base
              const open = expanded === key
              return (
                <div key={key} className={`kc-qs-asset${open ? ' is-open' : ''}`}>
                  <div
                    className="kc-qs-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => onPick(lead.instrument.ref)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') onPick(lead.instrument.ref)
                    }}
                  >
                    <AssetIcon base={row.base} size={22} />
                    <span className="kc-qs-row-main">
                      <span className="kc-qs-row-title">
                        <b>{row.base}</b>
                        <Badges instrument={lead.instrument} />
                      </span>
                      <span>{rowName(row)}</span>
                    </span>
                    {lead.quote && <ChangeText value={lead.quote.changePercent} />}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="kc-qs-count"
                      aria-expanded={open}
                      onClick={(event) => {
                        event.stopPropagation()
                        onExpand(key)
                      }}
                    >
                      {t`${plural(row.instruments.length, { other: '# 个市场' })}`}
                      {open ? <ChevronDown /> : <ChevronRight />}
                    </Button>
                  </div>
                  {open && (
                    <div className="kc-qs-venues">
                      {row.instruments.slice(0, 5).map((item) => {
                        const venue = venueById(item.instrument.venue)
                        return (
                          <Button
                            variant="ghost"
                            key={item.instrument.ref}
                            className="kc-qs-venue"
                            onClick={() => onPick(item.instrument.ref)}
                          >
                            {venue && <VenueLogo venue={venue} size={16} />}
                            <span>
                              <b>{venue ? translateText(venue.name) : item.instrument.venue}</b> ·{' '}
                              {translateText(productName(item.instrument.product))}
                              <small>{item.instrument.code}</small>
                            </span>
                            {item.quote && <ChangeText value={item.quote.changePercent} />}
                          </Button>
                        )
                      })}
                      {row.instruments.length > 5 && (
                        <Button variant="link" className="kc-qs-all" onClick={() => onMore(row.base)}>
                          {t`查看全部 ${plural(row.instruments.length, { other: '# 个合约' })}`}
                          <ChevronRight />
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
        </section>
      ))}
    </div>
  )
}

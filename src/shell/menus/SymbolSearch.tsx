// SPDX-License-Identifier: AGPL-3.0-only
import { pricePrecision } from '@katanaview/market/rules'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SearchField,
} from '@katana-ui/react'
import { DialogOverlay, raiseInDialog, useDialogOverlay } from '../../ui/DialogOverlay'
import { Select } from '../../ui/Select'
import { ChangeText, formatPrice } from '@katana-ui/react/quant'
import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { translateText } from '../../i18n/translate-message'
import { Check, ChevronDown, Coins, Globe, Plus, Search, SquareFunction, Star, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  CATEGORIES,
  CN_VENUES,
  PRODUCTS,
  QUOTES,
  activeView,
  applyView,
  categoryName,
  emptyFilter,
  parseSymbolRef,
  productName,
  productsFor,
  venueById,
  venuesFor,
  type Category,
  type ProductType,
  type Quote,
  type SymbolFilter,
} from '@katanaview/market/catalog'
import { parseSymbolQuery, queryChips } from '@katanaview/market/query'
import { searchFormula } from '@katanaview/market/formula'
import { FORMULA_VENUE } from '@katanaview/market/catalog'
import { searchAsset, searchInstruments, type AssetRow, type InstrumentRow } from '@katanaview/market/instruments'
import { Badges } from '../../ui/Badges'
import { AssetIcon, rowName } from '../../ui/AssetIcon'
import { useSearchQuotes } from '../../connections/sources/search-directory'
import { useServiceSources, type DirectoryState } from '../../connections/sources/data-sources'
import { VenueLogo } from '../../ui/VenueLogo'
import { PanelState } from '../../panels/kit/PanelState'
import { CnSegmentNav } from '../../panels/kit/table/CnSegmentNav'
import { DirectoryFailures } from '../../panels/kit/market/DirectoryFailures'
import { MenuEntries } from '../../panels/kit/toolbar/MenuEntries'
import type { SearchMarket } from '../../panels/kit/symbol/search-market'
import { focusChartPlot } from '../../panels/kit/symbol/hover-guard'
import type { ShellDialog } from '../../panels/kit/types'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { TextInput } from '../../ui/TextInput'
import { closeAutoFocus, useFinalFocus } from '../../ui/focus-return'
import { Led } from '../../ui/Led'
import { effectiveFilter, providerForView, viewDirectoryState, visibleViews } from '../workspace/saved-views'
import { SavedViewOption } from '../workspace/SavedViewOption'
import { autoEnterTarget } from './auto-enter'
import { SymbolListsMenu, type SymbolListsOption } from './SymbolListsMenu'

// 品种搜索照抄 OpenMarket：搜索框（当前品种 + 关键词 + 比值）· 分类页签 · 左栏 已保存视图 / 筛选 / 图表对比 ·
// 中栏 资产 · 右栏 选中资产在各交易所的全部合约 · 底部键位。品种和行情只来自已连接的数据源；没连接时列表如实为空。
// 品种收藏（#234）：资产列表每行最左一颗星，点一下收藏、再点取消；列表头的星「只看收藏」打开时只列收藏的资产，没有收藏时说怎么收藏。
// 收藏跟账户走，存在个人偏好里（见 panels/kit/symbol/symbol-favorites.ts）。
// 往自选里加（mode = watchlist）时照 OpenMarket「tick what you want」：点一下加、再点一下去掉，窗口不关，已在列表里的打勾。
// 图表对比（#146）：选「相同百分比坐标轴」「新价格坐标轴」「新面板」时选中的品种加到图上比较，不换品种。
// 只有能对比的面板（图表）出这一栏。

function assetTypeName(row: AssetRow) {
  const kind = row.instruments[0]?.instrument.kind
  if (kind === 'fund') return 'ETF'
  if (kind === 'convertible') return translateText(/*i18n*/ { id: 'symbol.kind.convertible', message: '可转债' })
  return translateText(categoryName(row.category))
}

const COMPARE = [
  ['none', msg`无`],
  ['percent', msg`相同百分比坐标轴`],
  ['scale', msg`新价格坐标轴`],
  ['pane', msg`新面板`],
] as const
type Compare = (typeof COMPARE)[number][0]

type Instruments = Extract<ShellDialog, { type: 'instruments' }>

export function SymbolSearch({
  dialog,
  directory,
  market,
  picked,
  lists,
  listId,
  onList,
  membership,
  favorites,
  canCompare,
  onOpenChange,
  onConnect,
  onEnableAshare,
  onAddConnection,
  onFormula,
  onPick,
  onFavorite,
  onRetry,
}: {
  dialog: Instruments | null
  /** null = 没有连接任何数据源 */
  directory: DirectoryState | null
  /** 检索的市场语境（panels/kit/symbol/search-market.ts）：A 股语境里快捷筛选换成沪 / 深 / 北 / 指数 / ETF，不摆计价货币与产品类型。 */
  market: SearchMarket
  /** 往自选里加时：已经在列表里的品种（打勾）。 */
  picked?: ReadonlySet<string>
  /** 往自选里加时：能选的列表与现在选的那一个（#2168，TSP W09：搜索时直接选别的列表勾选）；不给就不出选择。 */
  lists?: readonly (readonly [string, string])[]
  listId?: string
  onList?: (id: string) => void
  /** 往自选里加时：每行能勾进 / 勾出几个列表（TSP W09）。of 是这个品种在哪些列表里，toggle 返回一句话（显示在列表下面）。 */
  membership?: {
    lists: readonly SymbolListsOption[]
    of: (ref: string) => ReadonlySet<string>
    toggle: (ref: string, list: string) => string
  }
  /** 收藏的资产（跟账户走）；点星经 onFavorite 收藏 / 取消。 */
  favorites: readonly string[]
  onFavorite: (base: string) => void
  onOpenChange: (open: boolean) => void
  /** 打开「连接」窗（出错的源「去连接修」）。 */
  onConnect: () => void
  onEnableAshare?: () => void
  /** 打开「连接」窗的「添加」表单；provider 是预选的提供方（没有就不预选）。 */
  onAddConnection: (provider?: string) => void
  onFormula: () => void
  /** 返回一句话就显示在列表下面（窗口不关时说加上了没有）。 */
  /** 打开它的面板能对比（图表）：出「图表对比」那一栏。 */
  canCompare: boolean
  /** compare：选了「图表对比」的哪一项（null 是「无」，换品种）。 */
  onPick: (ref: string, compare: 'percent' | 'scale' | 'pane' | null) => string | void
  /** 重拉品种目录；给了 source 只重拉这一个数据源（没取到的那一行的「重试」）。 */
  onRetry: (source?: string) => void
}) {
  const { t, i18n } = useLingui()
  const sources = useServiceSources()
  const returnFocus = useFinalFocus()
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState<string | null>(null)
  const [filter, setFilter] = useState<SymbolFilter>(emptyFilter)
  const [compare, setCompare] = useState<Compare>('none')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [active, setActive] = useState(0)
  const [note, setNote] = useState<string | null>(null)
  // 视图选择只改变这次搜索的市场，不改工作区偏好。
  const [selectedMarket, setSelectedMarket] = useState<SearchMarket | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  // 每次打开（换了 dialog）从头填：跟上一次打开的比，在渲染时调整。
  const [openedFor, setOpenedFor] = useState<typeof dialog>(null)
  if (dialog && dialog !== openedFor) {
    setOpenedFor(dialog)
    setQuery(dialog.query ?? '')
    setCurrent(dialog.mode === 'watchlist' ? null : (dialog.symbol ?? null))
    setCompare(dialog.mode === 'compare' ? 'percent' : 'none')
    setActive(0)
    setNote(null)
    setSelectedMarket(null)
    setFilter(emptyFilter())
    setFavoritesOnly(false)
  }
  const cn = (selectedMarket ?? market) === 'cn'
  const selectView = (id: string) => {
    setFavoritesOnly(false)
    setSelectedMarket(id === 'ashare' ? 'cn' : 'general')
    setFilter(applyView(id))
    setActive(0)
    searchInput.current?.focus()
  }
  // 离开 A 股语境时按钮会被换掉，焦点要还给搜索框，否则这时按 Enter 选不中第一行。
  const leaveCn = () => {
    selectView('all')
  }

  const parsed = useMemo(() => parseSymbolQuery(query), [query])
  // 按实际可检索的合约数统计，不用当前页的 60 行冒充目录总量。
  const counts = useMemo(() => {
    const totals = new Map<Category, number>()
    for (const item of directory?.instruments ?? []) totals.set(item.category, (totals.get(item.category) ?? 0) + 1)
    totals.set('all', directory?.instruments.length ?? 0)
    return totals
  }, [directory])
  const categories = [...CATEGORIES].sort(([a], [b]) => Number(counts.has(b)) - Number(counts.has(a)))
  const views = useMemo(
    () =>
      visibleViews(import.meta.env.PROD, directory?.instruments ?? [], undefined, sources).sort(
        (a, b) => Number(b.backed) - Number(a.backed),
      ),
    [directory, sources],
  )
  const shown = useMemo(() => effectiveFilter(filter, views), [filter, views])
  // 改筛选从眼下生效的那份改起：回落到「全部」时点了别的，接着「全部」改，不接着藏起来的视图改。
  const changeFilter = (change: (value: SymbolFilter) => SymbolFilter) =>
    setFilter((value) => change(effectiveFilter(value, views)))
  const adding = dialog?.mode === 'watchlist'
  const matches = useMemo(() => {
    if (directory?.status !== 'ready') return []
    // A 股语境：范围就是沪深北，快捷筛选只剩 segment；计价货币、产品类型这些筛选不起作用。
    const scope: SymbolFilter = cn
      ? { category: 'all', venues: [...CN_VENUES], quote: null, products: [], segment: filter.segment }
      : { ...shown, segment: null }
    const instruments = favoritesOnly
      ? directory.instruments.filter((instrument) => favorites.includes(searchAsset(instrument)))
      : directory.instruments
    const found = searchInstruments(instruments, directory.quotes, parsed, scope, undefined, 'markets')
    // 目录里没有、写的是公式（BTC/ETH、SPY-QQQ）时给一行现拼的公式品种；收藏视图只列收藏过的，公式品种进不了自选。
    return found.length > 0 || favoritesOnly || adding
      ? found
      : searchFormula(instruments, directory.quotes, parsed, scope)
  }, [directory, parsed, filter, shown, favoritesOnly, favorites, cn, adding])
  const rows = useSearchQuotes(matches, dialog && directory ? directory.sources : [])
  const activeRow: AssetRow | undefined = rows[Math.min(active, rows.length - 1)]
  // 选中关窗后焦点回到被换品种的那张图上（接着敲下一个代码），不是回到打开搜索的那个按钮。
  const pickedFor = useRef<string | null>(null)
  const pick = (ref: string) => {
    const message = onPick(ref, compare === 'none' ? null : compare)
    if (message) setNote(message)
    else pickedFor.current = dialog?.widgetId ?? null
  }
  // 在图上敲完代码又敲了回车（dialog.enter）：结果出来再选，判断见 auto-enter.ts（只认现在框里的词、词再改过就作废）。
  const autoEntered = useRef<typeof dialog>(null)
  const editedFor = useRef<typeof dialog>(null)
  const editQuery = (value: string) => {
    editedFor.current = dialog
    setQuery(value)
  }
  useEffect(() => {
    if (!dialog?.enter || autoEntered.current === dialog || directory?.status !== 'ready') return
    const target = autoEnterTarget({
      typed: dialog.query ?? '',
      query,
      edited: editedFor.current === dialog,
      first: rows[0]?.instruments[0]?.instrument ?? null,
    })
    if (target === 'wait') return
    autoEntered.current = dialog
    if (target) pick(target.ref)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, directory?.status, rows, query])
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (rows.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(rows.length - 1, index + 1))
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(0, index - 1))
    }
    if (event.key === 'Enter' && activeRow) {
      event.preventDefault()
      pick(activeRow.instruments[0].instrument.ref)
    }
  }
  const chips = queryChips(parsed)
  const view = cn ? 'ashare' : activeView(shown)
  const setCategory = (category: Category) => {
    if (category === 'all') return selectView('all')
    if (view && view !== 'all') {
      setFilter({ ...emptyFilter(), category })
      setActive(0)
      return
    }
    setActive(0)
    changeFilter((value) => ({
      ...value,
      category,
      venues: value.venues.filter((id) => venuesFor(category).some((venue) => venue.id === id)),
      products: value.products.filter((id) => productsFor(category).includes(id)),
    }))
  }
  const toggleProduct = (id: ProductType) =>
    changeFilter((value) => ({
      ...value,
      products: value.products.includes(id) ? value.products.filter((item) => item !== id) : [...value.products, id],
    }))
  const currentRef = current ? parseSymbolRef(current) : null

  return (
    <Dialog open={dialog !== null} onOpenChange={onOpenChange}>
      <DialogContent
        bare
        className="kc-ss"
        onInteractOutside={(event) => {
          // 列表选择弹层用 Portal 挂在对话框外，换列表时仍要保留搜索和输入焦点。
          if (event.target instanceof Element && event.target.closest('.k-sel-pop')) event.preventDefault()
        }}
        onOpenAutoFocus={(event) => {
          // 当前品种的移除按钮排在输入框前面，弹窗默认会把焦点给它，吞掉打开后直接敲的代码。
          if (!searchInput.current) return
          event.preventDefault()
          const input = searchInput.current
          input.focus()
          // 键盘唤起时首字母已在受控输入框中，后续输入要追加而非覆盖选区。
          queueMicrotask(() => {
            if (input === document.activeElement) input.setSelectionRange(input.value.length, input.value.length)
          })
        }}
        onCloseAutoFocus={(event) => {
          const panel = pickedFor.current
          pickedFor.current = null
          if (panel && focusChartPlot(panel)) return event.preventDefault()
          closeAutoFocus(returnFocus)(event)
        }}
      >
        <DialogTitle bare className="kc-visually-hidden">
          {dialog?.mode === 'compare' ? t`叠加品种` : adding ? t`加入自选` : t`品种搜索`}
        </DialogTitle>
        <DialogDescription bare className="kc-visually-hidden">
          {adding
            ? t({
                message: '搜索已连接数据源里的品种加入自选（公式品种不能加）；左边按交易所、计价货币、产品类型筛选',
                context: 'tooltip',
              })
            : t({
                message: '搜索已连数据源的品种，或输公式（如 BTC/ETH）；左边按交易所、计价货币、产品类型筛选',
                context: 'tooltip',
              })}
        </DialogDescription>
        <header className="kc-ss-head">
          <label className="kc-ss-search">
            <Search />
            {currentRef && (
              <span className="kc-ss-current" title={t({ message: `当前：${current}`, context: 'tooltip' })}>
                {currentRef.venue && <VenueLogo venue={currentRef.venue} />}
                <b>{currentRef.code}</b>
                <IconButton label={t`不按当前品种`} onClick={() => setCurrent(null)}>
                  <X />
                </IconButton>
              </span>
            )}
            <TextInput
              ref={searchInput}
              autoFocus
              aria-label={t`搜索品种`}
              placeholder={
                cn ? t`代码、拼音首字母或名称，如 600519、gzmt` : t`搜索代码、名称或拼音，如 00700、AAPL、US10Y、EURUSD`
              }
              value={query}
              onChange={(event) => {
                editQuery(event.target.value)
                setActive(0)
              }}
              onKeyDown={onKeyDown}
            />
            {query && (
              <IconButton label={t`清空搜索`} className="kc-ss-clear" onClick={() => editQuery('')}>
                <X />
              </IconButton>
            )}
          </label>
          {cn ? (
            <CnSegmentNav
              className="kc-ss-cats"
              value={filter.segment ?? null}
              onValue={(segment) => {
                setFilter((value) => ({ ...value, segment }))
                setActive(0)
              }}
              onOther={leaveCn}
            />
          ) : (
            <nav className="kc-ss-cats" aria-label={t`分类`}>
              {categories.map(([id, label]) => (
                <Button variant="ghost" key={id} aria-pressed={shown.category === id} onClick={() => setCategory(id)}>
                  {translateText(label)}
                  {!!counts.get(id) && (
                    <span aria-hidden="true" className="kc-ss-total">
                      {i18n.number(counts.get(id)!)}
                    </span>
                  )}
                </Button>
              ))}
              {!adding && (
                <IconButton
                  label={t`公式`}
                  title={t({ message: '公式 — 用 ÷ − + × 组合品种', context: 'tooltip' })}
                  className="kc-ss-tool"
                  onClick={onFormula}
                >
                  <SquareFunction />
                </IconButton>
              )}
            </nav>
          )}
        </header>
        {directory && directory.failures.length > 0 && (
          <DirectoryFailures failures={directory.failures} onRetry={onRetry} onFix={onConnect} />
        )}
        <div className="kc-ss-body">
          <aside className="kc-ss-rail" aria-label={t`筛选`}>
            <section>
              <div className="kc-ss-eyebrow">{t`已保存视图`}</div>
              <div className="kc-ss-options" role="radiogroup" aria-label={t`已保存视图`}>
                {views.map(({ view: item, backed }) => (
                  <SavedViewOption
                    key={item.id}
                    view={item}
                    backed={backed}
                    directoryState={backed ? undefined : viewDirectoryState(item, sources, directory)}
                    selected={view === item.id}
                    onSelect={() => selectView(item.id)}
                    onConnect={() => {
                      const provider = providerForView(item, sources)
                      if (
                        onEnableAshare &&
                        provider === 'ashare' &&
                        sources.some((s) => s.id === 'service:ashare' && s.state === 'ready')
                      ) {
                        selectView(item.id)
                        if (directory?.sources.includes('service:ashare')) onRetry('service:ashare')
                        else onEnableAshare()
                      } else if (provider) onAddConnection(provider)
                      else onConnect()
                    }}
                  />
                ))}
              </div>
            </section>
            {!cn && <hr />}
            {/* A 股语境没有交易所、计价货币、产品类型这几项：沪 / 深 / 北在上面的快捷筛选里，人民币计价、都是现货。 */}
            {!cn && (
              <section>
                <div className="kc-ss-eyebrow">{t`筛选`}</div>
                <div className="kc-ss-field">
                  <span>{t`交易所`}</span>
                  <VenueFilter
                    directory={directory}
                    category={shown.category}
                    value={shown.venues}
                    onValue={(venues) => changeFilter((value) => ({ ...value, venues }))}
                  />
                </div>
                <div className="kc-ss-field">
                  <span>{t`计价货币`}</span>
                  <QuoteFilter
                    value={shown.quote}
                    onValue={(quote) => changeFilter((value) => ({ ...value, quote }))}
                  />
                </div>
                {productsFor(shown.category).length > 0 && (
                  <div className="kc-ss-field">
                    <span>{t`产品类型`}</span>
                    <div className="kc-ss-pills" role="group" aria-label={t`产品类型`}>
                      {PRODUCTS.filter(([id]) => productsFor(shown.category).includes(id)).map(([id, label]) => (
                        <Button
                          variant="ghost"
                          key={id}
                          aria-pressed={shown.products.includes(id)}
                          onClick={() => toggleProduct(id)}
                        >
                          {translateText(label)}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}
            {!adding && canCompare && (
              <>
                <hr />
                <section>
                  <div className="kc-ss-eyebrow">{t`图表对比`}</div>
                  <div className="kc-ss-options" role="radiogroup" aria-label={t`图表对比`}>
                    {COMPARE.map(([id, label]) => (
                      <Button
                        variant="ghost"
                        role="radio"
                        key={id}
                        aria-checked={compare === id}
                        onClick={() => setCompare(id)}
                      >
                        <span>{i18n._(label)}</span>
                        {compare === id && <Check className="kc-ss-check" />}
                      </Button>
                    ))}
                  </div>
                </section>
              </>
            )}
          </aside>
          <section className="kc-ss-assets" aria-label={t`资产`}>
            <div className="kc-ss-col-head">
              <b>{t`资产`}</b>
              {!adding &&
                ((parsed.ratio && rows.length === 0) || rows[0]?.instruments[0].instrument.venue === FORMULA_VENUE) && (
                  <span className="kc-ss-chip">{t`公式`}</span>
                )}
              {chips.map((chip, index) => (
                <span className="kc-ss-chip" key={index}>
                  {translateText(chip)}
                </span>
              ))}
              <IconButton
                label={t`只看收藏`}
                title={t({ message: '只看收藏', context: 'tooltip' })}
                className={`kc-ss-fav${favoritesOnly ? ' is-on' : ''}`}
                aria-pressed={favoritesOnly}
                onClick={() => setFavoritesOnly((value) => !value)}
              >
                <Star />
              </IconButton>
            </div>
            <div className="kc-ss-list">
              <AssetList
                directory={directory}
                native={
                  parsed.native ?? (parsed.pair && !parsed.ratio ? `${parsed.pair.base}_${parsed.pair.quote}` : null)
                }
                unavailable={
                  !cn && directory?.status === 'ready' && shown.category !== 'all' && !counts.has(shown.category)
                }
                rows={rows}
                active={Math.min(active, rows.length - 1)}
                picked={picked}
                membership={
                  membership && {
                    ...membership,
                    toggle: (ref, list) => setNote(membership.toggle(ref, list)),
                  }
                }
                favorites={favorites}
                favoritesOnly={favoritesOnly}
                onFavorite={onFavorite}
                onActive={setActive}
                onPick={pick}
                onAddConnection={() => onAddConnection()}
                onOtherMarkets={cn ? leaveCn : undefined}
              />
            </div>
            {note && (
              <p role="status" className="kc-ss-note">
                {note}
              </p>
            )}
          </section>
          <aside className="kc-ss-venues" aria-label={t`交易场所`}>
            <div className="kc-ss-col-head">
              {activeRow ? (
                <>
                  <b>{activeRow.base}</b>
                  <span className="kc-ss-sub">
                    {rowName(activeRow)} · {assetTypeName(activeRow)}
                  </span>
                </>
              ) : (
                <b>{t`交易场所`}</b>
              )}
              <span className="kc-ss-count">
                {activeRow ? t`${plural(activeRow.instruments.length, { other: '# 个合约' })}` : t`0 个合约`}
              </span>
            </div>
            <div className="kc-ss-venue-card">
              {activeRow ? (
                activeRow.instruments.map((row) => (
                  <VenueRow
                    reference={directory?.referenceRefs?.has(row.instrument.ref) ?? false}
                    key={row.instrument.ref}
                    row={row}
                    picked={picked?.has(row.instrument.ref)}
                    onPick={pick}
                  />
                ))
              ) : (
                <p>
                  <Led
                    bare
                    label={directory ? t`已连接` : t`未连接`}
                    state={directory?.status === 'ready' ? 'ok' : 'off'}
                  />
                  {t({
                    message: '选中一个资产，这里列出它在各交易所的全部合约：现货、永续、期货，带计价货币和价格',
                    context: 'tooltip',
                  })}
                </p>
              )}
            </div>
          </aside>
        </div>
        <footer className="kc-ss-foot">
          {adding && lists?.length === 1 && (
            <span className="kc-ss-list-pick">
              {lists[0][1]} · {picked?.size ?? 0}
            </span>
          )}
          {adding && lists && lists.length > 1 && listId !== undefined && onList && (
            <span className="kc-ss-list-pick">
              {t`加入到`}
              <Select value={listId} options={lists} onValue={onList} label={t`加入到哪个列表`} width={140} />
            </span>
          )}
          <span>
            <kbd className="k-kbd">↑↓</kbd>
            {t`导航`}
          </span>
          <span>
            <kbd className="k-kbd">↵</kbd>
            {adding ? t`加入 / 去掉` : t`打开`}
          </span>
          <span>
            <kbd className="k-kbd">Esc</kbd>
            {t`关闭`}
          </span>
          {adding && <Button size="sm" variant="primary" onClick={() => onOpenChange(false)}>{t`完成`}</Button>}
        </footer>
      </DialogContent>
    </Dialog>
  )
}

/** 交易所多选下拉（照 OpenMarket scope-filter-menu）：搜索 + 两列勾选 + 全选 / 全部清除 / 完成。按当前分类列出。 */
function VenueFilter({
  directory,
  category,
  value,
  onValue,
}: {
  directory: DirectoryState | null
  category: Category
  value: string[]
  onValue: (venues: string[]) => void
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const gridId = useId()
  const all = venuesFor(category)
  const available = useMemo(
    () => new Set(directory?.status === 'ready' ? directory.instruments.map((instrument) => instrument.venue) : []),
    [directory],
  )
  const shown = all.filter(
    (venue) =>
      !search.trim() ||
      [translateText(venue.name), venue.id, ...(venue.aliases ?? [])].some((word) =>
        word.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  )
  const label =
    value.length === 0
      ? t`任意交易所`
      : value.length === 1
        ? translateText(all.find((venue) => venue.id === value[0])?.name ?? value[0])
        : t`${plural(value.length, { other: '# 个交易所' })}`
  const toggle = (id: string) => onValue(value.includes(id) ? value.filter((item) => item !== id) : [...value, id])
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setSearch('')
      }}
    >
      <PopoverTrigger className="kc-ss-refine" aria-label={t`交易所：${label}`}>
        <Globe />
        <span>{label}</span>
        <ChevronDown className="kc-ss-chevron" />
      </PopoverTrigger>
      <PopoverContent
        appearance={{ variant: 'menu' }}
        side="bottom"
        align="start"
        sideOffset={4}
        className="kc-venue-pop"
        aria-label={t`交易所`}
      >
        <SearchField
          className="kc-venue-search w-auto"
          autoFocus
          label={t`筛选交易所`}
          labels={{ clear: t`清空搜索` }}
          aria-controls={gridId}
          value={search}
          onValueChange={setSearch}
        />
        <div id={gridId} className="kc-venue-grid" role="group" aria-label={t`交易所列表`}>
          {shown.length === 0 && <p className="kc-venue-empty">{t`没有匹配的交易所`}</p>}
          {shown.map((venue) => {
            const checked = value.includes(venue.id)
            const connected = available.has(venue.id)
            return (
              <Button
                variant="ghost"
                key={venue.id}
                role="checkbox"
                aria-checked={checked}
                className="kc-venue-item"
                onClick={() => toggle(venue.id)}
              >
                <VenueLogo venue={venue} />
                <span className="kc-venue-name">{translateText(venue.name)}</span>
                <Led
                  bare
                  state={connected ? 'ok' : 'off'}
                  label={connected ? t`已连接` : t`${translateText(venue.name)} 未连接`}
                />
                <span className="kc-venue-check">{checked && <Check />}</span>
              </Button>
            )
          })}
        </div>
        <footer className="kc-venue-foot">
          <Button variant="ghost" size="sm" onClick={() => onValue(all.map((venue) => venue.id))}>
            {t`全选`}
          </Button>
          <Button variant="ghost" size="sm" disabled={value.length === 0} onClick={() => onValue([])}>
            {t`全部清除`}
          </Button>
          <Button variant="ghost" size="sm" className="kc-venue-done" onClick={() => setOpen(false)}>
            {t`完成`}
          </Button>
        </footer>
      </PopoverContent>
    </Popover>
  )
}

function QuoteFilter({ value, onValue }: { value: Quote | null; onValue: (quote: Quote | null) => void }) {
  const { t } = useLingui()
  const label = value ?? t`任意计价货币`
  const overlay = useDialogOverlay()
  return (
    <DropdownMenu modal={false} onOpenChange={overlay.locate}>
      <DropdownMenuTrigger ref={overlay.trigger} className="kc-ss-refine" aria-label={t`计价货币：${label}`}>
        <Coins />
        <span>{label}</span>
        <ChevronDown className="kc-ss-chevron" />
      </DropdownMenuTrigger>
      <DialogOverlay dialog={overlay.dialog}>
        <DropdownMenuContent
          ref={raiseInDialog}
          side="bottom"
          align="start"
          sideOffset={4}
          className="kc-quote-pop"
          aria-label={t`计价货币`}
        >
          <MenuEntries
            entries={[
              { type: 'item', label: t`任意计价货币`, checked: value === null, onSelect: () => onValue(null) },
              ...QUOTES.map((quote) => ({
                type: 'item' as const,
                label: quote,
                checked: value === quote,
                onSelect: () => onValue(quote),
              })),
            ]}
          />
        </DropdownMenuContent>
      </DialogOverlay>
    </DropdownMenu>
  )
}

const priceText = (value: number, precision: number) => formatPrice(value, { precision })

function AssetList({
  directory,
  native,
  rows,
  unavailable,
  active,
  picked,
  membership,
  favorites,
  favoritesOnly,
  onFavorite,
  onActive,
  onPick,
  onAddConnection,
  onOtherMarkets,
}: {
  directory: DirectoryState | null
  /** 搜的是原生代码（BTC-USDT-SWAP）：目录里没有就明说，不退到别的品种。 */
  native: string | null
  rows: AssetRow[]
  unavailable: boolean
  active: number
  picked?: ReadonlySet<string>
  membership?: {
    lists: readonly SymbolListsOption[]
    of: (ref: string) => ReadonlySet<string>
    toggle: (ref: string, list: string) => void
  }
  favorites: readonly string[]
  favoritesOnly: boolean
  onFavorite: (base: string) => void
  onActive: (index: number) => void
  onPick: (ref: string) => void
  onAddConnection: () => void
  /** A 股语境里搜不到时的出路：换到其他市场里找同一个词。 */
  onOtherMarkets?: () => void
}) {
  const { t } = useLingui()
  if (!directory)
    return (
      <PanelState
        title={t`没有可用的品种`}
        actions={<Button onClick={onAddConnection}>{t({ message: '添加连接', context: 'button' })}</Button>}
      >
        <p>{t({ message: '品种和行情来自已连接的数据源，现在一个都没连。' })}</p>
      </PanelState>
    )
  if (directory.status === 'loading' || directory.status === 'idle')
    return (
      <PanelState tag={t`加载中`} title={t`正在取品种目录`}>
        <p>{t({ message: '已连接数据源里的品种和最新行情。', context: 'tooltip' })}</p>
      </PanelState>
    )
  if (directory.status === 'error')
    return (
      // 每个源的原因、重试和「去连接修」在窗口顶上那条横幅里（DirectoryFailures），这里只说结果。
      <PanelState title={t`品种目录没取到`}>
        <p>{t`已连的数据源都没取到，原因在上面。修好连接后点「重试」。`}</p>
      </PanelState>
    )
  if (rows.length === 0 && native && directory.status === 'ready')
    return (
      <PanelState title={t`没有这个品种`}>
        <p>{t({ message: '目录里没有这个原生代码：不会换成别的币或别的产品。' })}</p>
      </PanelState>
    )
  if (rows.length === 0 && unavailable)
    return directory.refreshing ? (
      <PanelState title={t`正在取品种目录`} />
    ) : (
      <PanelState
        title={t`当前目录未覆盖这个类别`}
        actions={<Button onClick={onAddConnection}>{t({ message: '添加连接', context: 'button' })}</Button>}
      />
    )
  if (rows.length === 0 && favoritesOnly)
    return (
      <PanelState title={favorites.length === 0 ? t`还没有收藏的品种` : t`收藏里没有匹配的品种`}>
        <p>
          {favorites.length === 0
            ? t({ message: '点资产左边的星收藏它，之后打开「只看收藏」就只列收藏的品种。' })
            : onOtherMarkets
              ? t({ message: '换个关键词，或者关掉「只看收藏」看全部。' })
              : t({ message: '换个关键词，放宽左边的筛选，或者关掉「只看收藏」看全部。' })}
        </p>
      </PanelState>
    )
  if (rows.length === 0 && onOtherMarkets)
    return (
      <PanelState
        title={t`没有匹配的品种`}
        actions={<Button onClick={onOtherMarkets}>{t({ message: '在其他市场里找', context: 'button' })}</Button>}
      >
        <p>{t({ message: '沪深北里没有匹配的品种，换个关键词，或者去其他市场里找同一个词' })}</p>
      </PanelState>
    )
  if (rows.length === 0)
    return (
      <PanelState title={t`没有匹配的品种`}>
        <p>{t({ message: '换个关键词，或者放宽左边的筛选。' })}</p>
      </PanelState>
    )
  return (
    // 行里有收藏按钮，不能用 listbox / option（option 里不许套可交互元素，axe nested-interactive）：
    // 照 WAI-ARIA APG 的 Grid 模式，每行是 row，星一格、其余一格（2026-10-22 读）。
    <div className="kc-ss-assets-list" role="grid" aria-label={t`资产`}>
      {rows.map((row, index) => {
        const lead = row.instruments[0]
        const starred = favorites.includes(row.base)
        return (
          <div
            key={row.category + ':' + row.base}
            role="row"
            aria-selected={index === active}
            className="kc-ss-asset"
            // 鼠标真动了才换选中行：结果在静止的鼠标底下出现时浏览器会补发 mouseenter，用它会把回车要选的第一行抢走（打 ETH 回车开出 ETHFI）。
            onMouseMove={(event) => {
              if (event.movementX !== 0 || event.movementY !== 0) onActive(index)
            }}
            onClick={() => onPick(lead.instrument.ref)}
          >
            <span role="gridcell" className="kc-ss-star-cell">
              <IconButton
                label={starred ? t`取消收藏：${row.base}` : t`收藏：${row.base}`}
                className={`kc-ss-star${starred ? ' is-on' : ''}`}
                aria-pressed={starred}
                onClick={(event) => {
                  event.stopPropagation()
                  onFavorite(row.base)
                }}
              >
                <Star />
              </IconButton>
            </span>
            <span role="gridcell" className="kc-ss-asset-cell">
              <AssetIcon base={row.base} />
              <span className="kc-ss-asset-main">
                <span className="kc-ss-asset-title">
                  <b>{row.base}</b>
                  <Badges instrument={lead.instrument} />
                </span>
                <span>
                  {rowName(row)} · {assetTypeName(row)}
                </span>
              </span>
              {!lead.quote && directory.referenceRefs?.has(lead.instrument.ref) && (
                <span className="kc-ss-ref">{t`未接行情`}</span>
              )}
              {lead.quote && (
                <span className="kc-ss-asset-price">
                  <b>
                    {priceText(lead.quote.last, pricePrecision(lead.instrument))}
                    {lead.instrument.quote === '%' && '%'}
                  </b>
                  <ChangeText value={lead.quote.changePercent} />
                </span>
              )}
              {picked && (
                <span className="kc-ss-picked">
                  {picked.has(lead.instrument.ref) ? (
                    <>
                      <Check aria-hidden="true" />
                      <span className="kc-visually-hidden">{t`已在列表里`}</span>
                    </>
                  ) : (
                    <Plus className="kc-ss-plus" aria-hidden="true" />
                  )}
                </span>
              )}
            </span>
            {membership && (
              <span role="gridcell" className="kc-ss-lists-cell">
                <SymbolListsMenu
                  code={row.base}
                  lists={membership.lists}
                  member={membership.of(lead.instrument.ref)}
                  onToggle={(list) => membership.toggle(lead.instrument.ref, list)}
                />
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** picked：往自选里加时，这个合约在不在列表里（undefined 是换品种）。 */
function VenueRow({
  row,
  reference,
  picked,
  onPick,
}: {
  row: InstrumentRow
  reference: boolean
  picked?: boolean
  onPick: (ref: string) => void
}) {
  const { t } = useLingui()
  const venue = venueById(row.instrument.venue)
  const title =
    picked === undefined
      ? t({ message: `切换到 ${row.instrument.ref}`, context: 'tooltip' })
      : picked
        ? t({ message: `从列表去掉 ${row.instrument.ref}`, context: 'tooltip' })
        : t({ message: `加进列表 ${row.instrument.ref}`, context: 'tooltip' })
  return (
    <Button
      variant="ghost"
      className="kc-ss-venue-row"
      onClick={() => onPick(row.instrument.ref)}
      title={title}
      aria-pressed={picked}
    >
      {venue && <VenueLogo venue={venue} size={24} />}
      <span className="kc-ss-venue-main">
        <b>{row.instrument.code}</b>
        <span>
          {venue ? translateText(venue.name) : row.instrument.venue}
          <em>
            {row.instrument.quote === '%'
              ? t({ message: '收益率', context: '国债收益率' })
              : row.instrument.category === 'bonds'
                ? t`国债现券`
                : translateText(productName(row.instrument.product))}
          </em>
          {reference && <em>{row.quote ? t`参考` : t`未接行情`}</em>}
        </span>
      </span>
      {row.quote && (
        <span className="kc-ss-asset-price">
          <b>
            {priceText(row.quote.last, pricePrecision(row.instrument))}
            {row.instrument.quote === '%' && '%'}
          </b>
          <ChangeText value={row.quote.changePercent} />
        </span>
      )}
      {picked !== undefined && (
        <span className="kc-ss-picked">
          {picked ? <Check aria-hidden="true" /> : <Plus className="kc-ss-plus" aria-hidden="true" />}
        </span>
      )}
    </Button>
  )
}

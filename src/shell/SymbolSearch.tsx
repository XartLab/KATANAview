// SPDX-License-Identifier: AGPL-3.0-only
import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { translateText } from '../i18n/translate-message'
import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { Popover } from '@base-ui/react/popover'
import {
  Activity,
  Building2,
  Check,
  ChevronDown,
  Coins,
  Globe,
  Landmark,
  Layers,
  LayoutGrid,
  Plus,
  Search,
  SquareFunction,
  Star,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Fragment, useMemo, useState, type KeyboardEvent } from 'react'
import {
  CATEGORIES,
  PRODUCTS,
  QUOTES,
  activeView,
  applyView,
  emptyFilter,
  parseSymbolQuery,
  parseSymbolRef,
  productName,
  productsFor,
  queryChips,
  searchInstruments,
  venueById,
  venuesFor,
  type AssetRow,
  type Category,
  type InstrumentRow,
  type ProductType,
  type Quote,
  type SymbolFilter,
} from '@katanaview/market'
import { Badges } from '../ui/Badges'
import { AssetIcon, assetName } from '../ui/AssetIcon'
import { useServiceSources, type DirectoryState } from '../connections/data-sources'
import { VenueLogo } from '../ui/VenueLogo'
import { PanelState } from '../panels/kit/PanelState'
import { DirectoryFailures } from '../panels/kit/DirectoryFailures'
import { MenuEntries } from '../panels/kit/MenuEntries'
import type { ShellDialog } from '../panels/kit/types'
import { Button } from '../ui/Button'
import { useFinalFocus } from '../ui/focus-return'
import { Led } from '../ui/Led'
import { providerForView, visibleViews } from './saved-views'

// 品种搜索照抄 OpenMarket：搜索框（当前品种 + 关键词 + 比值）· 分类页签 · 左栏 已保存视图 / 筛选 / 图表对比 ·
// 中栏 资产 · 右栏 选中资产在各交易所的全部合约 · 底部键位。品种和行情只来自已连接的数据源；没连接时列表如实为空。
// 品种收藏（#234）：资产列表每行最左一颗星，点一下收藏、再点取消；列表头的星「只看收藏」打开时只列收藏的资产，没有收藏时说怎么收藏。
// 收藏跟账户走，存在个人偏好里（见 panels/kit/symbol-favorites.ts）。
// 往自选里加（mode = watchlist）时照 OpenMarket「tick what you want」：点一下加、再点一下去掉，窗口不关，已在列表里的打勾。
// 图表对比（#146）：选「相同百分比坐标轴」「新价格坐标轴」「新面板」时选中的品种加到图上比较，不换品种。
// 只有能对比的面板（图表）出这一栏。

const COMPARE = [
  ['none', msg`无`],
  ['percent', msg`相同百分比坐标轴`],
  ['scale', msg`新价格坐标轴`],
  ['pane', msg`新面板`],
] as const
type Compare = (typeof COMPARE)[number][0]

const VIEW_ICONS: Record<string, LucideIcon> = {
  all: LayoutGrid,
  hyperliquid: Activity,
  cme: Layers,
  us: Landmark,
  hk: Building2,
  ashare: Building2,
}

type Instruments = Extract<ShellDialog, { type: 'instruments' }>

export function SymbolSearch({
  dialog,
  directory,
  picked,
  favorites,
  canCompare,
  onOpenChange,
  onConnect,
  onAddConnection,
  onFormula,
  onPick,
  onGoTo,
  onFavorite,
  onRetry,
}: {
  dialog: Instruments | null
  /** null = 没有连接任何数据源 */
  directory: DirectoryState | null
  /** 往自选里加时：已经在列表里的品种（打勾）。 */
  picked?: ReadonlySet<string>
  /** 收藏的资产（跟账户走）；点星经 onFavorite 收藏 / 取消。 */
  favorites: readonly string[]
  onFavorite: (base: string) => void
  onOpenChange: (open: boolean) => void
  /** 打开「连接」窗（出错的源「去连接修」）。 */
  onConnect: () => void
  /** 打开「连接」窗的「添加」表单；provider 是预选的提供方（没有就不预选）。 */
  onAddConnection: (provider?: string) => void
  onFormula: () => void
  /** 返回一句话就显示在列表下面（窗口不关时说加上了没有）。 */
  /** 打开它的面板能对比（图表）：出「图表对比」那一栏。 */
  canCompare: boolean
  /** compare：选了「图表对比」的哪一项（null 是「无」，换品种）。 */
  onPick: (ref: string, compare: 'percent' | 'scale' | 'pane' | null) => string | void
  /** 往自选里加时点已在列表里的品种：去到它（面板里亮一下、滚过去，折叠的分组展开）；窗口不关。 */
  onGoTo?: (ref: string) => void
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
  // 每次打开（换了 dialog）从头填：跟上一次打开的比，在渲染时调整。
  const [openedFor, setOpenedFor] = useState<typeof dialog>(null)
  if (dialog && dialog !== openedFor) {
    setOpenedFor(dialog)
    setQuery(dialog.query ?? '')
    setCurrent(dialog.mode === 'watchlist' ? null : (dialog.symbol ?? null))
    setCompare(dialog.mode === 'compare' ? 'percent' : 'none')
    setActive(0)
    setNote(null)
  }

  const parsed = useMemo(() => parseSymbolQuery(query), [query])
  const rows = useMemo(() => {
    if (directory?.status !== 'ready') return []
    const found = searchInstruments(directory.instruments, directory.quotes, parsed, filter)
    return favoritesOnly ? found.filter((row) => favorites.includes(row.base)) : found
  }, [directory, parsed, filter, favoritesOnly, favorites])
  const activeRow: AssetRow | undefined = rows[Math.min(active, rows.length - 1)]
  const pick = (ref: string) => {
    const message = onPick(ref, compare === 'none' ? null : compare)
    if (message) setNote(message)
  }
  const adding = dialog?.mode === 'watchlist'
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
      const lead = activeRow.instruments[0].instrument.ref
      if (adding && picked?.has(lead)) onGoTo?.(lead)
      else pick(lead)
    }
  }
  const chips = queryChips(parsed)
  const view = activeView(filter)
  // 正式构建只列已连数据源撑得起的视图（#722）。
  const views = visibleViews(import.meta.env.PROD, directory?.instruments ?? [])
  const setCategory = (category: Category) =>
    setFilter((value) => ({
      ...value,
      category,
      venues: value.venues.filter((id) => venuesFor(category).some((venue) => venue.id === id)),
      products: value.products.filter((id) => productsFor(category).includes(id)),
    }))
  const toggleProduct = (id: ProductType) =>
    setFilter((value) => ({
      ...value,
      products: value.products.includes(id) ? value.products.filter((item) => item !== id) : [...value.products, id],
    }))
  const currentRef = current ? parseSymbolRef(current) : null

  return (
    <Dialog.Root open={dialog !== null} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="k-dlg-backdrop" />
        <Dialog.Popup className="kc-ss" finalFocus={returnFocus}>
          <Dialog.Title className="kc-visually-hidden">
            {dialog?.mode === 'compare' ? t`叠加品种` : adding ? t`加入自选` : t`品种搜索`}
          </Dialog.Title>
          <Dialog.Description className="kc-visually-hidden">
            {t({
              message: '搜索已连接数据源里的品种，或输入比值；左边按交易所、计价货币、产品类型筛选。',
              context: 'tooltip',
            })}
          </Dialog.Description>
          <header className="kc-ss-head">
            <label className="kc-ss-search">
              <Search />
              {currentRef && (
                <span className="kc-ss-current" title={t({ message: `当前：${current}`, context: 'tooltip' })}>
                  {currentRef.venue && <VenueLogo venue={currentRef.venue} />}
                  <b>{currentRef.code}</b>
                  <button type="button" aria-label={t`不按当前品种`} onClick={() => setCurrent(null)}>
                    <X />
                  </button>
                </span>
              )}
              <input
                autoFocus
                aria-label={t`搜索品种`}
                placeholder={t`搜索，或输入比值，如 SPY/GLD`}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActive(0)
                }}
                onKeyDown={onKeyDown}
              />
              {query && (
                <button type="button" className="kc-ss-clear" aria-label={t`清空搜索`} onClick={() => setQuery('')}>
                  <X />
                </button>
              )}
            </label>
            <nav className="kc-ss-cats" aria-label={t`分类`}>
              {CATEGORIES.map(([id, label]) => (
                <button type="button" key={id} aria-pressed={filter.category === id} onClick={() => setCategory(id)}>
                  {translateText(label)}
                </button>
              ))}
              <button
                type="button"
                className="kc-ss-tool"
                aria-label={t`公式`}
                title={t({ message: '公式 — 用 ÷ − + × 组合品种', context: 'tooltip' })}
                onClick={onFormula}
              >
                <SquareFunction />
              </button>
            </nav>
          </header>
          {(directory?.status === 'ready' || directory?.status === 'error') && (
            <DirectoryFailures failures={directory.failures} onRetry={onRetry} onFix={onConnect} />
          )}
          <div className={`kc-ss-body${adding ? ' is-adding' : ''}`}>
            <aside className="kc-ss-rail" aria-label={t`筛选`}>
              <section>
                <div className="kc-ss-eyebrow">{t`已保存视图`}</div>
                <div className="kc-ss-options" role="radiogroup" aria-label={t`已保存视图`}>
                  {views.map(({ view: item, backed }) => {
                    const Icon = VIEW_ICONS[item.id] ?? LayoutGrid
                    const radio = (
                      <button
                        type="button"
                        role="radio"
                        aria-checked={view === item.id}
                        onClick={() => setFilter(applyView(item.id))}
                      >
                        <Icon />
                        <span>{translateText(item.name)}</span>
                        {view === item.id && <Check className="kc-ss-check" />}
                      </button>
                    )
                    if (backed) return <Fragment key={item.id}>{radio}</Fragment>
                    // 没数据源的视图：「无数据源」是个按钮（#1652），点了打开添加连接表单并预选能供这个视图的提供方；
                    // 按钮里不能再套按钮，所以它是单选钮的兄弟。
                    return (
                      <div className="kc-ss-view" role="none" key={item.id}>
                        {radio}
                        <button
                          type="button"
                          className="kc-ss-hint"
                          aria-label={t`无数据源，添加连接：${translateText(item.name)}`}
                          onClick={() => onAddConnection(providerForView(item, sources))}
                        >
                          {t`无数据源`}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </section>
              <hr />
              <section>
                <div className="kc-ss-eyebrow">{t`筛选`}</div>
                <div className="kc-ss-field">
                  <span>{t`交易所`}</span>
                  <VenueFilter
                    category={filter.category}
                    value={filter.venues}
                    onValue={(venues) => setFilter((value) => ({ ...value, venues }))}
                  />
                </div>
                <div className="kc-ss-field">
                  <span>{t`计价货币`}</span>
                  <QuoteFilter value={filter.quote} onValue={(quote) => setFilter((value) => ({ ...value, quote }))} />
                </div>
                {productsFor(filter.category).length > 0 && (
                  <div className="kc-ss-field">
                    <span>{t`产品类型`}</span>
                    <div className="kc-ss-pills" role="group" aria-label={t`产品类型`}>
                      {PRODUCTS.filter(([id]) => productsFor(filter.category).includes(id)).map(([id, label]) => (
                        <button
                          type="button"
                          key={id}
                          aria-pressed={filter.products.includes(id)}
                          onClick={() => toggleProduct(id)}
                        >
                          {translateText(label)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
              {!adding && canCompare && (
                <>
                  <hr />
                  <section>
                    <div className="kc-ss-eyebrow">{t`图表对比`}</div>
                    <div className="kc-ss-options" role="radiogroup" aria-label={t`图表对比`}>
                      {COMPARE.map(([id, label]) => (
                        <button
                          type="button"
                          role="radio"
                          key={id}
                          aria-checked={compare === id}
                          onClick={() => setCompare(id)}
                        >
                          <span>{i18n._(label)}</span>
                          {compare === id && <Check className="kc-ss-check" />}
                        </button>
                      ))}
                    </div>
                  </section>
                </>
              )}
            </aside>
            <section className="kc-ss-assets" aria-label={t`资产`}>
              <div className="kc-ss-col-head">
                <b>{t`资产`}</b>
                {parsed.ratio && <span className="kc-ss-chip">{t`比值`}</span>}
                {chips.map((chip, index) => (
                  <span className="kc-ss-chip" key={index}>
                    {translateText(chip)}
                  </span>
                ))}
                <button
                  type="button"
                  className={`kc-ss-fav${favoritesOnly ? ' is-on' : ''}`}
                  aria-pressed={favoritesOnly}
                  aria-label={t`只看收藏`}
                  title={t({ message: '只看收藏', context: 'tooltip' })}
                  onClick={() => setFavoritesOnly((value) => !value)}
                >
                  <Star />
                </button>
              </div>
              <div className="kc-ss-list">
                <AssetList
                  directory={directory}
                  rows={rows}
                  active={Math.min(active, rows.length - 1)}
                  picked={picked}
                  favorites={favorites}
                  favoritesOnly={favoritesOnly}
                  onFavorite={onFavorite}
                  onActive={setActive}
                  onPick={pick}
                  onGoTo={onGoTo}
                  adding={adding}
                  onAddConnection={() => onAddConnection()}
                />
              </div>
              {note && (
                <p role="status" className="kc-ss-note">
                  {note}
                </p>
              )}
            </section>
          </div>
          <footer className="kc-ss-foot">
            <span>
              <kbd className="k-kbd">↑↓</kbd>
              {t`导航`}
            </span>
            <span>
              <kbd className="k-kbd">↵</kbd>
              {adding ? t`加入` : t`打开`}
            </span>
            <span>
              <kbd className="k-kbd">Esc</kbd>
              {t`关闭`}
            </span>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** 交易所多选下拉（照 OpenMarket scope-filter-menu）：搜索 + 两列勾选 + 全选 / 全部清除 / 完成。按当前分类列出。 */
function VenueFilter({
  category,
  value,
  onValue,
}: {
  category: Category
  value: string[]
  onValue: (venues: string[]) => void
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const all = venuesFor(category)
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
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setSearch('')
      }}
    >
      <Popover.Trigger className="kc-ss-refine" aria-label={t`交易所：${label}`}>
        <Globe />
        <span>{label}</span>
        <ChevronDown className="kc-ss-chevron" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={4}>
          <Popover.Popup className="k-pop kc-venue-pop" aria-label={t`交易所`}>
            <label className="kc-venue-search">
              <Search />
              <input
                autoFocus
                aria-label={t`筛选交易所`}
                placeholder={t`筛选交易所`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <div className="kc-venue-grid" role="group" aria-label={t`交易所列表`}>
              {shown.length === 0 && <p className="kc-venue-empty">{t`没有匹配的交易所`}</p>}
              {shown.map((venue) => {
                const checked = value.includes(venue.id)
                return (
                  <button
                    type="button"
                    key={venue.id}
                    role="checkbox"
                    aria-checked={checked}
                    className="kc-venue-item"
                    onClick={() => toggle(venue.id)}
                  >
                    <VenueLogo venue={venue} />
                    <span className="kc-venue-name">{translateText(venue.name)}</span>
                    <Led bare label={t`${translateText(venue.name)} 未连接`} />
                    <span className="kc-venue-check">{checked && <Check />}</span>
                  </button>
                )
              })}
            </div>
            <footer className="kc-venue-foot">
              <button type="button" onClick={() => onValue(all.map((venue) => venue.id))}>
                {t`全选`}
              </button>
              <button type="button" disabled={value.length === 0} onClick={() => onValue([])}>
                {t`全部清除`}
              </button>
              <button type="button" className="kc-venue-done" onClick={() => setOpen(false)}>
                {t`完成`}
              </button>
            </footer>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

function QuoteFilter({ value, onValue }: { value: Quote | null; onValue: (quote: Quote | null) => void }) {
  const { t } = useLingui()
  const label = value ?? t`任意计价货币`
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="kc-ss-refine" aria-label={t`计价货币：${label}`}>
        <Coins />
        <span>{label}</span>
        <ChevronDown className="kc-ss-chevron" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={4}>
          <Menu.Popup className="k-pop kc-quote-pop" aria-label={t`计价货币`}>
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
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`
const priceText = (value: number, precision: number) =>
  value.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision })

function AssetList({
  directory,
  rows,
  active,
  picked,
  favorites,
  favoritesOnly,
  onFavorite,
  onActive,
  onPick,
  onGoTo,
  adding,
  onAddConnection,
}: {
  /** 往自选里加：点一行只加不减，去掉要点行尾的勾。 */
  adding: boolean
  directory: DirectoryState | null
  rows: AssetRow[]
  active: number
  picked?: ReadonlySet<string>
  favorites: readonly string[]
  favoritesOnly: boolean
  onFavorite: (base: string) => void
  onActive: (index: number) => void
  onPick: (ref: string) => void
  onGoTo?: (ref: string) => void
  onAddConnection: () => void
}) {
  const { t } = useLingui()
  // 展开了「+N」的资产：下面列出它在别的交易所、别的合约类型上的品种。
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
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
  if (rows.length === 0 && favoritesOnly)
    return (
      <PanelState title={favorites.length === 0 ? t`还没有收藏的品种` : t`收藏里没有匹配的品种`}>
        <p>
          {favorites.length === 0
            ? t({ message: '点资产左边的星收藏它，之后打开「只看收藏」就只列收藏的品种。' })
            : t({ message: '换个关键词，放宽左边的筛选，或者关掉「只看收藏」看全部。' })}
        </p>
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
        const rest = row.instruments.slice(1)
        const open = expanded.has(row.base)
        const venue = venueById(lead.instrument.venue)
        const leadPicked = picked?.has(lead.instrument.ref) === true
        return (
          <div key={row.base} role="rowgroup" className="kc-ss-asset-group">
            <div
              role="row"
              aria-selected={index === active}
              className="kc-ss-asset"
              onMouseEnter={() => onActive(index)}
              // 往自选里加时点一行只加不减（已在列表里就去到它），免得连点两下把刚加的又去掉；去掉点行尾的勾。
              onClick={() => (adding && leadPicked ? onGoTo?.(lead.instrument.ref) : onPick(lead.instrument.ref))}
            >
              <span role="gridcell" className="kc-ss-star-cell">
                <button
                  type="button"
                  className={`kc-ss-star${starred ? ' is-on' : ''}`}
                  aria-label={starred ? t`取消收藏：${row.base}` : t`收藏：${row.base}`}
                  aria-pressed={starred}
                  onClick={(event) => {
                    event.stopPropagation()
                    onFavorite(row.base)
                  }}
                >
                  <Star />
                </button>
              </span>
              <span role="gridcell" className="kc-ss-asset-cell">
                <AssetIcon base={row.base} />
                <span className="kc-ss-asset-main">
                  <span className="kc-ss-asset-title">
                    <b>{lead.instrument.code}</b>
                    <Badges instrument={lead.instrument} />
                  </span>
                  <span>
                    {assetName(row.base) ?? row.base}
                    <em className="kc-ss-kind">{translateText(productName(lead.instrument.product))}</em>
                  </span>
                </span>
                <span className="kc-ss-asset-venue">{venue ? translateText(venue.name) : lead.instrument.venue}</span>
                {rest.length > 0 && (
                  <button
                    type="button"
                    className="kc-ss-more"
                    aria-expanded={open}
                    aria-label={t`${row.base} 的另外 ${plural(rest.length, { other: '# 个品种' })}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      setExpanded((current) => {
                        const next = new Set(current)
                        if (next.has(row.base)) next.delete(row.base)
                        else next.add(row.base)
                        return next
                      })
                    }}
                  >
                    +{rest.length}
                    <ChevronDown aria-hidden="true" />
                  </button>
                )}
                {lead.quote && (
                  <span className="kc-ss-asset-price">
                    <b>{priceText(lead.quote.last, lead.instrument.precision)}</b>
                    <span className={lead.quote.changePercent >= 0 ? 'is-up' : 'is-down'}>
                      {signed(lead.quote.changePercent)}
                    </span>
                  </span>
                )}
                {adding && (
                  <AddMark
                    picked={leadPicked}
                    code={lead.instrument.code}
                    onRemove={() => onPick(lead.instrument.ref)}
                  />
                )}
              </span>
            </div>
            {open && (
              <div className="kc-ss-sub">
                {rest.map((item) => (
                  <VenueRow
                    key={item.instrument.ref}
                    row={item}
                    picked={adding ? picked?.has(item.instrument.ref) === true : undefined}
                    onPick={onPick}
                    onGoTo={onGoTo}
                  />
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** 行尾的加号或勾（照 TradingView 加品种窗每行最右的 + / ✓，tradingview.com/chart，2026-11-11 实操）：没在列表里是加号（点整行就加）；
 *  已在列表里是勾，点勾才从列表去掉。 */
function AddMark({ picked, code, onRemove }: { picked: boolean; code: string; onRemove: () => void }) {
  const { t } = useLingui()
  return picked ? (
    <button
      type="button"
      className="kc-ss-mark is-added"
      aria-label={t`从列表去掉 ${code}`}
      title={t({ message: `已在列表里，点一下去掉`, context: 'tooltip' })}
      onClick={(event) => {
        event.stopPropagation()
        onRemove()
      }}
    >
      <Check aria-hidden="true" />
    </button>
  ) : (
    <span className="kc-ss-mark" aria-hidden="true">
      <Plus />
    </span>
  )
}

/** picked：往自选里加时，这个合约在不在列表里（undefined 是换品种）。 */
function VenueRow({
  row,
  picked,
  onPick,
  onGoTo,
}: {
  row: InstrumentRow
  picked?: boolean
  onPick: (ref: string) => void
  onGoTo?: (ref: string) => void
}) {
  const { t } = useLingui()
  const venue = venueById(row.instrument.venue)
  const title =
    picked === undefined
      ? t({ message: `切换到 ${row.instrument.ref}`, context: 'tooltip' })
      : picked
        ? t({ message: `从列表去掉 ${row.instrument.ref}`, context: 'tooltip' })
        : t({ message: `加进列表 ${row.instrument.ref}`, context: 'tooltip' })
  const adding = picked !== undefined
  const Row = adding ? 'div' : 'button'
  return (
    <Row
      {...(adding ? { role: 'button', tabIndex: 0 } : { type: 'button' as const })}
      className="kc-ss-venue-row"
      // 往自选里加时点一行只加不减（已在列表里就去到它）；去掉点行尾的勾。
      onClick={() => (adding && picked ? onGoTo?.(row.instrument.ref) : onPick(row.instrument.ref))}
      title={title}
    >
      {venue && <VenueLogo venue={venue} size={24} />}
      <span className="kc-ss-venue-main">
        <b>
          {row.instrument.base}
          <i>{row.instrument.quote}</i>
        </b>
        <span>
          {venue ? translateText(venue.name) : row.instrument.venue}
          <em>{translateText(productName(row.instrument.product))}</em>
        </span>
      </span>
      {row.quote && (
        <span className="kc-ss-asset-price">
          <b>{priceText(row.quote.last, row.instrument.precision)}</b>
          <span className={row.quote.changePercent >= 0 ? 'is-up' : 'is-down'}>{signed(row.quote.changePercent)}</span>
        </span>
      )}
      {picked !== undefined && (
        <AddMark picked={picked} code={row.instrument.code} onRemove={() => onPick(row.instrument.ref)} />
      )}
    </Row>
  )
}

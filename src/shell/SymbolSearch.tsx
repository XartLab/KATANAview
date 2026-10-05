import { Dialog } from '@base-ui/react/dialog'
import { Menu } from '@base-ui/react/menu'
import { Popover } from '@base-ui/react/popover'
import { Activity, Building2, Check, ChevronDown, Coins, Globe, Landmark, Layers, LayoutGrid, Search, SquareFunction, Star, X, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { CATEGORIES, PRODUCTS, QUOTES, SAVED_VIEWS, activeView, applyView, emptyFilter, parseSymbolRef, productsFor, venuesFor, type Category, type ProductType, type Quote, type SymbolFilter } from '../market/catalog'
import { parseSymbolQuery, queryChips } from '../market/query'
import { VenueLogo } from '../market/VenueLogo'
import { PanelState } from '../panels/kit/PanelState'
import { MenuEntries } from '../panels/kit/MenuEntries'
import type { ShellDialog } from '../panels/kit/types'
import { Button } from '../ui/controls'
import { Led } from '../ui/status'

// 品种搜索照抄 OpenMarket：搜索框（当前品种 + 关键词 + 比值）· 分类页签 · 左栏 已保存视图 / 筛选 / 图表对比 ·
// 中栏 资产 · 右栏 选中资产在各交易所的全部合约 · 底部键位。品种和行情只来自已连接的数据源，现在没有连接，列表如实为空。

const COMPARE = [['none', '无'], ['percent', '相同百分比坐标轴'], ['scale', '新价格坐标轴'], ['pane', '新面板']] as const
type Compare = (typeof COMPARE)[number][0]

const VIEW_ICONS: Record<string, LucideIcon> = { all: LayoutGrid, hyperliquid: Activity, cme: Layers, us: Landmark, hk: Building2, ashare: Building2 }

type Instruments = Extract<ShellDialog, { type: 'instruments' }>

export function SymbolSearch({ dialog, onOpenChange, onConnect, onFormula }: {
  dialog: Instruments | null
  onOpenChange: (open: boolean) => void
  onConnect: () => void
  onFormula: () => void
}) {
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState<string | null>(null)
  const [filter, setFilter] = useState<SymbolFilter>(emptyFilter)
  const [compare, setCompare] = useState<Compare>('none')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  useEffect(() => {
    if (!dialog) return
    setQuery(dialog.query ?? '')
    setCurrent(dialog.symbol ?? null)
    setCompare(dialog.mode === 'compare' ? 'percent' : 'none')
  }, [dialog])

  const parsed = useMemo(() => parseSymbolQuery(query), [query])
  const chips = queryChips(parsed)
  const view = activeView(filter)
  const setCategory = (category: Category) => setFilter((value) => ({
    ...value,
    category,
    venues: value.venues.filter((id) => venuesFor(category).some((venue) => venue.id === id)),
    products: value.products.filter((id) => productsFor(category).includes(id)),
  }))
  const toggleProduct = (id: ProductType) => setFilter((value) => ({ ...value, products: value.products.includes(id) ? value.products.filter((item) => item !== id) : [...value.products, id] }))
  const currentRef = current ? parseSymbolRef(current) : null

  return <Dialog.Root open={dialog !== null} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Backdrop className="k-dlg-backdrop" />
      <Dialog.Popup className="kc-ss">
        <Dialog.Title className="kc-visually-hidden">{dialog?.mode === 'compare' ? '叠加品种' : '品种搜索'}</Dialog.Title>
        <Dialog.Description className="kc-visually-hidden">搜索已连接数据源里的品种，或输入比值；左边按交易所、计价货币、产品类型筛选。</Dialog.Description>
        <header className="kc-ss-head">
          <label className="kc-ss-search">
            <Search />
            {currentRef && <span className="kc-ss-current" title={`当前：${current}`}>
              {currentRef.venue && <VenueLogo venue={currentRef.venue} />}
              <b>{currentRef.code}</b>
              <button type="button" aria-label="不按当前品种" onClick={() => setCurrent(null)}><X /></button>
            </span>}
            <input autoFocus aria-label="搜索品种" placeholder="搜索，或输入比值，如 SPY/GLD" value={query} onChange={(event) => setQuery(event.target.value)} />
            {query && <button type="button" className="kc-ss-clear" aria-label="清空搜索" onClick={() => setQuery('')}><X /></button>}
          </label>
          <nav className="kc-ss-cats" aria-label="分类">
            {CATEGORIES.map(([id, label]) => <button type="button" key={id} aria-pressed={filter.category === id} onClick={() => setCategory(id)}>{label}</button>)}
            <button type="button" className="kc-ss-tool" aria-label="公式" title="公式 — 用 ÷ − + × 组合品种" onClick={onFormula}><SquareFunction /></button>
          </nav>
        </header>
        <div className="kc-ss-body">
          <aside className="kc-ss-rail" aria-label="筛选">
            <section>
              <div className="kc-ss-eyebrow">已保存视图</div>
              <div className="kc-ss-options" role="radiogroup" aria-label="已保存视图">
                {SAVED_VIEWS.map((item) => {
                  const Icon = VIEW_ICONS[item.id] ?? LayoutGrid
                  return <button type="button" role="radio" key={item.id} aria-checked={view === item.id} onClick={() => setFilter(applyView(item.id))}>
                    <Icon /><span>{item.name}</span>{view === item.id && <Check className="kc-ss-check" />}
                  </button>
                })}
              </div>
            </section>
            <hr />
            <section>
              <div className="kc-ss-eyebrow">筛选</div>
              <div className="kc-ss-field">
                <span>交易所</span>
                <VenueFilter category={filter.category} value={filter.venues} onValue={(venues) => setFilter((value) => ({ ...value, venues }))} />
              </div>
              <div className="kc-ss-field">
                <span>计价货币</span>
                <QuoteFilter value={filter.quote} onValue={(quote) => setFilter((value) => ({ ...value, quote }))} />
              </div>
              {productsFor(filter.category).length > 0 && <div className="kc-ss-field">
                <span>产品类型</span>
                <div className="kc-ss-pills" role="group" aria-label="产品类型">
                  {PRODUCTS.filter(([id]) => productsFor(filter.category).includes(id)).map(([id, label]) =>
                    <button type="button" key={id} aria-pressed={filter.products.includes(id)} onClick={() => toggleProduct(id)}>{label}</button>)}
                </div>
              </div>}
            </section>
            <hr />
            <section>
              <div className="kc-ss-eyebrow">图表对比</div>
              <div className="kc-ss-options" role="radiogroup" aria-label="图表对比">
                {COMPARE.map(([id, label]) => <button type="button" role="radio" key={id} aria-checked={compare === id} onClick={() => setCompare(id)}>
                  <span>{label}</span>{compare === id && <Check className="kc-ss-check" />}
                </button>)}
              </div>
            </section>
          </aside>
          <section className="kc-ss-assets" aria-label="资产">
            <div className="kc-ss-col-head">
              <b>资产</b>
              {parsed.ratio && <span className="kc-ss-chip">比值</span>}
              {chips.map((chip) => <span className="kc-ss-chip" key={chip}>{chip}</span>)}
              <button type="button" className={`kc-ss-fav${favoritesOnly ? ' is-on' : ''}`} aria-pressed={favoritesOnly} aria-label="只看收藏" title="只看收藏" onClick={() => setFavoritesOnly((value) => !value)}><Star /></button>
            </div>
            <div className="kc-ss-list">
              <PanelState tag="未连接" title="没有可用的品种" actions={<Button onClick={onConnect}>连接…</Button>}>
                <p>品种和行情来自已连接的数据源，现在一个都没连。</p>
              </PanelState>
            </div>
          </section>
          <aside className="kc-ss-venues" aria-label="交易场所">
            <div className="kc-ss-col-head"><b>交易场所</b><span className="kc-ss-count">0 个</span></div>
            <div className="kc-ss-venue-card">
              <p><Led label="未连接" />选中一个资产，这里列出它在各交易所的全部合约：现货、永续、期货，带计价货币和价格。</p>
            </div>
          </aside>
        </div>
        <footer className="kc-ss-foot">
          <span><kbd className="k-kbd">↑↓</kbd>导航</span>
          <span><kbd className="k-kbd">↵</kbd>打开</span>
          <span><kbd className="k-kbd">Esc</kbd>关闭</span>
        </footer>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

/** 交易所多选下拉（照 OpenMarket scope-filter-menu）：搜索 + 两列勾选 + 全选 / 全部清除 / 完成。按当前分类列出。 */
function VenueFilter({ category, value, onValue }: { category: Category; value: string[]; onValue: (venues: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const all = venuesFor(category)
  const shown = all.filter((venue) => !search.trim() || [venue.name, venue.id, ...(venue.aliases ?? [])].some((word) => word.toLowerCase().includes(search.trim().toLowerCase())))
  const label = value.length === 0 ? '任意交易所' : value.length === 1 ? all.find((venue) => venue.id === value[0])?.name ?? value[0] : `${value.length} 个交易所`
  const toggle = (id: string) => onValue(value.includes(id) ? value.filter((item) => item !== id) : [...value, id])
  return <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) setSearch('') }}>
    <Popover.Trigger className="kc-ss-refine" aria-label={`交易所：${label}`}><Globe /><span>{label}</span><ChevronDown className="kc-ss-chevron" /></Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={4}>
        <Popover.Popup className="k-pop kc-venue-pop" aria-label="交易所">
          <label className="kc-venue-search"><Search /><input autoFocus aria-label="筛选交易所" placeholder="筛选交易所" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <div className="kc-venue-grid" role="group" aria-label="交易所列表">
            {shown.length === 0 && <p className="kc-venue-empty">没有匹配的交易所</p>}
            {shown.map((venue) => {
              const checked = value.includes(venue.id)
              return <button type="button" key={venue.id} role="checkbox" aria-checked={checked} className="kc-venue-item" onClick={() => toggle(venue.id)}>
                <VenueLogo venue={venue} />
                <span className="kc-venue-name">{venue.name}</span>
                <Led label={`${venue.name} 未连接`} />
                <span className="kc-venue-check">{checked && <Check />}</span>
              </button>
            })}
          </div>
          <footer className="kc-venue-foot">
            <button type="button" onClick={() => onValue(all.map((venue) => venue.id))}>全选</button>
            <button type="button" disabled={value.length === 0} onClick={() => onValue([])}>全部清除</button>
            <button type="button" className="kc-venue-done" onClick={() => setOpen(false)}>完成</button>
          </footer>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}

function QuoteFilter({ value, onValue }: { value: Quote | null; onValue: (quote: Quote | null) => void }) {
  const label = value ?? '任意计价货币'
  return <Menu.Root modal={false}>
    <Menu.Trigger className="kc-ss-refine" aria-label={`计价货币：${label}`}><Coins /><span>{label}</span><ChevronDown className="kc-ss-chevron" /></Menu.Trigger>
    <Menu.Portal><Menu.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={4}>
      <Menu.Popup className="k-pop kc-quote-pop" aria-label="计价货币">
        <MenuEntries entries={[
          { type: 'item', label: '任意计价货币', checked: value === null, onSelect: () => onValue(null) },
          ...QUOTES.map((quote) => ({ type: 'item' as const, label: quote, checked: value === quote, onSelect: () => onValue(quote) })),
        ]} />
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>
}

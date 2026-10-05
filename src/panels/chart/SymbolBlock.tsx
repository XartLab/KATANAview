import { Popover } from '@base-ui/react/popover'
import { ChevronDown, ChevronUp, Maximize2, Search, X } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { CATEGORIES, parseSymbolRef, type Category } from '../../market/catalog'
import { QUICK_TOKENS, TOKEN_LEGEND } from '../../market/query'
import { VenueLogo } from '../../market/VenueLogo'
import { Button } from '../../ui/controls'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'

// 工具条品种块照 OpenMarket tb-symbol：上行交易所、下行代码。点击开完整搜索；悬停弹快速下拉（quick-symbol-search-dropdown）：
// 当前品种 + 更换代码 + 展开；一行常用关键词（「更多」展开全部词表）；分类；结果。没有连接时结果如实为空。

export function SymbolBlock({ ctx }: { ctx: PanelContext }) {
  const [open, setOpen] = useState(false)
  const symbol = ctx.instance.symbol
  const ref = symbol ? parseSymbolRef(symbol) : null
  const openSearch = (query?: string) => {
    setOpen(false)
    ctx.openDialog({ type: 'instruments', ...(query?.trim() ? { query: query.trim() } : {}) })
  }
  // 点击不交给 Popover（它会把悬停打开的浮层切成「点击打开」并停掉悬停），直接开完整搜索。
  return <Popover.Root open={open} onOpenChange={(next, details) => { if (details.reason !== 'trigger-press') setOpen(next) }}>
    <Popover.Trigger openOnHover delay={200} closeDelay={150} className="kc-symbol-block" aria-label={symbol ? `品种：${symbol}` : '选择品种'}
      onPointerDown={(event) => event.preventBaseUIHandler()} onMouseDown={(event) => event.preventBaseUIHandler()}
      onClick={(event) => { event.preventBaseUIHandler(); openSearch() }}>
      <span className="kc-symbol-block-venue">{ref?.venue?.name ?? (symbol ? '—' : '未连接')}</span>
      <span className="kc-symbol-block-code">{ref?.code ?? '选择品种'}</span>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={4}>
        <Popover.Popup className="kc-qs" aria-label="快速换品种">
          <QuickSymbolSearch ctx={ctx} onSearch={openSearch} />
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}

function QuickSymbolSearch({ ctx, onSearch }: { ctx: PanelContext; onSearch: (query?: string) => void }) {
  const [query, setQuery] = useState('')
  const [legend, setLegend] = useState(false)
  const [category, setCategory] = useState<Category>('all')
  const symbol = ctx.instance.symbol
  const ref = symbol ? parseSymbolRef(symbol) : null
  const addToken = (word: string) => setQuery((value) => value.split(/\s+/).includes(word) ? value : `${value.trim()} ${word}`.trim())
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter') { event.preventDefault(); onSearch(query) } }
  return <>
    <div className="kc-qs-bar">
      <label className="kc-qs-field">
        <Search />
        {ref && <span className="kc-qs-pill" title={symbol!}>{ref.venue && <VenueLogo venue={ref.venue} size={14} />}{ref.code}</span>}
        <input aria-label="更换代码" placeholder="更换代码…" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onKeyDown} />
        {query && <button type="button" className="kc-ss-clear" aria-label="清空" onClick={() => setQuery('')}><X /></button>}
      </label>
      <button type="button" className="kc-qs-expand" aria-label="展开完整搜索" title="展开完整搜索" onClick={() => onSearch(query)}><Maximize2 /></button>
    </div>
    {legend ? <div className="kc-qs-legend">
      <header><span>这些词可以直接输入，顺序不限</span><button type="button" className="kc-qs-more" onClick={() => setLegend(false)}>收起<ChevronUp /></button></header>
      {TOKEN_LEGEND.map(([label, words]) => <div className="kc-qs-legend-row" key={label}>
        <span>{label}</span>
        <div>{words.map((word) => <button type="button" className="kc-qs-token" key={word} onClick={() => addToken(word)}>{word}</button>)}</div>
      </div>)}
    </div> : <div className="kc-qs-tokens">
      <div className="kc-qs-token-row">{QUICK_TOKENS.map((word) => <button type="button" className="kc-qs-token" key={word} onClick={() => addToken(word)}>{word}</button>)}</div>
      <button type="button" className="kc-qs-more" onClick={() => setLegend(true)}>更多<ChevronDown /></button>
    </div>}
    <nav className="kc-qs-cats" aria-label="分类">
      {CATEGORIES.map(([id, label]) => <button type="button" key={id} aria-pressed={category === id} onClick={() => setCategory(id)}>{label}</button>)}
    </nav>
    <div className="kc-qs-results">
      <PanelState tag="未连接" title="没有可用的品种" actions={<Button size="sm" onClick={() => ctx.openDialog({ type: 'connections' })}>连接…</Button>}>
        <p>品种来自已连接的数据源。</p>
      </PanelState>
    </div>
  </>
}

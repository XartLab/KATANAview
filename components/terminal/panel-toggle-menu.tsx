'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PANEL_SPECS, type PanelType } from './panel-registry'

export const PANEL_CATEGORIES = ['全部', '行情', '分析', '交易', '系统'] as const
export type PanelCategory = (typeof PANEL_CATEGORIES)[number]

const CATEGORY_TYPES: Record<Exclude<PanelCategory, '全部'>, readonly PanelType[]> = {
  行情: [
    'watchlist',
    'chart',
    'tvterminal',
    'orderbook',
    'tape',
    'footprint',
    'liquidity',
    'flowsummary',
    'orderflowchart',
    'heatmap',
    'marketoverview',
    'indexstrip',
    'marketscan',
    'limitup',
    'sentiment',
    'events',
  ],
  分析: [
    'screener',
    'ai',
    'backtest',
    'news',
    'pokieticker',
    'viz',
    'financials',
    'fundmetrics',
    'shareholding',
    'dividends',
    'rotation',
    'concepts',
    'optanalytics',
    'correlation',
    'vbtstats',
    'vbtsweep',
    'vbtmonthly',
    'vbtmaemfe',
  ],
  交易: ['order', 'ticket', 'options', 'prediction', 'portanalytics', 'stresstest', 'journal', 'fx'],
  系统: ['alerts', 'intel', 'web', 'evidence', 'hotkeys', 'orderflowdebug'],
}

const CATEGORY_BY_TYPE = new Map<PanelType, Exclude<PanelCategory, '全部'>>(
  Object.entries(CATEGORY_TYPES).flatMap(([category, types]) =>
    types.map((type) => [type, category as Exclude<PanelCategory, '全部'>]),
  ),
)

export type PanelDiscoveryEntry = {
  type: PanelType
  category: Exclude<PanelCategory, '全部'>
  label: string
  icon: string
  commands: readonly string[]
  multiInstance: boolean
}
export function resetPanelDiscoveryFilters(): { query: string; category: PanelCategory } {
  return { query: '', category: '全部' }
}

/**
 * Return registry-backed entries shown by the discovery surface.
 * Search covers labels, stable panel types, and GO bar aliases.
 */
export function panelDiscoveryEntries(
  query = '',
  category: PanelCategory = '全部',
): PanelDiscoveryEntry[] {
  const normalizedQuery = query.trim().toLowerCase()

  return PANEL_SPECS.flatMap((spec) => {
    // Unclassified future registrations are intentionally discoverable in 系统,
    // rather than silently disappearing from the surface.
    const panelCategory = CATEGORY_BY_TYPE.get(spec.type) ?? '系统'
    if (category !== '全部' && panelCategory !== category) return []
    const searchable = [spec.meta.label, spec.type, ...spec.commands].join(' ').toLowerCase()
    if (normalizedQuery && !searchable.includes(normalizedQuery)) return []
    return [{
      type: spec.type,
      category: panelCategory,
      label: spec.meta.label,
      icon: spec.meta.icon,
      commands: spec.commands,
      multiInstance: spec.multiInstance,
    }]
  })
}

export function panelDiscoveryGroups(
  query = '',
  category: PanelCategory = '全部',
): { label: Exclude<PanelCategory, '全部'>; entries: PanelDiscoveryEntry[] }[] {
  const entries = panelDiscoveryEntries(query, category)
  return PANEL_CATEGORIES.slice(1)
    .map((label) => ({
      label: label as Exclude<PanelCategory, '全部'>,
      entries: entries.filter((entry) => entry.category === label),
    }))
    .filter((group) => group.entries.length > 0)
}


export function PanelToggleMenu({
  visibleTypes,
  onToggle,
  onAddPanel,
}: {
  visibleTypes: Set<PanelType>
  /** Existing singleton visibility pathway. */
  onToggle: (type: PanelType) => void
  /** Existing add pathway; omitted by older callers to retain toggle-only behavior. */
  onAddPanel?: (type: PanelType) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<PanelCategory>('全部')
  const rootRef = useRef<HTMLDivElement>(null)
  const closeMenu = useCallback(() => {
    const reset = resetPanelDiscoveryFilters()
    setOpen(false)
    setQuery(reset.query)
    setCategory(reset.category)
  }, [])

  useEffect(() => {
    if (!open) return
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) closeMenu()
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') closeMenu()
    }
    // 延后一 tick 再挂监听：避免捕获到"打开菜单"这次点击自身冒泡/重派发的事件
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', onDocClick)
      document.addEventListener('keydown', onKey)
    }, 0)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [closeMenu, open])


  const filtered = useMemo(
    () => panelDiscoveryGroups(query, category),
    [category, query],
  )
  return (
    <div className="panel-toggle-wrap" ref={rootRef}>
      <md-filled-tonal-button
        class="add-panel-btn"
        onClick={() => {
          if (open) closeMenu()
          else setOpen(true)
        }}
      >
        <md-icon slot="icon">dashboard_customize</md-icon>
        面板
      </md-filled-tonal-button>
      {open && (
        <div className="panel-toggle-menu no-drag" role="menu" aria-label="面板发现">
          <div className="panel-toggle-search">
            <md-icon aria-hidden="true">search</md-icon>
            <input
              autoFocus
              type="text"
              placeholder="搜索面板…"
              aria-label="搜索面板"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="panel-toggle-categories" role="tablist" aria-label="按类别筛选">
            {PANEL_CATEGORIES.map((option) => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={category === option}
                aria-controls="panel-toggle-results"
                onClick={() => setCategory(option)}
              >
                {option}
              </button>
            ))}
          </div>
          <div id="panel-toggle-results" role="tabpanel" aria-label="面板列表" className="panel-toggle-list">
            {filtered.length === 0 && (
              <div className="panel-toggle-empty md-typescale-body-small">无匹配面板</div>
            )}
            {filtered.map((cat) => (
              <div key={cat.label} className="panel-toggle-group">
                <div className="panel-toggle-group-label md-typescale-label-small">
                  {cat.label}
                </div>
                {cat.entries.map((entry) => {
                  const visible = visibleTypes.has(entry.type)
                  return (
                    <div key={entry.type} className="panel-toggle-entry">
                      <button
                        type="button"
                        className="panel-toggle-row"
                        onClick={() => onToggle(entry.type)}
                        aria-pressed={visible}
                        aria-label={`${visible ? '隐藏' : '显示'}${entry.label}`}
                      >
                        <md-icon aria-hidden="true">{entry.icon}</md-icon>
                        <span className="panel-toggle-row-label">{entry.label}</span>
                        <md-icon aria-hidden="true" className="panel-toggle-eye">
                          {visible ? 'visibility' : 'visibility_off'}
                        </md-icon>
                      </button>
                      {onAddPanel && entry.multiInstance && (
                        <button
                          type="button"
                          className="panel-toggle-add"
                          onClick={() => onAddPanel(entry.type)}
                          aria-label={`添加${entry.label}`}
                        >
                          添加
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

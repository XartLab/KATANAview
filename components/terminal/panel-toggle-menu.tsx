'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { PANEL_META, type PanelType } from './panel-registry'

const CATEGORIES: { label: string; types: PanelType[] }[] = [
  {
    label: '行情',
    types: [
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
      'sentiment',
      'events',
    ],
  },
  {
    label: '分析',
    types: [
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
  },
  { label: '交易', types: ['order', 'options', 'prediction', 'portanalytics', 'stresstest', 'journal'] },
  { label: '系统', types: ['alerts', 'intel', 'web', 'evidence'] },
]

export function PanelToggleMenu({
  visibleTypes,
  onToggle,
}: {
  visibleTypes: Set<PanelType>
  onToggle: (type: PanelType) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function onDocClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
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
  }, [open])


  const q = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    return CATEGORIES.map((cat) => ({
      ...cat,
      types: cat.types.filter((t) => !q || PANEL_META[t].label.toLowerCase().includes(q)),
    })).filter((cat) => cat.types.length > 0)
  }, [q])

  return (
    <div className="panel-toggle-wrap" ref={rootRef}>
      <md-filled-tonal-button
        class="add-panel-btn"
        onClick={() => {
          setOpen((value) => {
            if (value) setQuery('')
            return !value
          })
        }}
      >
        <md-icon slot="icon">dashboard_customize</md-icon>
        面板
      </md-filled-tonal-button>
      {open && (
        <div className="panel-toggle-menu no-drag" role="menu" aria-label="面板显隐">
          <div className="panel-toggle-search">
            <md-icon aria-hidden="true">search</md-icon>
            <input
              autoFocus
              type="text"
              placeholder="搜索面板…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="panel-toggle-list">
            {filtered.length === 0 && (
              <div className="panel-toggle-empty md-typescale-body-small">无匹配面板</div>
            )}
            {filtered.map((cat) => (
              <div key={cat.label} className="panel-toggle-group">
                <div className="panel-toggle-group-label md-typescale-label-small">
                  {cat.label}
                </div>
                {cat.types.map((t) => {
                  const visible = visibleTypes.has(t)
                  return (
                    <button
                      key={t}
                      type="button"
                      className="panel-toggle-row"
                      onClick={() => onToggle(t)}
                      aria-pressed={visible}
                    >
                      <md-icon aria-hidden="true">{PANEL_META[t].icon}</md-icon>
                      <span className="panel-toggle-row-label">{PANEL_META[t].label}</span>
                      <md-icon aria-hidden="true" className="panel-toggle-eye">
                        {visible ? 'visibility' : 'visibility_off'}
                      </md-icon>
                    </button>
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

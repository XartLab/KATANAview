'use client'

import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { ThemeSelector, type ThemeId } from '@/components/theme-selector'
import { fmtPrice, type Quote } from '@/lib/market-data'
import { PanelToggleMenu } from './panel-toggle-menu'
import { SourceStatusBar } from './source-status-bar'
import { parseGoCommand, type CommandPlan } from './dashboard'
import { COMMAND_PANELS, PANEL_META, type PanelType } from './panel-registry'

export const LAUNCHPAD_GROUPS: readonly { label: string; icon: string; types: readonly PanelType[] }[] = [
  // CERE-399 R2-B：盘中异动与情绪周期是市场级视图，归「市场」组。
  { label: '市场', icon: 'candlestick_chart', types: ['marketoverview', 'indexstrip', 'watchlist', 'chart', 'heatmap', 'marketscan', 'limitup', 'abnormal', 'regime', 'tvmarketoverview', 'tvstockheatmap', 'tvcryptoheatmap', 'tvtickertag', 'tvminichart'] },
  { label: '资产', icon: 'account_balance_wallet', types: ['portanalytics', 'financials', 'fundmetrics', 'shareholding', 'dividends', 'options', 'optanalytics', 'fx', 'tvsymbolinfo', 'tvcompany', 'tvfundamental'] },
  { label: '研究', icon: 'science', types: ['screener', 'rotation', 'news', 'pokieticker', 'sentiment', 'events', 'intel', 'concepts', 'correlation', 'ai', 'prediction', 'web', 'tvnews', 'tvcalendar'] },
  { label: '交易', icon: 'show_chart', types: ['orderbook', 'tape', 'tickstream', 'depthprofile', 'footprint', 'tpo', 'liquidity', 'liquidation', 'orderflowchart', 'flowsummary', 'order', 'ticket', 'tvterminal', 'alerts', 'journal', 'hotkeys', 'orderflowdebug'] },
  { label: '量化', icon: 'query_stats', types: ['backtest', 'viz', 'vbtstats', 'vbtsweep', 'vbtmonthly', 'vbtmaemfe', 'stresstest', 'evidence'] },
]
type Suggestion =
  | { kind: 'plan'; key: string; plan: CommandPlan }
  | { kind: 'symbol'; key: string; quote: Quote }
  | { kind: 'command'; key: string; code: string; type: PanelType }
  | { kind: 'help'; key: string }

const MAX_SUGGESTIONS = 8

function buildSuggestions(raw: string, quotes: Quote[]): Suggestion[] {
  const query = raw.trim()
  if (!query) return []
  const q = query.toUpperCase()

  // 动词命令语法解析成功时，CommandPlan 卡片作为第一行（仅补全展示，Enter 才真正执行）
  const plan = parseGoCommand(query)
  const planMatch: Suggestion[] = plan ? [{ kind: 'plan', key: 'plan', plan }] : []

  const symbolMatches: Suggestion[] = plan
    ? []
    : quotes
        .filter((quote) => quote.symbol.toUpperCase().includes(q) || quote.name.includes(query))
        .slice(0, 6)
        .map((quote) => ({ kind: 'symbol', key: `s-${quote.symbol}`, quote }))

  const commandMatches: Suggestion[] = plan
    ? []
    : Object.entries(COMMAND_PANELS)
        .filter(([code]) => code.startsWith(q))
        .slice(0, 6)
        .map(([code, type]) => ({ kind: 'command', key: `c-${code}`, code, type }))

  const helpMatch: Suggestion[] =
    !plan && ('HELP'.startsWith(q) || query === '?') ? [{ kind: 'help', key: 'help' }] : []

  return [...planMatch, ...symbolMatches, ...commandMatches, ...helpMatch].slice(0, MAX_SUGGESTIONS)
}

export function CommandBar({
  onCommand,
  quotes,
  onTogglePanel,
  onAddPanel,
  visibleTypes,
  onReset,
  surface,
  onSetSurface,
  deskName,
  caseId,
  symbol,
  currentTheme,
  onThemeChange,
}: {
  onCommand: (cmd: string) => void
  quotes: Quote[]
  visibleTypes: Set<PanelType>
  onTogglePanel: (type: PanelType) => void
  onAddPanel?: (type: PanelType) => void
  onReset: () => void
  surface: 'desk' | 'lab'
  onSetSurface: (s: 'desk' | 'lab') => void
  deskName: string
  caseId: string
  /** 当前主组品种，供 SourceStatusBar 与 L2 heatmap 复用同一 Binance store */
  symbol?: string
  currentTheme: ThemeId
  onThemeChange: (theme: ThemeId) => void
}) {
  const [value, setValue] = useState('')
  const [clock, setClock] = useState('--:--:--')
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)

  useEffect(() => {
    const update = () => {
      const now = new Date()
      setClock(
        [now.getHours(), now.getMinutes(), now.getSeconds()]
          .map((n) => String(n).padStart(2, '0'))
          .join(':'),
      )
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [])

  const suggestions = useMemo(
    () => (dismissed ? [] : buildSuggestions(value, quotes)),
    [value, quotes, dismissed],
  )
  const showDropdown = focused && suggestions.length > 0


  function selectSuggestion(s: Suggestion) {
    if (s.kind === 'plan') onCommand(value)
    else if (s.kind === 'symbol') onCommand(s.quote.symbol)
    else if (s.kind === 'command') onCommand(s.code)
    else onCommand('HELP')
    setValue('')
    setDismissed(false)
  }

  function submit() {
    if (activeIndex >= 0 && suggestions[activeIndex]) {
      selectSuggestion(suggestions[activeIndex])
      return
    }
    if (!value.trim()) return
    onCommand(value)
    setValue('')
    setDismissed(false)
  }

  return (
    <header className="command-bar">
      <nav className="terminal-launchpad no-drag" aria-label="工作台导航">
        {LAUNCHPAD_GROUPS.map((group) => (
          <button
            key={group.label}
            type="button"
            className="terminal-launchpad-button"
            aria-label={group.label}
            title={`${group.label}：${group.types.map((type) => PANEL_META[type].label).join('、')}`}
            onClick={() => onTogglePanel(group.types[0])}
          >
            <md-icon aria-hidden="true">{group.icon}</md-icon>
            <span>{group.label}</span>
          </button>
        ))}
      </nav>
      <div className="brand" aria-label="MKT 终端">
        <span className="brand-block md-typescale-title-medium">MKT</span>
        <span className="brand-text md-typescale-label-large">终端 PRO</span>
      </div>
      <div className="kd-surface-switch no-drag" role="tablist" aria-label="Desk / Lab 切换">
        <button
          type="button"
          role="tab"
          aria-selected={surface === 'desk'}
          className={`kd-surface-btn${surface === 'desk' ? ' is-active' : ''}`}
          onClick={() => onSetSurface('desk')}
        >
          DESK · {deskName}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={surface === 'lab'}
          className={`kd-surface-btn${surface === 'lab' ? ' is-active' : ''}`}
          onClick={() => onSetSurface('lab')}
        >
          LAB
        </button>
      </div>
      <div className="command-field-wrap">
        <md-outlined-text-field
          class="command-field"
          aria-label="命令行"
          placeholder="AAPL / BTC-USDT / bt rsi btc-usdt / review run demo-001 / news nvda / help"
          value={value}
          oninput={(e: Event) => {
            setActiveIndex(-1)
            setValue((e.target as HTMLInputElement).value)
            setDismissed(false)
          }}
          onfocus={() => setFocused(true)}
          onblur={() => setFocused(false)}
          onkeydown={(e: KeyboardEvent) => {
            if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
              e.preventDefault()
              submit()
            } else if (e.key === 'ArrowDown') {
              if (suggestions.length === 0) return
              e.preventDefault()
              setActiveIndex((i: number) => Math.min(i + 1, suggestions.length - 1))
            } else if (e.key === 'ArrowUp') {
              if (suggestions.length === 0) return
              e.preventDefault()
              setActiveIndex((i: number) => Math.max(i - 1, 0))
            } else if (e.key === 'Escape') {
              setDismissed(true)
            }
          }}
        >
          <md-icon slot="leading-icon">terminal</md-icon>
        </md-outlined-text-field>
        <md-icon-button aria-label="执行命令" onClick={submit}>
          <md-icon>keyboard_return</md-icon>
        </md-icon-button>
        {showDropdown && (
          <div className="command-suggest no-drag" role="listbox" aria-label="命令建议">
            {suggestions.map((s: Suggestion, i: number) => (
              <button
                key={s.key}
                type="button"
                role="option"
                aria-selected={i === activeIndex}
                className={`command-suggest-row${i === activeIndex ? ' is-active' : ''}${s.kind === 'plan' ? ' kd-plan-card' : ''}`}
                onMouseDown={(e: ReactMouseEvent) => e.preventDefault()}
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => selectSuggestion(s)}
              >
                {s.kind === 'plan' && (
                  <>
                    <md-icon aria-hidden="true">route</md-icon>
                    <span className="command-suggest-main kd-plan-main">
                      <span className="kd-plan-summary">{s.plan.summary}</span>
                      <span className="kd-plan-steps">
                        {s.plan.steps.map((step: string, si: number) => (
                          <span key={si} className="kd-plan-step">{step}</span>
                        ))}
                      </span>
                    </span>
                    <span className="kd-plan-enter-hint md-typescale-label-small">Enter 执行</span>
                  </>
                )}
                {s.kind === 'symbol' && (
                  <>
                    <md-icon aria-hidden="true">trending_up</md-icon>
                    <span className="command-suggest-main">
                      <span className="command-suggest-code">{s.quote.symbol}</span>
                      <span className="command-suggest-hint">{s.quote.name}</span>
                    </span>
                    <span className="command-suggest-price num">{fmtPrice(s.quote.price)}</span>
                  </>
                )}
                {s.kind === 'command' && (
                  <>
                    <md-icon aria-hidden="true">{PANEL_META[s.type].icon}</md-icon>
                    <span className="command-suggest-main">
                      <span className="command-suggest-code">{s.code}</span>
                      <span className="command-suggest-hint">{PANEL_META[s.type].label}</span>
                    </span>
                  </>
                )}
                {s.kind === 'help' && (
                  <>
                    <md-icon aria-hidden="true">help</md-icon>
                    <span className="command-suggest-main">
                      <span className="command-suggest-code">HELP</span>
                      <span className="command-suggest-hint">查看全部命令</span>
                    </span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="command-bar-right">
        <PanelToggleMenu visibleTypes={visibleTypes} onToggle={onTogglePanel} onAddPanel={onAddPanel} />
        <a className="lab-link" href="/lab" aria-label="打开回测实验室" title="回测实验室">
          <md-icon>science</md-icon>
          <span className="lab-link-text md-typescale-label-large">回测实验室</span>
        </a>
        <a className="settings-link" href="/settings" aria-label="打开设置" title="设置">
          <md-icon aria-hidden="true">settings</md-icon>
          <span className="settings-link-text md-typescale-label-large">设置</span>
        </a>
        <md-icon-button
          aria-label="重置布局"
          title="重置布局"
          onClick={onReset}
        >
          <md-icon>restart_alt</md-icon>
        </md-icon-button>
        <SourceStatusBar caseId={caseId} symbol={symbol} />
        <time className="clock md-typescale-label-large" aria-label="当前时间">
          {clock}
        </time>
        <ThemeSelector value={currentTheme} onChange={onThemeChange} />
      </div>
    </header>
  )
}

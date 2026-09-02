'use client'

// TPO profile 面板（Phase 4.2，clean-room）—— Time Price Opportunity 字母格。
//
// 数据流（证据链诚实，铁律 #4）：
//   - fixture 品种：订阅 kd-feed 'footprint' lane。每根 1 分钟 bar = 一个时间 bracket；
//     该 bar 内 bid+ask 量 > 0 的档位，在该分钟对应的字母格打一个字母。fixture 只到
//     分钟聚合（一档在该分钟出现过一次即算该分钟一个字母），损失 tick 级多时段分辨率——
//     这是 fixture footprint lane 的天生局限，文档化于此，真数据走实盘逐笔路径。
//   - 实盘 crypto / A 股（useOrderflowTrades 有 provider）：消费真实逐笔成交（Binance
//     @trade WS / tdxcli-rs /trade 代理），每笔 = {time: eventTime/1000, price}，得到
//     真正的 tick 级 TPO。受支持的实盘品种绝不订阅 kd-feed fixture lane。
//
// 颜色铁律（#5）：本文件不硬编码任何 hex/rgb 色值。canvas 只消费主题 CSS 变量
// （--term-up/--term-down/--term-chart-text/--term-series-accent/--md-sys-color-surface），
// 涨跌语义沿用既有 value-up/value-down class。样式放 app/tpo-profile.css（#6）。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Quote } from '@/lib/market-data'
import { fmtPrice } from '@/lib/market-data'
import { genFootprintBars, inferTick, type FootprintBar, type TradePrint } from '@/lib/orderflow-data'
import { useOrderflowTrades } from '@/lib/orderflow-live'
import { subscribeLane, type FootprintFrame } from '@/lib/kd-feed'
import { buildTpo, type TpoEvent, type TpoProfile } from '@/lib/tpo-profile'
import type { PanelSpec, FieldSpec } from '@/lib/panel-spec'
import { PanelShell } from '../panel-shell'
import { SettingsPopover, FieldSpecForm } from '../settings-drawer'
import '@/app/tpo-profile.css'

const BAR_WINDOW = 48 // 参与的最近 1 分钟 bar 数（与 footprint 面板同一量级）
const PRICE_AXIS_W = 54 // 右侧价格标签宽度
const HIST_W = 40 // 直方侧栏宽度
const TOP_LABEL_H = 14 // 顶部 bracket 字母表头高度

// ─── 设置 schema（bracket 数可配，铁律 #3：不加依赖） ───────────────────────────

const TPO_SETTINGS: FieldSpec[] = [
  {
    key: 'bracketsPerBar',
    label: '每档时长（分钟）',
    kind: 'number',
    default: 1,
  },
]

function readBracketsPerBar(config: Record<string, unknown> | undefined): number {
  const v = config?.bracketsPerBar
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 1
  return Math.min(240, Math.max(1, n))
}

// ─── 数据归一化（FootprintBar / 逐笔 → buildTpo 扁平事件） ──────────────────────

/** fixture 路径：每根 bar 的每个有量档位 → 该分钟一个事件。分钟聚合 = 每 bar 一个字母。 */
function barsToEvents(bars: readonly FootprintBar[]): TpoEvent[] {
  const out: TpoEvent[] = []
  for (const bar of bars) {
    for (const lv of bar.levels) {
      if (lv.bidVolume + lv.askVolume > 0) out.push({ time: bar.time, price: lv.price })
    }
  }
  return out
}

/** 实盘路径：逐笔成交 → 每笔一个事件（tick 级）。无 eventTime 的成交跳过，避免时间基准混用。 */
function tradesToEvents(trades: readonly TradePrint[]): TpoEvent[] {
  const out: TpoEvent[] = []
  for (const t of trades) {
    if (t.eventTime === undefined || !Number.isFinite(t.eventTime)) continue
    out.push({ time: t.eventTime / 1000, price: t.price })
  }
  return out
}

// ─── 主题读取（只读 CSS 变量，零硬编码色值） ────────────────────────────────────

type TpoTheme = {
  up: string
  down: string
  text: string
  accent: string
  bg: string
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function readTheme(): TpoTheme {
  const text = cssVar('--term-chart-text') || cssVar('--md-sys-color-on-surface-variant') || 'transparent'
  return {
    up: cssVar('--term-up') || cssVar('--md-sys-color-primary') || 'transparent',
    down: cssVar('--term-down') || cssVar('--md-sys-color-error') || 'transparent',
    text,
    accent: cssVar('--term-series-accent') || cssVar('--md-sys-color-primary') || text,
    bg: cssVar('--md-sys-color-surface') || 'transparent',
  }
}

/** 给 #rrggbb / rgb() 主题色加 alpha；非可解析色值原样返回（不虚构色相） */
function withAlpha(color: string, a: number): string {
  if (!color) return 'rgba(0, 0, 0, 0)'
  const hex = /^#?([0-9a-f]{6})$/i.exec(color)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(color)
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${a})`
  return color
}

function monoFont(): string {
  return cssVar('--font-roboto-mono') || 'monospace'
}

// ─── 面板组件 ───────────────────────────────────────────────────────────────────

export function TpoProfilePanel({
  quote,
  onClose,
  config,
  onConfigChange,
}: {
  quote: Quote
  onClose?: () => void
  config?: Record<string, unknown>
  onConfigChange?: (next: Record<string, unknown>) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sizeRef = useRef({ w: 0, h: 0 })
  const profileRef = useRef<TpoProfile | null>(null)

  const [profile, setProfile] = useState<TpoProfile | null>(null)
  const [seqRange, setSeqRange] = useState<{ from: number; to: number } | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [themeVersion, setThemeVersion] = useState(0)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsBtnRef = useRef<HTMLButtonElement>(null)

  const bracketsPerBar = readBracketsPerBar(config)
  const tick = useMemo(() => inferTick(quote.price), [quote.price])

  // 实盘逐笔（Binance @trade / A 股 /trade）；source 非空即真实数据源
  const liveTrades = useOrderflowTrades(quote.symbol)
  const realOrderflow = liveTrades.source !== null
  const realEvents = useMemo(() => tradesToEvents(liveTrades.trades), [liveTrades.trades])

  // fixture 路径：首帧用 genFootprintBars 确定性种子，随后 kd-feed 'footprint' lane 接管。
  const [bars, setBars] = useState<FootprintBar[]>([])
  const seededFor = useRef<string | null>(null)
  useEffect(() => {
    if (realOrderflow) {
      seededFor.current = null
      queueMicrotask(() => setBars([]))
      return
    }
    if (seededFor.current === quote.symbol) return
    seededFor.current = quote.symbol
    const seeded = genFootprintBars(quote.symbol, quote.price, inferTick(quote.price), BAR_WINDOW)
    queueMicrotask(() => setBars(seeded))
  }, [realOrderflow, quote.symbol, quote.price])

  useEffect(() => {
    if (realOrderflow) return
    const unsub = subscribeLane(quote.symbol, 'footprint', (frame, seq) => {
      const f = frame as FootprintFrame
      setBars(f.bars.slice(-BAR_WINDOW))
      setSeqRange((prev) => ({ from: prev?.from ?? 0, to: seq }))
    })
    return unsub
  }, [realOrderflow, quote.symbol])

  const fixtureEvents = useMemo(() => barsToEvents(bars), [bars])
  const events = useMemo(
    () => (realOrderflow ? realEvents : fixtureEvents),
    [realOrderflow, realEvents, fixtureEvents],
  )
  const computedProfile = useMemo(
    () => buildTpo(events, tick, bracketsPerBar),
    [events, tick, bracketsPerBar],
  )

  useEffect(() => {
    profileRef.current = computedProfile
    // 延迟 DOM 重渲;canvas draw effect 读 profileRef 已即时拿到最新
    queueMicrotask(() => setProfile(computedProfile))
  }, [computedProfile])

  // 画布尺寸同步
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const sync = () => {
      const w = wrap.clientWidth
      const h = wrap.clientHeight
      if (w === 0 || h === 0) return
      sizeRef.current = { w, h }
      setSize({ w, h })
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [])

  // 主题切换 → 重绘
  useEffect(() => {
    const onTheme = () => setThemeVersion((v) => v + 1)
    window.addEventListener('terminal-theme-change', onTheme)
    return () => window.removeEventListener('terminal-theme-change', onTheme)
  }, [])

  // 绘制：字母格（行=价格，列=时段）+ POC 行高亮 + 直方侧栏 + 价格轴
  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const { w: W, h: H } = sizeRef.current
    if (W === 0 || H === 0) return

    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      canvas.style.width = `${W}px`
      canvas.style.height = `${H}px`
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.textBaseline = 'middle'

    const theme = readTheme()
    const profile = profileRef.current
    ctx.fillStyle = theme.bg
    ctx.fillRect(0, 0, W, H)

    if (!profile || profile.rows.length === 0 || profile.bracketCount === 0) {
      ctx.fillStyle = theme.text
      ctx.font = `11px ${monoFont()}`
      ctx.textAlign = 'center'
      ctx.fillText('NO TPO DATA', W / 2, H / 2)
      return
    }

    const { rows, bracketCount, letters, maxCount } = profile
    const gridW = Math.max(0, W - PRICE_AXIS_W - HIST_W)
    const gridH = Math.max(0, H - TOP_LABEL_H)
    const rowH = gridH / rows.length
    const colW = gridW / Math.max(1, bracketCount)
    const rowSets = rows.map((r) => new Set(r.brackets))

    // 顶部 bracket 字母表头（稀疏标注防重叠）
    ctx.font = `9px ${monoFont()}`
    ctx.textAlign = 'center'
    const headerStep = Math.max(1, Math.ceil(bracketCount / 24))
    for (let c = 0; c < bracketCount; c += headerStep) {
      ctx.fillStyle = theme.text
      ctx.fillText(letters[c], c * colW + colW / 2, TOP_LABEL_H - 4)
    }

    // 字母格 + POC 行高亮 + 直方
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const y = TOP_LABEL_H + i * rowH
      if (row.isPoc) {
        ctx.fillStyle = withAlpha(theme.accent, 0.16)
        ctx.fillRect(0, y, gridW + HIST_W, rowH)
      }
      const set = rowSets[i]
      ctx.font = `${Math.max(7, Math.min(10, Math.floor(rowH - 1)))}px ${monoFont()}`
      ctx.textAlign = 'center'
      for (let c = 0; c < bracketCount; c++) {
        if (!set.has(c)) continue
        ctx.fillStyle = row.isPoc ? theme.accent : theme.text
        ctx.fillText(letters[c], c * colW + colW / 2, y + rowH / 2)
      }
      // 直方侧栏（TPO Count）
      const barW = (row.count / Math.max(1, maxCount)) * HIST_W
      ctx.fillStyle = row.isPoc ? theme.accent : withAlpha(theme.accent, 0.55)
      ctx.fillRect(gridW, y + rowH * 0.16, Math.max(1, barW), Math.max(1, rowH * 0.68))
      if (barW > 16) {
        ctx.fillStyle = row.isPoc ? theme.accent : theme.text
        ctx.font = `${Math.max(7, Math.min(9, Math.floor(rowH - 1)))}px ${monoFont()}`
        ctx.textAlign = 'right'
        ctx.fillText(String(row.count), gridW + barW - 3, y + rowH / 2)
      }
      // 价格轴
      ctx.fillStyle = row.isPoc ? theme.accent : theme.text
      ctx.font = `${Math.max(8, Math.min(10, Math.floor(rowH - 1)))}px ${monoFont()}`
      ctx.textAlign = 'right'
      ctx.fillText(fmtPrice(row.price), W - 4, y + rowH / 2)
    }

    // 分隔线 + 现价参考线
    ctx.strokeStyle = theme.text
    ctx.globalAlpha = 0.35
    ctx.beginPath()
    ctx.moveTo(gridW, TOP_LABEL_H)
    ctx.lineTo(gridW, H)
    ctx.moveTo(gridW + HIST_W, TOP_LABEL_H)
    ctx.lineTo(gridW + HIST_W, H)
    ctx.stroke()
    ctx.globalAlpha = 1

    const lastRow = rows.find((r) => r.price <= quote.price)
    if (lastRow) {
      const y = TOP_LABEL_H + rows.indexOf(lastRow) * rowH + rowH / 2
      ctx.strokeStyle = theme.up
      ctx.globalAlpha = 0.7
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(gridW + HIST_W, y)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.globalAlpha = 1
    }
  }, [quote.price])

  useEffect(() => {
    draw()
  }, [draw, profile, size, themeVersion])

  const poc = profile?.pocPrice ?? null
  const rowCount = profile?.rows.length ?? 0
  const bracketCount = profile?.bracketCount ?? 0

  return (
    <PanelShell
      icon="grid_on"
      title={`${quote.symbol} · TPO`}
      hint="Time Price Opportunity"
      onClose={onClose}
      bodyClassName="tpo-body"
      headerExtra={
        <>
          <span
            className={`tpo-source md-typescale-label-small${realOrderflow ? ' tpo-source-real' : ''}`}
            title={
              realOrderflow
                ? 'REAL 逐笔成交 → tick 级 TPO'
                : 'FIXTURE 分钟聚合：一档在该分钟出现过一次即算该分钟一个字母，损失 tick 级多时段分辨率'
            }
          >
            {realOrderflow
              ? `REAL ${liveTrades.source ?? ''} · TICK`
              : 'FIXTURE FOOTPRINT · 1M'}
          </span>
          {seqRange && !realOrderflow && (
            <span className="md-typescale-label-small" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
              seq {seqRange.from}–{seqRange.to}
            </span>
          )}
          <button
            ref={settingsBtnRef}
            type="button"
            className={`panel-settings-btn no-drag${settingsOpen ? ' active' : ''}`}
            aria-label="TPO 设置"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen((v) => !v)}
          >
            <md-icon aria-hidden="true">tune</md-icon>
          </button>
          {settingsOpen && (
            <SettingsPopover anchorRef={settingsBtnRef} onRequestClose={() => setSettingsOpen(false)}>
              <div className="settings-drawer-title md-typescale-label-large">TPO 设置</div>
              <FieldSpecForm
                schema={TPO_SETTINGS}
                values={{ bracketsPerBar }}
                onChange={(next) => onConfigChange?.(next)}
              />
            </SettingsPopover>
          )}
        </>
      }
    >
      <div className="tpo-strip md-typescale-label-small">
        <span className="tpo-stat">
          <span className="tpo-k">POC</span>
          <span className="tpo-num">{poc === null ? '--' : fmtPrice(poc)}</span>
        </span>
        <span className="tpo-stat">
          <span className="tpo-k">时段</span>
          <span className="tpo-num">{bracketCount || '--'}</span>
        </span>
        <span className="tpo-stat">
          <span className="tpo-k">价位行</span>
          <span className="tpo-num">{rowCount || '--'}</span>
        </span>
        <span className="tpo-stat">
          <span className="tpo-k">每档</span>
          <span className="tpo-num">{bracketsPerBar}m</span>
        </span>
      </div>
      <div className="tpo-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="tpo-canvas"
          role="img"
          aria-label={`${quote.name} TPO 字母格（行=价格，列=时段，POC 行高亮）`}
        />
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance。
// 铁律 #7：本文件只导出 spec，主 loop（panel-registry.tsx 的 PANEL_SPECS 统一接线）负责注册。
export const TPO_PROFILE_SPEC: PanelSpec<'tpo'> = {
  type: 'tpo',
  component: TpoProfilePanel,
  meta: {
    label: 'TPO Profile',
    icon: 'grid_on',
    w: 5,
    h: 16,
    minW: 4,
    minH: 10,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['TPO'],
  quoteBound: true,
  multiInstance: true,
  settings: TPO_SETTINGS,
}

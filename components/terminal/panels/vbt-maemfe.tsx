'use client'

// PanelType: 'vbtmaemfe'
// PANEL_META 建议: vbtmaemfe: { label: 'MAE/MFE 分析', icon: 'scatter_plot', w: 5, h: 10, minW: 4, minH: 7 }
// COMMAND_PANELS 建议: MAE: 'vbtmaemfe'
// 分类: 分析
// quote-bound —— vectorbt.pro 风格 MAE/MFE（最大不利/有利偏移）散点分析。
// 契约类型 VbtMaeMfePoint 定义在 lib/vbt-data.ts，字段命名严格镜像 vbt.pro trade 分析扩展。
// 数据来源：优先请求 lib/vbt-client.ts 的 fetchVbtBacktest()（服务契约 backtest 响应含 mae_mfe 字段），
// 失败则回退 lib/vbt-data.ts 的 generateVbtMaeMfe() 演示数据，UI 不变。
// （集成者据此在 dashboard.tsx 注册表接线）

import { useEffect, useMemo, useState } from 'react'
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { type Quote } from '@/lib/market-data'
import { checkVbtHealth, dataSourceLabel, fetchVbtBacktest, type VbtDataFeed, type VbtDataSource } from '@/lib/vbt-client'
import { generateVbtMaeMfe, type VbtMaeMfePoint } from '@/lib/vbt-data'
import { PanelShell } from '../panel-shell'
import styles from './vbt-maemfe.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const THEME_FALLBACK = { up: '#26a69a', down: '#ef5350', text: '#9598a1', grid: '#2a2e39' }

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function useChartTheme() {
  const [theme, setTheme] = useState(THEME_FALLBACK)
  useEffect(() => {
    const update = () =>
      setTheme({
        up: cssVar('--term-up') || THEME_FALLBACK.up,
        down: cssVar('--term-down') || THEME_FALLBACK.down,
        text: cssVar('--term-chart-text') || THEME_FALLBACK.text,
        grid: cssVar('--term-chart-grid') || THEME_FALLBACK.grid,
      })
    update()
    window.addEventListener('terminal-theme-change', update)
    return () => window.removeEventListener('terminal-theme-change', update)
  }, [])
  return theme
}

const TOOLTIP_STYLE = {
  background: 'var(--md-sys-color-surface-container-high)',
  border: '1px solid var(--md-sys-color-outline-variant)',
  color: 'var(--md-sys-color-on-surface)',
  borderRadius: 4,
  fontSize: 12,
} as const

function fmtSignedPct(v: number): string {
  return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'
}

function fmtNum(v: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// 语义恒定：盈利=--term-up / 亏损=--term-down，红绿由主题决定（CN 主题 up=红）
function dotColor(pnl: number, theme: typeof THEME_FALLBACK): string {
  return pnl >= 0 ? theme.up : theme.down
}

type TooltipPayloadItem = { payload: VbtMaeMfePoint }

function MaeMfeTooltip({ active, payload }: { active?: boolean; payload?: TooltipPayloadItem[] }) {
  if (!active || !payload || !payload.length) return null
  const p = payload[0].payload
  const win = p.pnl >= 0
  return (
    <div style={TOOLTIP_STYLE} className={styles.tooltip}>
      <div className="md-typescale-label-small">
        #{p.id} · {p.direction === 'Long' ? '多' : '空'}
      </div>
      <div className="md-typescale-body-small">MFE {p.mfe_pct.toFixed(2)}%</div>
      <div className="md-typescale-body-small">MAE {p.mae_pct.toFixed(2)}%</div>
      <div className={`md-typescale-body-small ${win ? 'value-up' : 'value-down'}`}>盈亏 {fmtNum(p.pnl)}</div>
      <div className={`md-typescale-body-small ${win ? 'value-up' : 'value-down'}`}>
        收益率 {fmtSignedPct(p.return_pct)}
      </div>
    </div>
  )
}

export function VbtMaeMfePanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const theme = useChartTheme()
  const fixturePoints = useMemo(() => generateVbtMaeMfe(quote.symbol), [quote.symbol])

  const [points, setPoints] = useState<VbtMaeMfePoint[]>(fixturePoints)
  const [source, setSource] = useState<VbtDataSource>('fixture')
  const [dataSource, setDataSource] = useState<VbtDataFeed | undefined>(undefined)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    const localFixture = generateVbtMaeMfe(quote.symbol)
    setPoints(localFixture)
    setSource('fixture')
    setDataSource(undefined)
    setLoading(true)

    ;(async () => {
      try {
        const healthy = await checkVbtHealth()
        if (!healthy) throw new Error('vbt.pro 服务不可用')
        const res = await fetchVbtBacktest(quote.symbol)
        if (cancelled) return
        if (!res.mae_mfe || !res.mae_mfe.length) throw new Error('mae_mfe 字段为空')
        setPoints(res.mae_mfe)
        setSource('vbt')
        setDataSource(res.data_source)
      } catch {
        if (cancelled) return
        setPoints(localFixture)
        setSource('fixture')
        setDataSource(undefined)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [quote.symbol])

  const maxAxis = useMemo(() => {
    let m = 1
    for (const p of points) m = Math.max(m, p.mae_pct, p.mfe_pct)
    return Math.ceil(m * 1.1)
  }, [points])

  const winners = useMemo(() => points.filter((p) => p.pnl >= 0), [points])
  const losers = useMemo(() => points.filter((p) => p.pnl < 0), [points])

  return (
    <PanelShell
      icon="scatter_plot"
      title={`MAE/MFE 分析 · ${quote.symbol}`}
      hint="vbt.pro 最大有利/不利偏移"
      onClose={onClose}
      bodyClassName={styles.body}
      headerExtra={
        <>
          <span
            className={`${styles.sourceBadge} ${source === 'vbt' ? styles.sourceLive : styles.sourceFixture} md-typescale-label-small no-drag`}
          >
            {source === 'vbt' ? `引擎 vbt.pro${dataSourceLabel(dataSource) ? ` · ${dataSourceLabel(dataSource)}` : ''}` : '演示数据'}
          </span>
          {loading && (
            <span className={`${styles.loadingHint} md-typescale-label-small no-drag`}>加载中…</span>
          )}
        </>
      }
    >
      <div className={`${styles.explainer} md-typescale-body-small`}>
        每笔交易的最大有利/不利偏移 —— 右上=顺风仓，靠近x轴=坐过山车
      </div>

      <div className={styles.chartBox}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
            <CartesianGrid stroke={theme.grid} strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="mae_pct"
              name="MAE"
              unit="%"
              stroke={theme.text}
              tick={{ fontSize: 10, fill: theme.text }}
              domain={[0, maxAxis]}
              label={{ value: 'MAE %', position: 'insideBottom', offset: -2, fill: theme.text, fontSize: 10 }}
            />
            <YAxis
              type="number"
              dataKey="mfe_pct"
              name="MFE"
              unit="%"
              stroke={theme.text}
              tick={{ fontSize: 10, fill: theme.text }}
              width={38}
              domain={[0, maxAxis]}
              label={{ value: 'MFE %', angle: -90, position: 'insideLeft', fill: theme.text, fontSize: 10 }}
            />
            <ReferenceLine
              segment={[
                { x: 0, y: 0 },
                { x: maxAxis, y: maxAxis },
              ]}
              stroke={theme.grid}
              strokeDasharray="4 4"
            />
            <Tooltip content={<MaeMfeTooltip />} cursor={{ strokeDasharray: '3 3', stroke: theme.text }} />
            <Scatter
              name="盈利"
              data={winners}
              fill={dotColor(1, theme)}
              isAnimationActive={false}
              shape="circle"
            />
            <Scatter
              name="亏损"
              data={losers}
              fill={dotColor(-1, theme)}
              isAnimationActive={false}
              shape="circle"
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>

      <div className={styles.legendRow}>
        <span className={styles.legendSwatch} style={{ background: dotColor(1, theme) }} />
        <span className="md-typescale-body-small">盈利 ({winners.length})</span>
        <span className={styles.legendSwatch} style={{ background: dotColor(-1, theme) }} />
        <span className="md-typescale-body-small">亏损 ({losers.length})</span>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const VBT_MAE_MFE_SPEC: PanelSpec<'vbtmaemfe'> = {
  type: 'vbtmaemfe',
  component: VbtMaeMfePanel,
  meta: {
    label: 'MAE/MFE',
    icon: 'scatter_plot',
    w: 5,
    h: 10,
    minW: 4,
    minH: 7,
    lane: { tier: 'HYBRID', transport: 'worker-job', mode: 'LIVE' },
  },
  commands: ['MAE'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}

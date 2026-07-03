'use client'

// PanelType: 'vbtsweep'
// PANEL_META 建议: vbtsweep: { label: '参数扫描', icon: 'grid_on', w: 6, h: 12, minW: 4, minH: 8 }
// COMMAND_PANELS 建议: SWEEP: 'vbtsweep'
// 分类: 分析
// quote-bound —— vectorbt.pro 参数扫描签名热力图（fast_window × slow_window 网格）。
// 数据契约 VbtSweepCell 定义在 lib/vbt-data.ts，字段命名镜像 vbt.pro，未来可由真实 FastAPI
// 扫描服务（vbt.pro Portfolio.from_signals 批量跑参数网格）直接替换 generateVbtSweep()。
// （集成者据此在 dashboard.tsx 注册表接线）

import { useEffect, useMemo, useState } from 'react'
import { type Quote } from '@/lib/market-data'
import { checkVbtHealth, dataSourceLabel, fetchVbtSweep, type VbtDataFeed, type VbtDataSource } from '@/lib/vbt-client'
import { generateVbtSweep, type VbtSweepCell } from '@/lib/vbt-data'
import { PanelShell } from '../panel-shell'
import styles from './vbt-sweep.module.css'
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

type MetricKey = 'total_return' | 'sharpe_ratio' | 'max_dd' | 'win_rate'

const METRICS: { key: MetricKey; label: string; kind: 'diverging' | 'sequential'; suffix: string }[] = [
  { key: 'total_return', label: '总收益', kind: 'diverging', suffix: '%' },
  { key: 'sharpe_ratio', label: '夏普', kind: 'diverging', suffix: '' },
  { key: 'max_dd', label: '最大回撤', kind: 'sequential', suffix: '%' },
  { key: 'win_rate', label: '胜率', kind: 'sequential', suffix: '%' },
]

function cellColor(value: number, min: number, max: number, kind: 'diverging' | 'sequential', theme: typeof THEME_FALLBACK): string {
  if (kind === 'diverging') {
    // 以 0 为中心：正值染 up 色，负值染 down 色，强度按幅度归一化
    const extent = Math.max(Math.abs(min), Math.abs(max), 1e-6)
    const alpha = Math.min(1, Math.abs(value) / extent)
    const color = value >= 0 ? theme.up : theme.down
    return `color-mix(in srgb, ${color} ${Math.round(alpha * 85)}%, var(--md-sys-color-surface-container-low))`
  }
  // sequential：值越"差"（回撤越深/胜率越低）颜色越偏 down，越"好"越偏 up 的低饱和版本
  const range = max - min || 1e-6
  const t = (value - min) / range // 0..1，0=最差
  const alpha = 0.15 + t * 0.7
  return `color-mix(in srgb, ${theme.up} ${Math.round(alpha * 100)}%, var(--md-sys-color-surface-container-low))`
}

export function VbtSweepPanel({ quote, onClose }: { quote: Quote; onClose?: () => void }) {
  const theme = useChartTheme()
  const [metric, setMetric] = useState<MetricKey>('total_return')
  const [hovered, setHovered] = useState<VbtSweepCell | null>(null)

  const fixtureSweep = useMemo(
    () => generateVbtSweep(quote.symbol, 'fast_window', 'slow_window'),
    [quote.symbol],
  )
  const [cells, setCells] = useState<VbtSweepCell[]>(fixtureSweep.cells)
  const [source, setSource] = useState<VbtDataSource>('fixture')
  const [dataSource, setDataSource] = useState<VbtDataFeed | undefined>(undefined)
  const [loading, setLoading] = useState(false)

  const { xValues, yValues } = fixtureSweep

  useEffect(() => {
    let cancelled = false
    const localFixture = generateVbtSweep(quote.symbol, 'fast_window', 'slow_window')
    // 立即展示本地演示网格，避免布局跳动；再尝试服务，成功则静默升级
    setCells(localFixture.cells)
    setSource('fixture')
    setDataSource(undefined)
    setLoading(true)

    ;(async () => {
      try {
        const healthy = await checkVbtHealth()
        if (!healthy) throw new Error('vbt.pro 服务不可用')
        const res = await fetchVbtSweep({
          symbol: quote.symbol,
          strategy: 'ma_cross',
          x_name: 'fast_window',
          y_name: 'slow_window',
          x_values: localFixture.xValues,
          y_values: localFixture.yValues,
        })
        if (cancelled) return
        setCells(res.cells)
        setSource('vbt')
        setDataSource(res.data_source)
      } catch {
        if (cancelled) return
        setCells(localFixture.cells)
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

  const cellMap = useMemo(() => {
    const m = new Map<string, VbtSweepCell>()
    for (const c of cells) m.set(`${c.param_x}-${c.param_y}`, c)
    return m
  }, [cells])

  const best = useMemo(() => {
    let b: VbtSweepCell | null = null
    for (const c of cells) if (!b || c.sharpe_ratio > b.sharpe_ratio) b = c
    return b ?? fixtureSweep.best
  }, [cells, fixtureSweep.best])

  const metricDef = METRICS.find((m) => m.key === metric)!
  const values = cells.map((c) => c[metric])
  const min = Math.min(...values)
  const max = Math.max(...values)

  const activeCell = hovered ?? best

  return (
    <PanelShell
      icon="grid_on"
      title={`参数扫描 · ${quote.symbol}`}
      hint="vbt.pro 签名热力图"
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
      <div className={`${styles.metricRow} no-drag`}>
        {METRICS.map((m) => (
          <button
            key={m.key}
            type="button"
            className={`chip-btn md-typescale-label-small ${metric === m.key ? 'chip-active' : ''}`}
            onClick={() => setMetric(m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className={styles.gridWrap}>
        <div className={styles.axisLabelY}>slow_window</div>
        <div className={styles.gridArea}>
          <div className={styles.colHeadRow}>
            <div className={styles.cornerCell} />
            {xValues.map((x) => (
              <div key={x} className={`${styles.axisTick} md-typescale-body-small`}>
                {x}
              </div>
            ))}
          </div>
          {yValues
            .slice()
            .reverse()
            .map((y) => (
              <div className={styles.gridRow} key={y}>
                <div className={`${styles.rowHead} md-typescale-body-small`}>{y}</div>
                {xValues.map((x) => {
                  const cell = cellMap.get(`${x}-${y}`)
                  if (!cell) return <div key={x} className={styles.cell} />
                  const isBest = cell.param_x === best.param_x && cell.param_y === best.param_y
                  return (
                    <button
                      key={x}
                      type="button"
                      className={`${styles.cell} ${isBest ? styles.cellBest : ''}`}
                      style={{ background: cellColor(cell[metric], min, max, metricDef.kind, theme) }}
                      onMouseEnter={() => setHovered(cell)}
                      onMouseLeave={() => setHovered(null)}
                      onFocus={() => setHovered(cell)}
                      onBlur={() => setHovered(null)}
                      aria-label={`fast_window=${x} slow_window=${y} ${metricDef.label}=${cell[metric]}${metricDef.suffix}`}
                    />
                  )
                })}
              </div>
            ))}
          <div className={styles.xAxisLabel}>fast_window</div>
        </div>
      </div>

      <div className={styles.legendRow}>
        <span className={`${styles.legendSwatch} ${styles.legendBest}`} />
        <span className="md-typescale-body-small">最优组合</span>
        <span className={styles.legendGradient} style={{
          background: metricDef.kind === 'diverging'
            ? `linear-gradient(90deg, ${theme.down}, var(--md-sys-color-surface-container-low), ${theme.up})`
            : `linear-gradient(90deg, var(--md-sys-color-surface-container-low), ${theme.up})`,
        }} />
        <span className="md-typescale-body-small">{metricDef.kind === 'diverging' ? '低 → 高' : '差 → 优'}</span>
      </div>

      <div className={styles.detailPanel}>
        <span className={`${styles.detailTitle} md-typescale-label-small`}>
          {hovered ? '悬停单元格' : '最优组合'}
        </span>
        {activeCell && (
          <div className={styles.detailGrid}>
            <div className={styles.detailCell}>
              <span className="md-typescale-body-small">fast_window</span>
              <span className="md-typescale-label-medium">{activeCell.param_x}</span>
            </div>
            <div className={styles.detailCell}>
              <span className="md-typescale-body-small">slow_window</span>
              <span className="md-typescale-label-medium">{activeCell.param_y}</span>
            </div>
            <div className={styles.detailCell}>
              <span className="md-typescale-body-small">总收益</span>
              <span className={`md-typescale-label-medium ${activeCell.total_return >= 0 ? 'value-up' : 'value-down'}`}>
                {activeCell.total_return >= 0 ? '+' : ''}
                {activeCell.total_return.toFixed(2)}%
              </span>
            </div>
            <div className={styles.detailCell}>
              <span className="md-typescale-body-small">夏普</span>
              <span className="md-typescale-label-medium">{activeCell.sharpe_ratio.toFixed(2)}</span>
            </div>
            <div className={styles.detailCell}>
              <span className="md-typescale-body-small">最大回撤</span>
              <span className="md-typescale-label-medium value-down">{activeCell.max_dd.toFixed(2)}%</span>
            </div>
            <div className={styles.detailCell}>
              <span className="md-typescale-body-small">胜率</span>
              <span className="md-typescale-label-medium">{activeCell.win_rate.toFixed(1)}%</span>
            </div>
            <div className={styles.detailCell}>
              <span className="md-typescale-body-small">交易数</span>
              <span className="md-typescale-label-medium">{activeCell.total_trades}</span>
            </div>
          </div>
        )}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const VBT_SWEEP_SPEC: PanelSpec<'vbtsweep'> = {
  type: 'vbtsweep',
  component: VbtSweepPanel,
  meta: {
    label: '参数扫描',
    icon: 'view_module',
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: 'HYBRID', transport: 'worker-job', mode: 'LIVE' },
  },
  commands: ['SWEEP'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}

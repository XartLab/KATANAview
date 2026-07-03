'use client'

/**
 * 股东结构面板（移植自 OpenTerminalUI: ShareholdingChart + ShareholdingPanel + PromoterHoldingsCard）
 *
 * PanelType: 'shareholding'
 * PANEL_META 建议: shareholding: { label: '股东结构', icon: 'pie_chart', w: 4, h: 10, minW: 3, minH: 6 }
 * COMMAND_PANELS 建议: HOLD: 'shareholding'
 * 分类: 分析
 * （集成者据此在 dashboard.tsx 注册表接线）
 */

import { useEffect, useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { type Quote } from '@/lib/market-data'
import { generateShareholding } from '@/lib/fundamentals-data'
import { PanelShell } from '../panel-shell'
import styles from './shareholding.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type ViewKey = 'breakdown' | 'trend' | 'holders'

const VIEWS: { key: ViewKey; label: string }[] = [
  { key: 'breakdown', label: '结构' },
  { key: 'trend', label: '趋势' },
  { key: 'holders', label: '十大股东' },
]

// 分类色板（承接源组件 ShareholdingChart 的暗色四色）
const PALETTE = ['#ff9f1a', '#00c176', '#26c6da', '#8e98a8']

const THEME_FALLBACK = {
  text: '#9598a1',
  grid: '#2a2e39',
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function useChartTheme() {
  const [theme, setTheme] = useState(THEME_FALLBACK)
  useEffect(() => {
    const update = () =>
      setTheme({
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

const TREND_SERIES: { key: 'institution' | 'majorHolder' | 'northbound' | 'retail'; label: string }[] = [
  { key: 'institution', label: '机构' },
  { key: 'majorHolder', label: '大股东' },
  { key: 'northbound', label: '北向' },
  { key: 'retail', label: '散户' },
]

export function ShareholdingPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const [view, setView] = useState<ViewKey>('breakdown')
  const theme = useChartTheme()
  const data = useMemo(() => generateShareholding(quote.symbol), [quote.symbol])

  return (
    <PanelShell
      icon="pie_chart"
      title={`股东结构 · ${quote.symbol}`}
      hint={quote.name}
      onClose={onClose}
      bodyClassName="chart-body"
    >
      <div className={`${styles.tabRow} no-drag`}>
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            className={`chip-btn md-typescale-label-medium ${view === v.key ? 'chip-active' : ''}`}
            onClick={() => setView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>

      {view === 'breakdown' && (
        <div className={styles.breakdownWrap}>
          <div className={styles.pieBox}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value) => `${Number(value ?? 0).toFixed(1)}%`} />
                <Pie
                  data={data.breakdown}
                  dataKey="pct"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius="52%"
                  outerRadius="82%"
                  stroke="none"
                  paddingAngle={2}
                >
                  {data.breakdown.map((entry, i) => (
                    <Cell key={entry.name} fill={PALETTE[i % PALETTE.length]} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className={styles.legend}>
            {data.breakdown.map((entry, i) => (
              <li key={entry.name} className="md-typescale-body-small">
                <span className={styles.legendDot} style={{ background: PALETTE[i % PALETTE.length] }} />
                <span className={styles.legendName}>{entry.name}</span>
                <span className={styles.legendPct}>{entry.pct.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view === 'trend' && (
        <div className={styles.trendBox}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.trend} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
              <XAxis dataKey="period" axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 10 }} />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: theme.text, fontSize: 10 }}
                unit="%"
                domain={[0, 100]}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                labelStyle={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                formatter={(value) => `${Number(value ?? 0).toFixed(1)}%`}
              />
              {TREND_SERIES.map((s, i) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.label}
                  stackId="1"
                  stroke={PALETTE[i]}
                  fill={PALETTE[i]}
                  fillOpacity={0.55}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {view === 'holders' && (
        <div className="positions-scroll">
          <table className="data-table">
            <thead>
              <tr className="md-typescale-label-small">
                <th scope="col">股东名称</th>
                <th scope="col" className="num">占比</th>
                <th scope="col" className="num">持股(万股)</th>
                <th scope="col" className="num">环比</th>
              </tr>
            </thead>
            <tbody>
              {data.topHolders.map((h) => (
                <tr key={h.name}>
                  <td className="md-typescale-body-small">{h.name}</td>
                  <td className="num md-typescale-body-small">{h.pct.toFixed(2)}%</td>
                  <td className="num md-typescale-body-small">{h.shares.toLocaleString('zh-CN')}</td>
                  <td className={`num md-typescale-body-small ${h.changePct >= 0 ? 'value-up' : 'value-down'}`}>
                    {h.changePct >= 0 ? '+' : ''}
                    {h.changePct.toFixed(2)}pp
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SHAREHOLDING_SPEC: PanelSpec<'shareholding'> = {
  type: 'shareholding',
  component: ShareholdingPanel,
  meta: {
    label: '股东结构',
    icon: 'pie_chart',
    w: 4,
    h: 10,
    minW: 3,
    minH: 7,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['HOLD'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}

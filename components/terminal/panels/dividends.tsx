'use client'

/**
 * 股息面板（移植自 OpenTerminalUI: portfolio/DividendTracker）
 *
 * PanelType: 'dividends'
 * PANEL_META 建议: dividends: { label: '股息', icon: 'payments', w: 4, h: 10, minW: 3, minH: 6 }
 * COMMAND_PANELS 建议: DIV: 'dividends'
 * 分类: 分析
 * （集成者据此在 dashboard.tsx 注册表接线）
 */

import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { type Quote } from '@/lib/market-data'
import { generateDividends } from '@/lib/fundamentals-data'
import { PanelShell } from '../panel-shell'
import styles from './dividends.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const THEME_FALLBACK = {
  up: '#26a69a',
  text: '#9598a1',
  grid: '#2a2e39',
  primary: '#8ab4f8',
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function useChartTheme() {
  const [theme, setTheme] = useState(THEME_FALLBACK)
  useEffect(() => {
    const update = () =>
      setTheme({
        up: cssVar('--term-up') || THEME_FALLBACK.up,
        text: cssVar('--term-chart-text') || THEME_FALLBACK.text,
        grid: cssVar('--term-chart-grid') || THEME_FALLBACK.grid,
        primary: cssVar('--md-sys-color-primary') || THEME_FALLBACK.primary,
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

export function DividendsPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const theme = useChartTheme()
  const data = useMemo(() => generateDividends(quote.symbol), [quote.symbol])
  const latest = data.history[data.history.length - 1]
  const historyDesc = useMemo(() => [...data.history].reverse(), [data.history])

  return (
    <PanelShell
      icon="payments"
      title={`股息 · ${quote.symbol}`}
      hint={quote.name}
      onClose={onClose}
      bodyClassName="chart-body"
    >
      {/* 摘要 */}
      <div className="quote-strip">
        <dl className="quote-stats md-typescale-body-small">
          <div>
            <dt>5年累计派息</dt>
            <dd>{data.totalPaidPerShare5y.toFixed(2)} 元/股</dd>
          </div>
          <div>
            <dt>5年平均股息率</dt>
            <dd className="value-up">{data.avgYield5y.toFixed(2)}%</dd>
          </div>
          <div>
            <dt>最新派息率</dt>
            <dd>{latest.payoutRatio.toFixed(1)}%</dd>
          </div>
        </dl>
      </div>

      {/* 派息 + 股息率趋势（柱 + 线复合图） */}
      <div className={styles.chartBox}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data.history} margin={{ top: 8, right: 0, bottom: 0, left: -14 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
            <XAxis dataKey="year" axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 10 }} />
            <YAxis
              yAxisId="amount"
              axisLine={false}
              tickLine={false}
              tick={{ fill: theme.text, fontSize: 10 }}
            />
            <YAxis
              yAxisId="yield"
              orientation="right"
              axisLine={false}
              tickLine={false}
              tick={{ fill: theme.text, fontSize: 10 }}
              unit="%"
              width={36}
            />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              labelStyle={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              cursor={{ fill: 'transparent' }}
            />
            <Bar
              yAxisId="amount"
              dataKey="perShare"
              name="每股派息(元)"
              fill={theme.primary}
              radius={[2, 2, 0, 0]}
              maxBarSize={26}
            />
            <Line
              yAxisId="yield"
              type="monotone"
              dataKey="yieldPct"
              name="股息率(%)"
              stroke={theme.up}
              strokeWidth={2}
              dot={{ r: 3, fill: theme.up, strokeWidth: 0 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* 历史派息表 */}
      <div className="positions-scroll">
        <table className="data-table">
          <thead>
            <tr className="md-typescale-label-small">
              <th scope="col">年度</th>
              <th scope="col" className="num">每股派息(元)</th>
              <th scope="col" className="num">股息率</th>
              <th scope="col" className="num">派息率</th>
            </tr>
          </thead>
          <tbody>
            {historyDesc.map((r) => (
              <tr key={r.year}>
                <td>
                  <span className="cell-symbol md-typescale-label-medium">FY{String(r.year).slice(-2)}</span>
                </td>
                <td className="num md-typescale-body-small">{r.perShare.toFixed(3)}</td>
                <td className="num md-typescale-body-small value-up">{r.yieldPct.toFixed(2)}%</td>
                <td className="num md-typescale-body-small">{r.payoutRatio.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const DIVIDENDS_SPEC: PanelSpec<'dividends'> = {
  type: 'dividends',
  component: DividendsPanel,
  meta: {
    label: '股息',
    icon: 'payments',
    w: 4,
    h: 10,
    minW: 3,
    minH: 7,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['DIV'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}

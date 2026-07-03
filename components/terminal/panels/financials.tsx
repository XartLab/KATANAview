'use client'

/**
 * 财务报表面板（移植自 OpenTerminalUI: FinancialsTable + FinancialTrend + QuarterlyFinancialsChart）
 *
 * PanelType: 'financials'
 * PANEL_META 建议: financials: { label: '财务报表', icon: 'account_balance', w: 6, h: 12, minW: 4, minH: 8 }
 * COMMAND_PANELS 建议: FIN: 'financials'
 * 分类: 分析
 * （集成者据此在 dashboard.tsx 注册表接线）
 */

import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { type Quote } from '@/lib/market-data'
import {
  generateFinancials,
  type FinancialsData,
} from '@/lib/fundamentals-data'
import { PanelShell } from '../panel-shell'
import styles from './financials.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type TabKey = 'income' | 'balance' | 'cashflow' | 'quarterly'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'income', label: '利润表' },
  { key: 'balance', label: '资产负债' },
  { key: 'cashflow', label: '现金流' },
  { key: 'quarterly', label: '季度' },
]

/* ---------- 主题取色（同 price-chart / backtest 模式，SSR 安全） ---------- */

const THEME_FALLBACK = {
  up: '#26a69a',
  down: '#ef5350',
  text: '#9598a1',
  grid: '#2a2e39',
  primary: '#8ab4f8',
}

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function readTheme() {
  return {
    up: cssVar('--term-up') || THEME_FALLBACK.up,
    down: cssVar('--term-down') || THEME_FALLBACK.down,
    text: cssVar('--term-chart-text') || THEME_FALLBACK.text,
    grid: cssVar('--term-chart-grid') || THEME_FALLBACK.grid,
    primary: cssVar('--md-sys-color-primary') || THEME_FALLBACK.primary,
  }
}

function useTermTheme() {
  const [theme, setTheme] = useState(THEME_FALLBACK)
  useEffect(() => {
    const update = () => setTheme(readTheme())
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

/* ---------- 工具 ---------- */

function fmtYi(v: number): string {
  return v.toLocaleString('zh-CN', { maximumFractionDigits: 1 })
}

function rowByMetric(data: FinancialsData, tab: Exclude<TabKey, 'quarterly'>, metric: string): number[] {
  const section = tab === 'income' ? data.income : tab === 'balance' ? data.balance : data.cashflow
  return section.find((r) => r.metric === metric)?.values ?? []
}

/* ---------- 面板 ---------- */

export function FinancialsPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const [tab, setTab] = useState<TabKey>('income')
  const theme = useTermTheme()
  const data = useMemo(() => generateFinancials(quote.symbol), [quote.symbol])

  // 趋势柱状图数据：随选中报表切换（FinancialTrend / QuarterlyFinancialsChart 移植）
  const chart = useMemo(() => {
    if (tab === 'quarterly') {
      return {
        rows: data.quarterly.map((q) => ({
          name: q.quarter,
          a: q.revenue,
          b: q.netIncome,
        })),
        aLabel: '营收',
        bLabel: '净利润',
      }
    }
    const pick: Record<Exclude<TabKey, 'quarterly'>, [string, string]> = {
      income: ['营业收入', '净利润'],
      balance: ['总资产', '总负债'],
      cashflow: ['经营活动现金流', '自由现金流'],
    }
    const [aMetric, bMetric] = pick[tab]
    const a = rowByMetric(data, tab, aMetric)
    const b = rowByMetric(data, tab, bMetric)
    return {
      rows: data.years.map((y, i) => ({ name: String(y), a: a[i] ?? 0, b: b[i] ?? 0 })),
      aLabel: aMetric,
      bLabel: bMetric,
    }
  }, [data, tab])

  const statementRows =
    tab === 'income' ? data.income : tab === 'balance' ? data.balance : tab === 'cashflow' ? data.cashflow : null

  return (
    <PanelShell
      icon="account_balance"
      title={`财务报表 · ${quote.symbol}`}
      hint={quote.name}
      onClose={onClose}
      bodyClassName="chart-body"
    >
      {/* 报表切换 */}
      <div className={`${styles.tabRow} no-drag`}>
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`chip-btn md-typescale-label-medium ${tab === t.key ? 'chip-active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
        <span className={`${styles.unitNote} md-typescale-label-small`}>单位：亿元</span>
      </div>

      {/* 趋势柱状图 */}
      <div className={styles.chartBox}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chart.rows} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
            <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 10 }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 10 }} />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              labelStyle={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              cursor={{ fill: 'transparent' }}
              formatter={(value) => `${fmtYi(Number(value ?? 0))} 亿`}
            />
            <Legend wrapperStyle={{ fontSize: 11, color: theme.text }} />
            <Bar dataKey="a" name={chart.aLabel} fill={theme.primary} radius={[2, 2, 0, 0]} maxBarSize={28} />
            <Bar dataKey="b" name={chart.bLabel} fill={theme.up} radius={[2, 2, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* 报表明细 */}
      <div className="positions-scroll">
        {statementRows ? (
          <table className="data-table">
            <thead>
              <tr className="md-typescale-label-small">
                <th scope="col">科目</th>
                {data.years.map((y) => (
                  <th key={y} scope="col" className="num">
                    FY{String(y).slice(-2)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {statementRows.map((row) => (
                <tr key={row.metric}>
                  <td className="md-typescale-body-small">{row.metric}</td>
                  {row.values.map((v, i) => (
                    <td
                      key={i}
                      className={`num md-typescale-body-small ${
                        tab === 'cashflow' ? (v >= 0 ? 'value-up' : 'value-down') : ''
                      }`}
                    >
                      {fmtYi(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="data-table">
            <thead>
              <tr className="md-typescale-label-small">
                <th scope="col">季度</th>
                <th scope="col" className="num">营收(亿)</th>
                <th scope="col" className="num">净利润(亿)</th>
                <th scope="col" className="num">EPS(元)</th>
                <th scope="col" className="num">营收同比</th>
              </tr>
            </thead>
            <tbody>
              {data.quarterly.map((q) => (
                <tr key={q.quarter}>
                  <td>
                    <span className="cell-symbol md-typescale-label-medium">{q.quarter}</span>
                  </td>
                  <td className="num md-typescale-body-small">{fmtYi(q.revenue)}</td>
                  <td className="num md-typescale-body-small">{fmtYi(q.netIncome)}</td>
                  <td className="num md-typescale-body-small">{q.eps.toFixed(3)}</td>
                  <td className={`num md-typescale-body-small ${q.yoy >= 0 ? 'value-up' : 'value-down'}`}>
                    {q.yoy >= 0 ? '+' : ''}
                    {q.yoy.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const FINANCIALS_SPEC: PanelSpec<'financials'> = {
  type: 'financials',
  component: FinancialsPanel,
  meta: {
    label: '财务报表',
    icon: 'account_balance',
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['FIN'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}

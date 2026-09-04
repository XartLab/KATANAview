'use client'

// PanelType: 'optanalytics'
// PANEL_META: { label: '期权分析', icon: 'finance', w: 6, h: 12, minW: 5, minH: 8 }
// command: 'OPTA'
// category: 分析
// Quote-bound — requires `quote` prop.

import { useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { fmtPrice, type Quote } from '@/lib/market-data'
import {
  generateGreeks,
  generateIvSmile,
  generateOiProfile,
  generateTermStructure,
  type GreekRow,
} from '@/lib/quant-data'
import { useTermTheme } from '@/lib/terminal-theme'
import { PanelShell } from '../panel-shell'
import styles from './options-analytics.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

type TabKey = 'greeks' | 'iv' | 'oi' | 'term'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'greeks', label: '希腊值' },
  { key: 'iv', label: 'IV微笑' },
  { key: 'oi', label: '持仓量' },
  { key: 'term', label: '期限结构' },
]

function greekTone(v: number, scale: number): string {
  const abs = Math.min(Math.abs(v) / scale, 1)
  const alpha = (0.1 + abs * 0.35).toFixed(2)
  return v >= 0
    ? `color-mix(in srgb, var(--term-up) ${Math.round(Number(alpha) * 100)}%, transparent)`
    : `color-mix(in srgb, var(--term-down) ${Math.round(Number(alpha) * 100)}%, transparent)`
}

export function OptionsAnalyticsPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const [tab, setTab] = useState<TabKey>('greeks')

  const greeks = useMemo(() => generateGreeks(quote.symbol, quote.price), [quote.symbol, quote.price])
  const ivSmile = useMemo(() => generateIvSmile(quote.symbol, quote.price), [quote.symbol, quote.price])
  const oiProfile = useMemo(() => generateOiProfile(quote.symbol, quote.price), [quote.symbol, quote.price])
  const termStructure = useMemo(() => generateTermStructure(quote.symbol, quote.price), [quote.symbol, quote.price])

  // 涨跌语义恒定：up=--term-up / down=--term-down，红绿由主题决定；
  // useTermTheme 监听 terminal-theme-change，切主题即时重取（修复此前
  // 渲染期一次性快照导致切主题后红绿反接观感的 bug）。
  const { grid, text, up, down } = useTermTheme()
  const tooltipStyle = {
    background: 'var(--md-sys-color-surface-container-high)',
    border: `1px solid ${grid}`,
    fontSize: 12,
  }

  return (
    <PanelShell
      icon="finance"
      title={`期权分析 · ${quote.symbol}`}
      hint="21DTE"
      status="SYNTHETIC FIXTURE"
      onClose={onClose}
      bodyClassName={styles.body}
    >
      <div className="screener-filters no-drag">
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
      </div>

      {tab === 'greeks' && (
        <div className="options-scroll">
          <table className="data-table options-table">
            <thead>
              <tr className="md-typescale-label-small">
                <th scope="col" className="num strike-col">行权价</th>
                <th scope="col" className="num">Delta</th>
                <th scope="col" className="num">Gamma</th>
                <th scope="col" className="num">Theta</th>
                <th scope="col" className="num">Vega</th>
                <th scope="col" className="num">Rho</th>
              </tr>
            </thead>
            <tbody>
              {greeks.map((row: GreekRow) => (
                <tr key={row.strike} className={row.strike < quote.price ? 'opt-itm' : undefined}>
                  <td className="num strike-col md-typescale-label-medium">{fmtPrice(row.strike)}</td>
                  <td className="num md-typescale-body-small" style={{ background: greekTone(row.delta, 1) }}>
                    {row.delta.toFixed(4)}
                  </td>
                  <td className="num md-typescale-body-small" style={{ background: greekTone(row.gamma, 0.05) }}>
                    {row.gamma.toFixed(4)}
                  </td>
                  <td className="num md-typescale-body-small" style={{ background: greekTone(row.theta, 0.5) }}>
                    {row.theta.toFixed(4)}
                  </td>
                  <td className="num md-typescale-body-small" style={{ background: greekTone(row.vega, 1) }}>
                    {row.vega.toFixed(4)}
                  </td>
                  <td className="num md-typescale-body-small" style={{ background: greekTone(row.rho, 0.5) }}>
                    {row.rho.toFixed(4)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'iv' && (
        <div className="chart-area">
          <span className="tv-chart-badge md-typescale-label-small">
            <b>{quote.symbol}</b> · 隐含波动率微笑
          </span>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={ivSmile} margin={{ top: 24, right: 20, left: 0, bottom: 4 }}>
              <CartesianGrid stroke={grid} strokeDasharray="3 3" />
              <XAxis dataKey="strike" tick={{ fill: text, fontSize: 10 }} tickFormatter={(v: number) => fmtPrice(v)} />
              <YAxis tick={{ fill: text, fontSize: 10 }} tickFormatter={(v: number) => `${v.toFixed(0)}%`} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(v: unknown) => `${Number(v ?? 0).toFixed(2)}%`}
                labelFormatter={(v: unknown) => `行权价 ${fmtPrice(Number(v ?? 0))}`}
              />
              <Legend wrapperStyle={{ fontSize: 11, color: text }} />
              <ReferenceLine x={quote.price} stroke="#f59e0b" strokeDasharray="5 5" label={{ value: '现价', fill: '#f59e0b', fontSize: 10 }} />
              <Line type="monotone" dataKey="callIv" name="看涨 IV" stroke={up} dot={false} strokeWidth={2} />
              <Line type="monotone" dataKey="putIv" name="看跌 IV" stroke={down} dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {tab === 'oi' && (
        <div className="chart-area">
          <span className="tv-chart-badge md-typescale-label-small">
            <b>{quote.symbol}</b> · 持仓量分布
          </span>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={oiProfile} margin={{ top: 24, right: 20, left: 0, bottom: 4 }}>
              <CartesianGrid stroke={grid} strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="strike" tick={{ fill: text, fontSize: 10 }} tickFormatter={(v: number) => fmtPrice(v)} />
              <YAxis tick={{ fill: text, fontSize: 10 }} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(v: unknown) => `行权价 ${fmtPrice(Number(v ?? 0))}`} />
              <Legend wrapperStyle={{ fontSize: 11, color: text }} />
              <ReferenceLine x={quote.price} stroke="#f59e0b" strokeDasharray="5 5" label={{ value: '现价', fill: '#f59e0b', fontSize: 10 }} />
              <Bar dataKey="callOi" name="看涨持仓" fill={up} radius={[2, 2, 0, 0]} />
              <Bar dataKey="putOi" name="看跌持仓" fill={down} radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {tab === 'term' && (
        <div className="chart-area">
          <span className="tv-chart-badge md-typescale-label-small">
            <b>{quote.symbol}</b> · 期货期限结构
          </span>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={termStructure} margin={{ top: 24, right: 30, left: 0, bottom: 4 }}>
              <CartesianGrid stroke={grid} strokeDasharray="3 3" />
              <XAxis dataKey="expiry" tick={{ fill: text, fontSize: 10 }} />
              <YAxis tick={{ fill: text, fontSize: 10 }} domain={['auto', 'auto']} />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(v: unknown, name: unknown) => {
                  const num = Number(v ?? 0)
                  return [name === 'price' ? fmtPrice(num) : `${num.toFixed(2)}%`, name === 'price' ? '期货价' : '基差%']
                }}
              />
              <ReferenceLine
                y={quote.price}
                stroke="#f59e0b"
                strokeDasharray="8 4"
                label={{ value: `现价 ${fmtPrice(quote.price)}`, fill: '#f59e0b', fontSize: 10, position: 'right' }}
              />
              <Line type="monotone" dataKey="price" name="期货价" stroke="#60a5fa" strokeWidth={2} dot={{ fill: '#60a5fa', r: 4 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const OPTIONS_ANALYTICS_SPEC: PanelSpec<'optanalytics'> = {
  type: 'optanalytics',
  component: OptionsAnalyticsPanel,
  meta: {
    label: '期权分析',
    icon: 'finance',
    w: 6,
    h: 12,
    minW: 4,
    minH: 8,
    lane: { tier: 'SLOW', transport: 'query', mode: 'FIXTURE' },
  },
  commands: ['OPTA'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}

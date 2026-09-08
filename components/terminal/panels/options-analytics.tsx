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
import { PlotFrame } from '../plot-frame'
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

  // 三个面板各自的“关键标量”，用于 PlotFrame 右缘 currentValue。
  // atmIv：取 IV 微笑中点（ATM）处的看涨/看跌 IV 平均，作为现 IV；非方向量，tone=flat。
  const atmIv = useMemo(() => {
    if (ivSmile.length === 0) return null
    const mid = ivSmile[Math.floor(ivSmile.length / 2)]
    return +(((mid.callIv + mid.putIv) / 2)).toFixed(2)
  }, [ivSmile])
  // 最大痛点：取 callOi+putOi 之和最大的行权价；非方向量，tone=flat。
  const maxPainStrike = useMemo(() => {
    if (oiProfile.length === 0) return null
    let best = oiProfile[0]
    for (const row of oiProfile) {
      if (row.callOi + row.putOi > best.callOi + best.putOi) best = row
    }
    return best.strike
  }, [oiProfile])
  // 近月基差：期限结构第一档 basisPct，正负即方向，tone=up/down/flat。
  const frontBasisPct = useMemo(() => {
    if (termStructure.length === 0) return null
    return termStructure[0].basisPct
  }, [termStructure])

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
        <PlotFrame
          className="chart-area"
          title={
            <>
              <b>{quote.symbol}</b> · 隐含波动率微笑
            </>
          }
          legend={[
            { label: '看涨 IV', color: up, marker: 'line' },
            { label: '看跌 IV', color: down, marker: 'line' },
          ]}
          currentValue={
            atmIv !== null
              ? { label: 'ATM IV', value: `${atmIv.toFixed(2)}%`, tone: 'flat' }
              : undefined
          }
          state={ivSmile.length === 0 ? 'empty' : 'ready'}
          stateDetail={ivSmile.length === 0 ? '隐含波动率样本为空' : undefined}
        >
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
              <ReferenceLine x={quote.price} stroke="#f59e0b" strokeDasharray="5 5" label={{ value: '现价', fill: '#f59e0b', fontSize: 10 }} />
              <Line type="monotone" dataKey="callIv" name="看涨 IV" stroke={up} dot={false} strokeWidth={2} />
              <Line type="monotone" dataKey="putIv" name="看跌 IV" stroke={down} dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </PlotFrame>
      )}
      {tab === 'oi' && (
        <PlotFrame
          className="chart-area"
          title={
            <>
              <b>{quote.symbol}</b> · 持仓量分布
            </>
          }
          legend={[
            { label: '看涨持仓', color: up, marker: 'bar' },
            { label: '看跌持仓', color: down, marker: 'bar' },
          ]}
          currentValue={
            maxPainStrike !== null
              ? { label: '最大痛点', value: fmtPrice(maxPainStrike), tone: 'flat' }
              : undefined
          }
          state={oiProfile.length === 0 ? 'empty' : 'ready'}
          stateDetail={oiProfile.length === 0 ? '持仓量样本为空' : undefined}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={oiProfile} margin={{ top: 24, right: 20, left: 0, bottom: 4 }}>
              <CartesianGrid stroke={grid} strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="strike" tick={{ fill: text, fontSize: 10 }} tickFormatter={(v: number) => fmtPrice(v)} />
              <YAxis tick={{ fill: text, fontSize: 10 }} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(v: unknown) => `行权价 ${fmtPrice(Number(v ?? 0))}`} />
              <ReferenceLine x={quote.price} stroke="#f59e0b" strokeDasharray="5 5" label={{ value: '现价', fill: '#f59e0b', fontSize: 10 }} />
              <Bar dataKey="callOi" name="看涨持仓" fill={up} radius={[2, 2, 0, 0]} />
              <Bar dataKey="putOi" name="看跌持仓" fill={down} radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </PlotFrame>
      )}

      {tab === 'term' && (
        <PlotFrame
          className="chart-area"
          title={
            <>
              <b>{quote.symbol}</b> · 期货期限结构
            </>
          }
          legend={[
            { label: '期货价', color: '#60a5fa', marker: 'line' },
          ]}
          currentValue={
            frontBasisPct !== null
              ? {
                  label: '近月基差',
                  value: `${frontBasisPct > 0 ? '+' : ''}${frontBasisPct.toFixed(2)}%`,
                  tone: frontBasisPct > 0 ? 'up' : frontBasisPct < 0 ? 'down' : 'flat',
                }
              : undefined
          }
          state={termStructure.length === 0 ? 'empty' : 'ready'}
          stateDetail={termStructure.length === 0 ? '期限结构样本为空' : undefined}
        >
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
        </PlotFrame>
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

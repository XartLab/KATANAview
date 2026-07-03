'use client'

/**
 * 市场情绪面板（移植自 OpenTerminalUI: terminal/SentimentChart + EmotionIndicator + SentimentBadge）
 *
 * PanelType: 'sentiment'
 * PANEL_META 建议: sentiment: { label: '市场情绪', icon: 'sentiment_satisfied', w: 4, h: 10, minW: 3, minH: 6 }
 * COMMAND_PANELS 建议: SENT: 'sentiment'
 * 分类: 行情
 * （集成者据此在 dashboard.tsx 注册表接线）
 */

import { useEffect, useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { type Quote } from '@/lib/market-data'
import { generateSentiment, type SourceSentiment } from '@/lib/fundamentals-data'
import { PanelShell } from '../panel-shell'
import styles from './sentiment.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const THEME_FALLBACK = {
  up: '#26a69a',
  down: '#ef5350',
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

/* ---------- 半圆情绪仪表（EmotionIndicator 的 SVG 仪表移植） ---------- */

const GAUGE = { cx: 100, cy: 96, r: 74, width: 200, height: 110 }

function pointAt(index: number, radius: number): { x: number; y: number } {
  const angle = ((180 - (index / 100) * 180) * Math.PI) / 180
  return {
    x: GAUGE.cx + radius * Math.cos(angle),
    y: GAUGE.cy - radius * Math.sin(angle),
  }
}

function arcPath(startIndex: number, endIndex: number, radius: number): string {
  const start = pointAt(startIndex, radius)
  const end = pointAt(endIndex, radius)
  const largeArc = Math.abs(endIndex - startIndex) > 50 ? 1 : 0
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y}`
}

function MoodGauge({
  score,
  tone,
  toneLabel,
  gridColor,
  textColor,
}: {
  score: number // -1..1
  tone: string
  toneLabel: string
  gridColor: string
  textColor: string
}) {
  const index = Math.max(0, Math.min(100, ((score + 1) / 2) * 100))
  const needle = pointAt(index, GAUGE.r - 12)
  return (
    <svg
      width={GAUGE.width}
      height={GAUGE.height}
      viewBox={`0 0 ${GAUGE.width} ${GAUGE.height}`}
      role="img"
      aria-label={`情绪指数 ${score.toFixed(2)}，${toneLabel}`}
    >
      <path d={arcPath(0, 100, GAUGE.r)} fill="none" stroke={gridColor} strokeWidth={12} strokeLinecap="round" />
      <path d={arcPath(0, index, GAUGE.r)} fill="none" stroke={tone} strokeWidth={12} strokeLinecap="round" />
      <line x1={GAUGE.cx} y1={GAUGE.cy} x2={needle.x} y2={needle.y} stroke={tone} strokeWidth={3} strokeLinecap="round" />
      <circle cx={GAUGE.cx} cy={GAUGE.cy} r={5} fill={tone} />
      <text x={GAUGE.cx} y={GAUGE.cy - 28} textAnchor="middle" fontSize={24} fontWeight={700} fill={tone}>
        {(score >= 0 ? '+' : '') + score.toFixed(2)}
      </text>
      <text x={GAUGE.cx} y={GAUGE.cy - 10} textAnchor="middle" fontSize={11} fontWeight={600} fill={tone}>
        {toneLabel}
      </text>
      <text x={8} y={GAUGE.cy + 10} textAnchor="start" fontSize={9} fill={textColor}>
        恐慌
      </text>
      <text x={GAUGE.width - 8} y={GAUGE.cy + 10} textAnchor="end" fontSize={9} fill={textColor}>
        贪婪
      </text>
    </svg>
  )
}

/* ---------- 来源情绪徽章（SentimentBadge 移植，复用全局 sentiment-* 类） ---------- */

function badgeClass(label: SourceSentiment['label']): string {
  if (label === '看多') return 'sentiment-bullish'
  if (label === '看空') return 'sentiment-bearish'
  return 'sentiment-neutral'
}

export function SentimentPanel({
  quote,
  onClose,
}: {
  quote: Quote
  onClose?: () => void
}) {
  const theme = useChartTheme()
  const data = useMemo(() => generateSentiment(quote.symbol), [quote.symbol])

  const bullish = data.currentScore > 0.15
  const bearish = data.currentScore < -0.15
  // CN 约定：看多 = 涨色红，看空 = 跌色绿
  const tone = bullish ? theme.up : bearish ? theme.down : theme.text
  const toneLabel = bullish ? '看多' : bearish ? '看空' : '中性'

  return (
    <PanelShell
      icon="sentiment_satisfied"
      title={`市场情绪 · ${quote.symbol}`}
      hint={quote.name}
      onClose={onClose}
      bodyClassName="chart-body"
    >
      <div className={styles.gaugeRow}>
        <MoodGauge
          score={data.currentScore}
          tone={tone}
          toneLabel={toneLabel}
          gridColor={theme.grid}
          textColor={theme.text}
        />
      </div>

      {/* 近 20 日情绪走势 */}
      <div className={styles.chartBox}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data.trend} margin={{ top: 4, right: 8, bottom: 0, left: -22 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
            <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 9 }} interval={4} />
            <YAxis domain={[-1, 1]} axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 9 }} />
            <ReferenceLine y={0} stroke={theme.grid} strokeDasharray="2 2" />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              labelStyle={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              formatter={(value) => [`${Number(value ?? 0).toFixed(2)}`, '情绪分']}
            />
            <Area type="monotone" dataKey="score" stroke={tone} strokeWidth={2} fill={tone} fillOpacity={0.18} />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      {/* 分来源情绪 */}
      <div className={styles.sourceList}>
        {data.sources.map((s) => (
          <div key={s.source} className={styles.sourceRow}>
            <span className={`${styles.sourceName} md-typescale-body-small`}>{s.source}</span>
            <span className={`news-sentiment ${badgeClass(s.label)} md-typescale-label-small`}>{s.label}</span>
            <span className={`${styles.sourceScore} md-typescale-label-medium`}>
              {(s.score >= 0 ? '+' : '') + s.score.toFixed(2)}
            </span>
          </div>
        ))}
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const SENTIMENT_SPEC: PanelSpec<'sentiment'> = {
  type: 'sentiment',
  component: SentimentPanel,
  meta: {
    label: '市场情绪',
    icon: 'sentiment_satisfied',
    w: 4,
    h: 10,
    minW: 3,
    minH: 7,
    lane: { tier: 'HOT', transport: 'kd-feed', mode: 'FIXTURE' },
  },
  commands: ['SENT'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}

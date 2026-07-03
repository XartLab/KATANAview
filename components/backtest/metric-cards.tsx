'use client'

import {
  fmtPctSigned,
  fmtPctPlain,
  fmtRatio,
  fmtMoney,
  fmtNum,
  type StrategyMetrics,
} from '@/lib/backtest-lab-data'

type Tone = 'up' | 'down' | 'neutral'

type Metric = {
  key: string
  label: string
  value: string
  sub?: string
  tone: Tone
  icon: string
  /** 迷你条形占比 0-1，用于可视化强度 */
  bar?: number
}

function toneForSharpe(v: number): Tone {
  if (v >= 1.5) return 'up'
  if (v < 0.8) return 'down'
  return 'neutral'
}

export function buildMetrics(m: StrategyMetrics, initialCapital = 100_000): Metric[] {
  return [
    {
      key: 'totalReturn',
      label: '总收益率',
      value: fmtPctSigned(m.totalReturn),
      sub: `期末 ${fmtMoney(initialCapital * m.finalEquity)}`,
      tone: m.totalReturn >= 0 ? 'up' : 'down',
      icon: 'payments',
      bar: Math.min(1, Math.abs(m.totalReturn) / 1.5),
    },
    {
      key: 'cagr',
      label: '年化收益 CAGR',
      value: fmtPctSigned(m.cagr),
      tone: m.cagr >= 0 ? 'up' : 'down',
      icon: 'trending_up',
      bar: Math.min(1, Math.abs(m.cagr) / 0.6),
    },
    {
      key: 'sharpe',
      label: '夏普比率',
      value: fmtRatio(m.sharpe),
      sub: `索提诺 ${fmtRatio(m.sortino)}`,
      tone: toneForSharpe(m.sharpe),
      icon: 'insights',
      bar: Math.min(1, m.sharpe / 3),
    },
    {
      key: 'maxDrawdown',
      label: '最大回撤',
      value: fmtPctSigned(m.maxDrawdown),
      tone: 'down',
      icon: 'south_east',
      bar: Math.min(1, Math.abs(m.maxDrawdown) / 0.5),
    },
    {
      key: 'calmar',
      label: '卡玛比率',
      value: fmtRatio(m.calmar),
      sub: 'CAGR / 最大回撤',
      tone: m.calmar >= 1 ? 'up' : 'neutral',
      icon: 'balance',
      bar: Math.min(1, m.calmar / 3),
    },
    {
      key: 'volatility',
      label: '年化波动率',
      value: fmtPctPlain(m.volatility),
      tone: 'neutral',
      icon: 'ssid_chart',
      bar: Math.min(1, m.volatility / 0.6),
    },
    {
      key: 'winRate',
      label: '胜率',
      value: fmtPctPlain(m.winRate),
      sub: `${m.totalTrades} 笔交易`,
      tone: m.winRate >= 0.5 ? 'up' : 'neutral',
      icon: 'target',
      bar: m.winRate,
    },
    {
      key: 'profitFactor',
      label: '盈亏比',
      value: fmtRatio(m.profitFactor),
      tone: m.profitFactor >= 1.5 ? 'up' : m.profitFactor < 1 ? 'down' : 'neutral',
      icon: 'swap_vert',
      bar: Math.min(1, m.profitFactor / 3),
    },
    {
      key: 'exposure',
      label: '市场暴露度',
      value: fmtPctPlain(m.exposure),
      tone: 'neutral',
      icon: 'schedule',
      bar: m.exposure,
    },
    {
      key: 'avgHold',
      label: '平均持仓',
      value: `${m.avgHoldingDays} 天`,
      sub: `最佳 ${fmtPctSigned(m.bestTrade)}`,
      tone: 'neutral',
      icon: 'hourglass_top',
    },
    {
      key: 'bestWorst',
      label: '最差单笔',
      value: fmtPctSigned(m.worstTrade),
      sub: `最佳 ${fmtPctSigned(m.bestTrade)}`,
      tone: 'down',
      icon: 'stacked_line_chart',
    },
    {
      key: 'trades',
      label: '交易次数',
      value: fmtNum(m.totalTrades),
      sub: `胜率 ${fmtPctPlain(m.winRate, 1)}`,
      tone: 'neutral',
      icon: 'receipt_long',
    },
  ]
}

export function MetricCards({
  metrics,
  initialCapital = 100_000,
  columns,
}: {
  metrics: StrategyMetrics
  initialCapital?: number
  /** 可选：固定列数；默认自适应 */
  columns?: number
}) {
  const cards = buildMetrics(metrics, initialCapital)
  return (
    <div
      className="bt-metric-grid"
      style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}
    >
      {cards.map((c) => (
        <article key={c.key} className={`bt-metric-card tone-${c.tone}`}>
          <header className="bt-metric-head">
            <span className="md-typescale-label-medium bt-metric-label">{c.label}</span>
            <md-icon class="bt-metric-icon">{c.icon}</md-icon>
          </header>
          <div className="md-typescale-headline-small bt-metric-value">{c.value}</div>
          {c.sub ? (
            <div className="md-typescale-label-small bt-metric-sub">{c.sub}</div>
          ) : (
            <div className="bt-metric-sub bt-metric-sub-empty" />
          )}
          {typeof c.bar === 'number' && (
            <div className="bt-metric-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(c.bar * 100)}%` }} />
            </div>
          )}
        </article>
      ))}
    </div>
  )
}

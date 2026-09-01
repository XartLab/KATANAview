'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ThemeSelector } from '@/components/theme-selector'
import {
  BACKTESTS,
  getBacktest,
  fmtPctSigned,
  type BacktestResult,
} from '@/lib/backtest-lab-data'
import { MetricCards } from './metric-cards'
import { EquityCurve } from './equity-curve'
import { MonthlyHeatmap } from './monthly-heatmap'
import { TradeBlotter } from './trade-blotter'
import { StrategyComparison } from './strategy-comparison'
import { StrategyDefinition } from './strategy-definition'
import { FactorEvaluation } from './factor-evaluation'

type View = 'dashboard' | 'gallery'

function Card({
  title,
  icon,
  sub,
  children,
  className,
}: {
  title: string
  icon: string
  sub?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`bt-card ${className ?? ''}`}>
      <header className="bt-card-head">
        <md-icon>{icon}</md-icon>
        <span className="md-typescale-label-large bt-card-title">{title}</span>
        {sub != null && <span className="md-typescale-label-small bt-card-sub">{sub}</span>}
      </header>
      <div className="bt-card-body">{children}</div>
    </section>
  )
}

/* ─── 组件展示页 ─── */

function GalleryItem({
  name,
  tag,
  desc,
  children,
}: {
  name: string
  tag: string
  desc: string
  children: React.ReactNode
}) {
  return (
    <section className="bt-gallery-item">
      <div className="bt-gallery-meta">
        <div className="bt-gallery-titlerow">
          <h3 className="md-typescale-title-medium bt-gallery-name">{name}</h3>
          <code className="bt-gallery-tag">{tag}</code>
        </div>
        <p className="md-typescale-body-medium bt-gallery-desc">{desc}</p>
      </div>
      <div className="bt-gallery-canvas">{children}</div>
    </section>
  )
}

function Gallery({ primary }: { primary: BacktestResult }) {
  return (
    <div className="bt-gallery">
      <GalleryItem
        name="指标卡组"
        tag="<MetricCards />"
        desc="30+ 绩效指标的 KPI 卡片网格：总收益、CAGR、夏普、索提诺、最大回撤、卡玛、波动率、胜率、盈亏比等，自适应列宽并按涨跌着色。"
      >
        <MetricCards metrics={primary.metrics} initialCapital={primary.initialCapital} />
      </GalleryItem>

      <GalleryItem
        name="权益曲线 + 回撤图"
        tag="<EquityCurve />"
        desc="策略净值 vs 基准（买入持有），下方叠加水下回撤子图，支持悬停十字线与浮层读数。纯 SVG，无第三方依赖。"
      >
        <div style={{ height: 340 }}>
          <EquityCurve data={primary.equity} />
        </div>
      </GalleryItem>

      <GalleryItem
        name="月度收益热力图"
        tag="<MonthlyHeatmap />"
        desc="年 × 月的收益矩阵，绿涨红跌随强度渐变，右列汇总年度复利收益，底部附色标图例。"
      >
        <MonthlyHeatmap data={primary.monthly} />
      </GalleryItem>

      <GalleryItem
        name="成交明细 / 交易列表"
        tag="<TradeBlotter />"
        desc="逐笔交易 blotter：标的、多空方向、进出场价、持仓时长、收益率与盈亏，支持筛选与多列排序、实时汇总。"
      >
        <div style={{ height: 340 }}>
          <TradeBlotter trades={primary.trades} maxRows={40} />
        </div>
      </GalleryItem>

      <GalleryItem
        name="策略对比排名表"
        tag="<StrategyComparison />"
        desc="多策略横向对比：可切换排序指标（夏普/年化/卡玛/回撤/胜率），带排名徽章与迷你走势 sparkline。"
      >
        <StrategyComparison results={BACKTESTS} />
      </GalleryItem>

      <GalleryItem
        name="策略定义卡"
        tag="<StrategyDefinition />"
        desc="将策略规则可视化：入场/离场信号、仓位管理、止损止盈、冷却期等风控规则分组展示。"
      >
        <StrategyDefinition result={primary} />
      </GalleryItem>
    </div>
  )
}

/* ─── 回测仪表盘页 ─── */

function Dashboard({
  result,
  onSelectStrategy,
}: {
  result: BacktestResult
  onSelectStrategy: (id: string) => void
}) {
  return (
    <div className="bt-dashboard">
      <MetricCards metrics={result.metrics} initialCapital={result.initialCapital} />

      <Card
        title="权益曲线与回撤"
        icon="show_chart"
        sub={
          <span className={result.metrics.totalReturn >= 0 ? 'bt-up-text' : 'bt-down-text'}>
            {fmtPctSigned(result.metrics.totalReturn)} · 最大回撤 {fmtPctSigned(result.metrics.maxDrawdown)}
          </span>
        }
        className="bt-span-full"
      >
        <div style={{ height: 360 }}>
          <EquityCurve data={result.equity} />
        </div>
      </Card>

      <div className="bt-dash-row">
        <Card title="月度收益热力图" icon="calendar_view_month" className="bt-flex-3">
          <MonthlyHeatmap data={result.monthly} />
        </Card>
        <Card title="策略定义" icon="rule" className="bt-flex-2">
          <StrategyDefinition result={result} />
        </Card>
      </div>

      <Card
        title="成交明细"
        icon="receipt_long"
        sub={`${result.metrics.totalTrades} 笔`}
        className="bt-span-full"
      >
        <div style={{ height: 420 }}>
          <TradeBlotter trades={result.trades} />
        </div>
      </Card>
      <FactorEvaluation symbol={result.symbol} />

      <Card title="策略对比排名" icon="leaderboard" className="bt-span-full">
        <div style={{ maxHeight: 420 }}>
          <StrategyComparison
            results={BACKTESTS}
            selectedId={result.id}
            onSelect={onSelectStrategy}
          />
        </div>
      </Card>
    </div>
  )
}

/* ─── 主组件 ─── */

export function Lab() {
  const [view, setView] = useState<View>('dashboard')
  const [strategyId, setStrategyId] = useState(BACKTESTS[0].id)
  const result = getBacktest(strategyId) ?? BACKTESTS[0]

  return (
    <div className="bt-lab">
      <header className="bt-topbar">
        <div className="bt-brand">
          <span className="bt-brand-block md-typescale-title-medium">QUANT</span>
          <span className="bt-brand-text md-typescale-label-large">回测组件库</span>
        </div>

        <div className="bt-view-toggle" role="tablist" aria-label="视图切换">
          <button
            role="tab"
            aria-selected={view === 'dashboard'}
            className={`bt-view-btn md-typescale-label-large ${view === 'dashboard' ? 'active' : ''}`}
            onClick={() => setView('dashboard')}
          >
            <md-icon>dashboard</md-icon>
            回测仪表盘
          </button>
          <button
            role="tab"
            aria-selected={view === 'gallery'}
            className={`bt-view-btn md-typescale-label-large ${view === 'gallery' ? 'active' : ''}`}
            onClick={() => setView('gallery')}
          >
            <md-icon>widgets</md-icon>
            组件库
          </button>
        </div>

        <div className="bt-topbar-right">
          {view === 'dashboard' && (
            <label className="bt-strategy-select">
              <md-icon>science</md-icon>
              <select
                aria-label="选择策略"
                value={strategyId}
                onChange={(e) => setStrategyId(e.target.value)}
              >
                {BACKTESTS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <a className="bt-home-link" href="/lab/manage" aria-label="管理因子与策略" title="管理因子与策略">
            <md-icon>tune</md-icon>
          </a>
          <Link
            className="bt-home-link"
            href="/"
            aria-label="返回终端"
            title="返回 MKT 终端"
          >
            <md-icon>candlestick_chart</md-icon>
          </Link>
          <ThemeSelector />
        </div>
      </header>

      <main className="bt-main">
        {view === 'dashboard' ? (
          <>
            <div className="bt-dash-intro">
              <h1 className="md-typescale-headline-small bt-dash-title">{result.name}</h1>
              <p className="md-typescale-body-medium bt-dash-sub">
                {result.description} · 回测区间 {result.startDate} → {result.endDate} · 内置示例数据
              </p>
            </div>
            <Dashboard result={result} onSelectStrategy={setStrategyId} />
          </>
        ) : (
          <>
            <div className="bt-dash-intro">
              <h1 className="md-typescale-headline-small bt-dash-title">量化回测组件库</h1>
              <p className="md-typescale-body-medium bt-dash-sub">
                6 个可复用的 React 组件，复用终端设计系统与三套主题，内置确定性示例数据，开箱即用。
              </p>
            </div>
            <Gallery primary={result} />
          </>
        )}
      </main>
    </div>
  )
}

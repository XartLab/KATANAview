'use client'

// PanelType: 'vbtstats'
// PANEL_META 建议: vbtstats: { label: '回测统计', icon: 'query_stats', w: 6, h: 14, minW: 4, minH: 10 }
// COMMAND_PANELS 建议: VBT: 'vbtstats'
// 分类: 分析
// quote-bound —— vectorbt.pro 风格回测统计面板（tearsheet）。
// 契约类型（VbtStats / VbtTradeRecord 等）定义在 lib/vbt-data.ts，字段命名严格镜像 vbt.pro，
// 未来接入真实 FastAPI 回测服务时可直接替换 generateVbtBacktest() 的数据来源，UI 不变。
// （集成者据此在 dashboard.tsx 注册表接线）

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
import { fmtPrice, type Quote } from '@/lib/market-data'
import { checkVbtHealth, dataSourceLabel, fetchVbtBacktest, type VbtDataFeed, type VbtDataSource } from '@/lib/vbt-client'
import {
  generateVbtBacktest,
  type VbtBacktest,
  type VbtSeriesPoint,
  type VbtStats,
  type VbtTradeRecord,
} from '@/lib/vbt-data'
import { STRATEGY_SHORT_LABELS } from '../lab-surface'
import { PanelShell } from '../panel-shell'
import styles from './vbt-tearsheet.module.css'
import type { PanelSpec } from '@/lib/panel-spec'

const DEFAULT_STRATEGY = 'ma_cross'

// 生成 hint 副标题：ma_cross 保留原有 MA(fast, slow) 展示（fixture 窗口有意义）；
// 其它策略的 fastWindow/slowWindow 仅是 fixture 占位、对该策略无实际意义，不展示均线窗口。
function strategyHint(strategy: string, fastWindow: number, slowWindow: number, period: string): string {
  const label = STRATEGY_SHORT_LABELS[strategy] ?? strategy
  if (strategy === DEFAULT_STRATEGY) {
    return `${label} MA(${fastWindow}, ${slowWindow}) · ${period}`
  }
  return `${label} · ${period}`
}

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

function fmtNum(v: number, digits = 2): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

function fmtSignedPct(v: number): string {
  return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'
}

function directionLabel(d: VbtTradeRecord['direction']): string {
  return d === 'Long' ? '多' : '空'
}

function statusLabel(s: VbtTradeRecord['status']): string {
  return s === 'Open' ? '持仓中' : '已平仓'
}

// 服务返回的字段子集，映射进现有 VbtBacktest 形状，保留 fastWindow/slowWindow 由 fixture 补足
// （服务契约本身不返回窗口参数，MA 窗口仅用于面板 hint 展示，取自本地 fixture 生成的确定性种子）
type TearsheetData = {
  stats: VbtStats
  trades: VbtTradeRecord[]
  equity: VbtSeriesPoint[]
  underwater: VbtSeriesPoint[]
  fastWindow: number
  slowWindow: number
}

function toTearsheetData(bt: VbtBacktest): TearsheetData {
  return {
    stats: bt.stats,
    trades: bt.trades,
    equity: bt.equity,
    underwater: bt.underwater,
    fastWindow: bt.fastWindow,
    slowWindow: bt.slowWindow,
  }
}

export function VbtTearsheetPanel({
  quote,
  strategy = DEFAULT_STRATEGY,
  onClose,
}: {
  quote: Quote
  strategy?: string
  onClose?: () => void
}) {
  const theme = useChartTheme()
  const fixture = useMemo(() => generateVbtBacktest(quote.symbol), [quote.symbol])

  const [data, setData] = useState<TearsheetData>(() => toTearsheetData(fixture))
  const [source, setSource] = useState<VbtDataSource>('fixture')
  const [dataSource, setDataSource] = useState<VbtDataFeed | undefined>(undefined)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    const localFixture = generateVbtBacktest(quote.symbol)
    // 先立即展示本地演示数据，避免布局跳动；再尝试服务，成功则静默升级
    setData(toTearsheetData(localFixture))
    setSource('fixture')
    setDataSource(undefined)
    setLoading(true)

    ;(async () => {
      try {
        const healthy = await checkVbtHealth()
        if (!healthy) throw new Error('vbt.pro 服务不可用')
        const res = await fetchVbtBacktest(quote.symbol, { strategy })
        if (cancelled) return
        setData({
          stats: res.stats,
          trades: res.trades,
          equity: res.equity,
          underwater: res.underwater,
          fastWindow: localFixture.fastWindow,
          slowWindow: localFixture.slowWindow,
        })
        setSource('vbt')
        setDataSource(res.data_source)
      } catch {
        if (cancelled) return
        setData(toTearsheetData(localFixture))
        setSource('fixture')
        setDataSource(undefined)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [quote.symbol, strategy])

  const { stats, trades, equity, underwater, fastWindow, slowWindow } = data

  const returnUp = stats.total_return >= 0

  // 合并权益/水下曲线用于共享 x 轴的堆叠双图
  const combined = useMemo(
    () => equity.map((p, i) => ({ time: p.time, equity: p.value, dd: underwater[i]?.value ?? 0 })),
    [equity, underwater],
  )

  return (
    <PanelShell
      icon="query_stats"
      title={`回测统计 · ${quote.symbol}`}
      hint={strategyHint(strategy, fastWindow, slowWindow, stats.period)}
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
      {/* 收益 */}
      <div className={styles.statsSection}>
        <span className={`${styles.groupLabel} md-typescale-label-small`}>收益</span>
        <div className={styles.statsGrid}>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">总收益</span>
            <span className={`md-typescale-title-small ${returnUp ? 'value-up' : 'value-down'}`}>
              {fmtSignedPct(stats.total_return)}
            </span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">基准收益</span>
            <span className="md-typescale-title-small">{fmtSignedPct(stats.benchmark_return)}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">初始资金</span>
            <span className="md-typescale-title-small">{fmtNum(stats.start_value, 0)}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">期末资金</span>
            <span className="md-typescale-title-small">{fmtNum(stats.end_value, 0)}</span>
          </div>
        </div>
      </div>

      {/* 回撤 */}
      <div className={styles.statsSection}>
        <span className={`${styles.groupLabel} md-typescale-label-small`}>回撤</span>
        <div className={styles.statsGrid}>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">最大回撤</span>
            <span className="md-typescale-title-small value-down">{fmtSignedPct(stats.max_dd)}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">回撤持续</span>
            <span className="md-typescale-title-small">{stats.max_dd_duration}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">最大总敞口</span>
            <span className="md-typescale-title-small">{stats.max_gross_exposure.toFixed(1)}%</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">总手续费</span>
            <span className="md-typescale-title-small">{fmtNum(stats.total_fees_paid, 2)}</span>
          </div>
        </div>
      </div>

      {/* 交易 */}
      <div className={styles.statsSection}>
        <span className={`${styles.groupLabel} md-typescale-label-small`}>交易</span>
        <div className={styles.statsGrid}>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">总交易数</span>
            <span className="md-typescale-title-small">
              {stats.total_trades}
              <span className={`${styles.statMuted} md-typescale-body-small`}>
                {' '}
                ({stats.total_closed_trades} 平 / {stats.total_open_trades} 仓)
              </span>
            </span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">胜率</span>
            <span className="md-typescale-title-small">{stats.win_rate.toFixed(1)}%</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">最佳/最差交易</span>
            <span className="md-typescale-title-small">
              <span className="value-up">{fmtSignedPct(stats.best_trade)}</span>
              {' / '}
              <span className="value-down">{fmtSignedPct(stats.worst_trade)}</span>
            </span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">持仓浮盈亏</span>
            <span className={`md-typescale-title-small ${stats.open_trade_pnl >= 0 ? 'value-up' : 'value-down'}`}>
              {fmtNum(stats.open_trade_pnl, 2)}
            </span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">平均盈利交易</span>
            <span className="md-typescale-title-small value-up">
              {fmtNum(stats.avg_winning_trade, 2)}
              <span className={`${styles.statMuted} md-typescale-body-small`}> · {stats.avg_winning_trade_duration}</span>
            </span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">平均亏损交易</span>
            <span className="md-typescale-title-small value-down">
              {fmtNum(stats.avg_losing_trade, 2)}
              <span className={`${styles.statMuted} md-typescale-body-small`}> · {stats.avg_losing_trade_duration}</span>
            </span>
          </div>
        </div>
      </div>

      {/* 风险比率 */}
      <div className={styles.statsSection}>
        <span className={`${styles.groupLabel} md-typescale-label-small`}>风险比率</span>
        <div className={styles.statsGrid}>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">利润系数</span>
            <span className="md-typescale-title-small">{stats.profit_factor.toFixed(2)}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">期望值</span>
            <span className="md-typescale-title-small">{fmtNum(stats.expectancy, 2)}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">夏普比率</span>
            <span className="md-typescale-title-small">{stats.sharpe_ratio.toFixed(2)}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">卡玛比率</span>
            <span className="md-typescale-title-small">{stats.calmar_ratio.toFixed(2)}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">欧米伽比率</span>
            <span className="md-typescale-title-small">{stats.omega_ratio.toFixed(2)}</span>
          </div>
          <div className={styles.statCell}>
            <span className="md-typescale-label-small">索提诺比率</span>
            <span className="md-typescale-title-small">{stats.sortino_ratio.toFixed(2)}</span>
          </div>
        </div>
      </div>

      {/* 权益曲线 + 水下图（共享 x 轴的堆叠双图） */}
      <div className={styles.chartSection}>
        <span className={`${styles.groupLabel} md-typescale-label-small`}>权益曲线 / 回撤</span>
        <div className={styles.equityBox}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={combined} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
              <defs>
                <linearGradient id="vbtEquityFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={theme.up} stopOpacity={0.3} />
                  <stop offset="100%" stopColor={theme.up} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
              <XAxis dataKey="time" hide />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: theme.text, fontSize: 9 }}
                domain={['auto', 'auto']}
                tickFormatter={(v: number) => fmtPrice(v)}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtNum(Number(v ?? 0), 2), '权益']} />
              <Area type="monotone" dataKey="equity" stroke={theme.up} strokeWidth={2} fill="url(#vbtEquityFill)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className={styles.underwaterBox}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={combined} margin={{ top: 0, right: 8, bottom: 4, left: -12 }}>
              <defs>
                <linearGradient id="vbtDdFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={theme.down} stopOpacity={0.05} />
                  <stop offset="100%" stopColor={theme.down} stopOpacity={0.4} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.grid} />
              <XAxis dataKey="time" axisLine={false} tickLine={false} tick={{ fill: theme.text, fontSize: 9 }} interval={40} />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: theme.text, fontSize: 9 }}
                domain={['dataMin', 0]}
                tickFormatter={(v: number) => `${v.toFixed(0)}%`}
              />
              <ReferenceLine y={0} stroke={theme.grid} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [`${Number(v ?? 0).toFixed(2)}%`, '回撤']} />
              <Area type="monotone" dataKey="dd" stroke={theme.down} strokeWidth={1.5} fill="url(#vbtDdFill)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 成交记录 */}
      <div className={styles.tableSection}>
        <span className={`${styles.groupLabel} md-typescale-label-small`}>成交记录</span>
        <div className={styles.tableScroll}>
          <table className="data-table">
            <thead>
              <tr className="md-typescale-label-small">
                <th scope="col">方向</th>
                <th scope="col" className="num">入场</th>
                <th scope="col" className="num">出场</th>
                <th scope="col" className="num">盈亏</th>
                <th scope="col" className="num">收益率</th>
                <th scope="col">状态</th>
              </tr>
            </thead>
            <tbody>
              {trades.map((t) => {
                const win = t.pnl >= 0
                return (
                  <tr key={t.id}>
                    <td className={`md-typescale-label-medium ${t.direction === 'Long' ? 'value-up' : 'value-down'}`}>
                      {directionLabel(t.direction)}
                    </td>
                    <td className="num md-typescale-body-small">
                      <span>{fmtPrice(t.entry_price)}</span>
                      <span className="cell-name">{t.entry_time}</span>
                    </td>
                    <td className="num md-typescale-body-small">
                      <span>{t.status === 'Open' ? '—' : fmtPrice(t.exit_price)}</span>
                      <span className="cell-name">{t.exit_time}</span>
                    </td>
                    <td className={`num md-typescale-body-small ${win ? 'value-up' : 'value-down'}`}>{fmtNum(t.pnl, 2)}</td>
                    <td className={`num md-typescale-body-small ${win ? 'value-up' : 'value-down'}`}>{fmtSignedPct(t.return)}</td>
                    <td>
                      <span className={`signal-badge ${t.status === 'Open' ? 'signal-hold' : win ? 'signal-buy' : 'signal-sell'}`}>
                        {statusLabel(t.status)}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </PanelShell>
  )
}

// 面板清单（PanelSpec）：注册表从这里读取 type / meta / commands / quoteBound / multiInstance
export const VBT_TEARSHEET_SPEC: PanelSpec<'vbtstats'> = {
  type: 'vbtstats',
  component: VbtTearsheetPanel,
  meta: {
    label: '回测统计',
    icon: 'insights',
    w: 6,
    h: 14,
    minW: 4,
    minH: 10,
    lane: { tier: 'HYBRID', transport: 'worker-job', mode: 'LIVE' },
  },
  commands: ['VBT'],
  quoteBound: true,
  multiInstance: true,
  settings: [],
}

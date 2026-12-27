// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { reportStats, type ReportStats } from '@katanaview/market/backtest-stats'
import type { BacktestResult } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { isPerpetual } from '../kit/order/backtest-costs'
import { changeTesterView, fundingCurve, marginCurve, useTesterView } from '../kit/order/tester-view'
import { money, percent, ratio, signed } from '../kit/number-text'
import type { Analysis } from './analysis-model'
import { distribution, exposure, compareStrategies } from './tester-model'
import { CompareCurves } from './CompareCurves'

export function Spark({ values }: { values: readonly number[] }) {
  const min = Math.min(...values),
    span = Math.max(...values) - min
  return (
    <svg viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden="true">
      <polyline
        fill="none"
        stroke="currentColor"
        vectorEffect="non-scaling-stroke"
        strokeWidth="1.5"
        points={values
          .map((v, i) => `${(200 * i) / Math.max(1, values.length - 1)},${span ? 32 - (30 * (v - min)) / span : 17}`)
          .join(' ')}
      />
    </svg>
  )
}
export function PerpetualLanes({ run, detached }: { run: StrategyRun; detached: boolean }) {
  const { t } = useLingui()
  const { projection } = useTesterView(run.chartId)
  const lane = (kind: 'margin' | 'funding', values: number[] | null, missing: string) => {
    if (!values) return missing
    const active = projection?.key === run.key && projection.kind === kind
    return (
      <>
        <Spark values={values} />
        {!detached && (
          <button
            type="button"
            aria-pressed={active}
            onClick={() => changeTesterView(run.chartId, { projection: active ? undefined : { key: run.key, kind } })}
          >{t`在图上显示`}</button>
        )}
      </>
    )
  }
  return (
    <div className="kc-tester-perp">
      <span>
        {t`收盘所需保证金`} · {lane('margin', marginCurve(run), t`缺少逐根保证金`)}
      </span>
      <span>
        {t`资金费`} · {lane('funding', fundingCurve(run), t`缺少资金费结算记录`)}
      </span>
    </div>
  )
}
export function TesterPerformance({
  run,
  stats,
  result,
  analysis,
  exact,
}: {
  run: StrategyRun
  stats: ReportStats
  result: BacktestResult
  analysis: Analysis
  exact: boolean
}) {
  const { t } = useLingui()
  const dist = distribution(result.trades)
  const payoff = stats.losses && stats.wins ? stats.grossProfit / stats.wins / (-stats.grossLoss / stats.losses) : null
  const max = Math.max(...dist.bins, 1)
  const group = (title: string, items: [string, string][]) => (
    <section>
      <h4>{title}</h4>
      {items.map(([key, value]) => (
        <div key={key}>
          <span>{key}</span>
          <b>{value}</b>
        </div>
      ))}
    </section>
  )
  const fees = result.funding?.kind === 'ok' ? result.funding.charges.reduce((sum, c) => sum + c.amount, 0) : null
  // Pine 只给整笔手续费，拨杆估算也沿用旧成交，均不能按成交角色拆分。
  const split =
    exact && run.origin === 'script' && isPerpetual(run.symbol) && result.fills.length
      ? result.fills.reduce(
          (sum, fill) => {
            sum[fill.maker ? 'maker' : 'taker'] += fill.commission
            return sum
          },
          { maker: 0, taker: 0 },
        )
      : null
  return (
    <div className="kc-tester-performance">
      {group(t`收益`, [
        [
          t({ message: '净利润', context: 'strategy tester' }),
          `${signed(stats.netProfit)} · ${percent(run.initialCapital > 0 ? stats.totalReturn : null)}`,
        ],
        [t`总盈 / 总亏`, `${money(stats.grossProfit)} / ${money(stats.grossLoss)}`],
        [t`买入持有`, percent(analysis.buyHold?.reading.totalReturn ?? null)],
        [t`夏普 / 索提诺`, `${ratio(analysis.strategy.sharpe)} / ${ratio(analysis.strategy.sortino)}`],
      ])}
      {group(t`风险`, [
        [t`最大回撤`, `${percent(run.initialCapital > 0 ? stats.maxDrawdownPct : null)} · ${money(stats.maxDrawdown)}`],
        [t`最大回升`, '—'],
        [t`持仓占比`, percent(exposure(result))],
      ])}
      {group(t`交易`, [
        [t`笔数 / 胜率`, `${stats.count} · ${percent(stats.winRate)}`],
        [t`每笔 / 平均盈亏比`, `${stats.avgTrade === null ? '—' : money(stats.avgTrade)} / ${ratio(payoff)}`],
        [t`手续费`, money(stats.commission)],
        ...(isPerpetual(run.symbol)
          ? ([
              [t`挂单 / 吃单`, split ? `${money(split.maker)} / ${money(split.taker)}` : '— / —'],
              [t`资金费`, fees === null ? '—' : signed(fees)],
            ] as [string, string][])
          : []),
        [t`模型判定成交`, '—'],
      ])}
      <section>
        <h4>{t`多空对比`}</h4>
        {(['long', 'short'] as const).map((side) => {
          const s = reportStats(
            result.trades.filter((tr) => tr.side === side),
            [],
            run.initialCapital,
          )
          return (
            <div key={side}>
              <span>{side === 'long' ? t`多` : t`空`}</span>
              <b>{s.count ? `${signed(s.netProfit)} · ${s.count} · ${percent(s.winRate)}` : t`无交易`}</b>
            </div>
          )
        })}
      </section>
      <section>
        <h4>{t`盈亏分布`}</h4>
        <div className="kc-tester-bins">
          {dist.bins.map((n, i) => (
            <i
              key={i}
              title={String(n)}
              style={{
                height: `${(n * 100) / max}%`,
                background:
                  dist.stats.largestLoss + (dist.span * (i + 0.5)) / 12 < 0 ? 'var(--pnl-down)' : 'var(--pnl-up)',
              }}
            />
          ))}
        </div>
        <div>
          {t`最大盈`}
          <b>{dist.stats.wins ? signed(dist.stats.largestWin) : '—'}</b>
        </div>
        <div>
          {t`最大亏`}
          <b>{dist.stats.losses ? signed(dist.stats.largestLoss) : '—'}</b>
        </div>
        <div>
          {t`连胜 / 连亏`}
          <b>{dist.total ? `${dist.best} / ${dist.worst}` : '—'}</b>
        </div>
        {dist.stats.count < dist.total && <small>{t`最近 10000 笔，共 ${dist.total} 笔`}</small>}
      </section>
    </div>
  )
}

export function LiveCompare({ runs, riskFree }: { runs: StrategyRun[]; riskFree: number }) {
  const { t } = useLingui()
  const data = compareStrategies(runs, riskFree)
  if (!data) return <p>{t`需要同一时段的完整权益数据`}</p>
  const { columns, pairs, combined } = data
  const labels = [
    t({ message: '净利润', context: 'strategy tester' }),
    t`胜率`,
    t`盈亏比`,
    t`最大回撤`,
    t`夏普`,
    t`笔数`,
  ]
  const values = [...columns, combined].map(({ stats, sharpe }) => [
    percent(stats.totalReturn),
    percent(stats.winRate),
    ratio(stats.profitFactor),
    percent(stats.maxDrawdownPct),
    ratio(sharpe),
    stats.count,
  ])
  return (
    <div className="kc-tester-grid">
      <CompareCurves
        label={t`归一权益`}
        lines={columns.map(({ run, points }) => ({ id: run.key, name: run.title, points }))}
      />
      <table>
        <thead>
          <tr>
            <th />
            {columns.map(({ run }) => (
              <th key={run.key}>{run.title}</th>
            ))}
            <th>{t`合并（等本金）`}</th>
          </tr>
        </thead>
        <tbody>
          {labels.map((label, i) => (
            <tr key={label}>
              <th>{label}</th>
              {values.map((v, j) => (
                <td key={j}>{v[i]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <h4>{t`两两相关`}</h4>
      {pairs.map(({ a, b, value }) => (
        <div key={JSON.stringify([a.run.key, b.run.key])}>
          {a.run.title} × {b.run.title} · {ratio(value)}
        </div>
      ))}
    </div>
  )
}

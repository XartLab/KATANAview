// SPDX-License-Identifier: AGPL-3.0-only
import { EquityCurve } from '@katana-ui/react/quant'
import { formatMoneyAmount, formatSignedMoney, type FillIn, type SpecIn } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import { useReplay } from '../../connections/data-sources'
import { replayTime } from '../../connections/replay'
import { textOptions } from '../../i18n/text'
import { formatDateTime, formatHourMinute } from '../../time/format'
import { Select } from '../../ui/Select'
import { formatPercent } from '../ledger-tables/journal-view'
import type { PanelContext } from '../kit/types'
import {
  BENCHMARKS,
  benchmarkSymbol,
  dayTicks,
  isBenchmark,
  navCurve,
  navSeries,
  settleKey,
  type BenchmarkChoice,
} from './nav-view'
import { useReplayZone } from './replay-zone'
import { NavNotes } from './NavNotes'
import { useDayCloses, type DayClosesState } from './use-day-closes'

// 概览的「净值对基准」（#2710，TSP P09）：每个交易日收盘定版一个净值点（实线），对一个基准（A 股默认沪深 300，可换）；
// 还没收盘的当日按回放最新价估一个点，画成一条虚线、写明「未定版」，不跟定版点连在一起。图件是 KatanaUI 的 EquityCurve（上区净值与基准、
// 下区镜像回撤），不另造。基准的选法是面板设置 benchmark，改动走 ctx.dispatch。

/** 回放时刻多久读一次：曲线只在跨过交易日收盘时变，估算点每秒更新一次足够（回放控制条的读数是 250ms，这里不用那么密）。 */
const TICK_MS = 1000
/** 日 K 往起点之前多取几天：要拿到起点前一个交易日的基准收盘当基准起点（长假最长 9 个自然日，国庆 + 周末，取 14 留余量）。 */
const LOOKBACK_MS = 14 * 86_400_000

export type NavSource = {
  instrument: string
  spec: SpecIn
  fills: readonly FillIn[]
  currency: string
  cash: string | null
  start: number
  lastTime: number
}

function useReplayNow(fallback: number): number {
  const replay = useReplay()
  const [wall, setWall] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setWall(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return replay ? replayTime(replay, wall) : fallback
}

export function NavBenchmark({ ctx, source, last }: { ctx: PanelContext; source: NavSource; last: string | null }) {
  const { t } = useLingui()
  const zone = useReplayZone(source.instrument)
  const asOf = Math.max(useReplayNow(source.lastTime), source.start)
  const choice: BenchmarkChoice = isBenchmark(ctx.settings.benchmark) ? ctx.settings.benchmark : 'auto'
  const benchSymbol = benchmarkSymbol(choice, source.instrument)
  const refresh = `${settleKey(asOf, source.instrument)}|${source.fills.length}`
  const from = source.start - LOOKBACK_MS
  const closes = useDayCloses(source.instrument, from, asOf, refresh)
  const benchState = useDayCloses(
    benchSymbol === source.instrument ? null : benchSymbol,
    from,
    asOf,
    `${settleKey(asOf, benchSymbol ?? source.instrument)}`,
  )
  const bench: DayClosesState = benchSymbol === source.instrument ? closes : benchState

  const series = useMemo(
    () =>
      closes.state === 'ready'
        ? navSeries({
            ...source,
            last,
            asOf,
            closes: closes.closes,
            benchmark: bench.state === 'ready' ? bench.closes : null,
          })
        : null,
    [closes, bench, source, asOf, last],
  )
  const when = (time: number) => formatDateTime(time, zone)
  const curve = series
    ? navCurve(series, {
        cash: source.cash,
        start: source.start,
        currency: source.currency,
        when,
        startTitle: t`起点 · ${when(source.start)}`,
      })
    : null
  const summary = series?.summary
  const lastSettled = series?.points.filter((point) => point.settled).at(-1) ?? null
  const benchName = benchSymbol === null ? null : benchSymbol === source.instrument ? t`本品种持有` : labelOf(choice)
  const stale =
    series?.points.filter((point) => point.settled && point.stale.length > 0).map((point) => point.day) ?? []
  const missing = series?.points.some((point) => point.missing.length > 0) ?? false
  const unit = source.currency
  const emptyText = (closes: DayClosesState): string => {
    if (closes.state === 'ready') return t`还没有收盘定版的交易日：回放走过第一个收盘，这里出第一个点。`
    if (closes.state === 'none') return t`没有品种。`
    switch (closes.reason) {
      case 'offline':
        return t`这个品种的数据源没连接，取不到日收盘，净值没法定版。`
      case 'unknown':
        return t`数据源里没有这个品种，取不到日收盘。`
      case 'failed':
        return t`日收盘没取到：${closes.message ?? ''}`
      default:
        return t`正在取日收盘…`
    }
  }

  return (
    <section className="kc-jr-panel kc-rt-nav" aria-label={t`净值对基准`}>
      <header className="kc-rt-nav-head">
        {summary && lastSettled ? (
          <dl className="kc-rt-nav-facts">
            <div>
              <dt>{t`累计收益`}</dt>
              <dd className={toneOf(summary.navReturn)}>{signed(summary.navReturn)}</dd>
            </div>
            <div>
              <dt>{benchName ?? t`基准`}</dt>
              <dd className={toneOf(summary.benchReturn)}>
                {benchName === null ? t`不对比` : signed(summary.benchReturn)}
              </dd>
            </div>
            <div>
              <dt>{t`超额`}</dt>
              <dd className={toneOf(summary.excess)}>{signed(summary.excess)}</dd>
            </div>
            <div>
              <dt>{t`最大回撤`}</dt>
              <dd className={summary.maxDrawdown.isZero() ? '' : 'is-down'}>
                {summary.maxDrawdownRatio === null
                  ? summary.maxDrawdown.isZero()
                    ? formatMoneyAmount('0', unit)
                    : formatSignedMoney(summary.maxDrawdown, unit)
                  : signed(summary.maxDrawdownRatio)}
              </dd>
            </div>
            <div>
              <dt>{t`定版`}</dt>
              <dd
                title={t({
                  message: `最后一个定版点：${lastSettled.day} 收盘（${when(lastSettled.time)}）`,
                  context: 'tooltip',
                })}
              >
                {t`${summary.settledDays} 天 · 至 ${lastSettled.day}`}
              </dd>
            </div>
          </dl>
        ) : (
          <h4>{t`净值对基准`}</h4>
        )}
        <span className="kc-jr-spacer" />
        <span className="kc-rt-nav-label">{t`基准`}</span>
        <Select
          label={t`基准`}
          value={choice}
          options={textOptions(BENCHMARKS)}
          onValue={(value) => ctx.dispatch({ type: 'set', key: 'benchmark', value })}
        />
      </header>
      {curve && curve.points.length > 1 ? (
        <EquityCurve
          points={curve.points}
          title={t`每日定版净值`}
          hint={t({
            message: `实线是收盘定版的净值（${unit}），横轴是回放时间；虚线是还没收盘的当日按回放最新价估的，未定版`,
            context: 'tooltip',
          })}
          name={source.cash === null ? t`净盈亏` : t`净值`}
          benchmark={curve.benchmark && benchName ? { name: benchName, values: curve.benchmark } : undefined}
          label={t`每日定版净值与基准`}
          axis={(value) => formatMoneyAmount(String(value), unit)}
          formatTime={(time) => formatDateTime(time, zone)}
          xTicks={(start, end) => dayTicks(curve.days, start, end)}
          thresholds={
            curve.provisional?.holding
              ? [
                  {
                    kind: 'point',
                    key: 'provisional',
                    value: curve.provisional.nav,
                    // 估算点常跟最后一个定版点挨着，右端的数会跟末点的数叠在一起（KatanaUI 的阈值标签不避让末点标签）：只写「未定版」，数写在图下
                    label: t`未定版`,
                    tone: 'warn',
                  },
                ]
              : undefined
          }
          labels={{
            drawdown: t`回撤`,
            time: t`时刻`,
            scale: { group: t`纵轴`, linear: t`线性`, log: t`对数` },
            brush: { start: t`窗口起点`, end: t`窗口终点`, window: t`窗口` },
            actions: { group: t`图表操作`, table: t`表格视图`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` },
          }}
          gaps="break"
        />
      ) : (
        <p className="kc-jr-empty-note">{emptyText(closes)}</p>
      )}
      <NavNotes
        provisional={curve?.provisional?.holding ? curve.provisional : null}
        asOfText={formatHourMinute(asOf, zone)}
        stale={stale}
        missing={missing}
        bench={benchSymbol === null || benchSymbol === source.instrument ? null : bench}
        fromFirst={series?.benchmarkBase?.fromFirst ?? false}
        noCash={source.cash === null}
      />
    </section>
  )
}

const labelOf = (choice: BenchmarkChoice): string => {
  const found = BENCHMARKS.find(([id]) => id === choice)
  return found ? textOptions([found])[0][1] : choice
}

const signed = (ratio: number | null): string =>
  ratio === null ? '—' : `${ratio > 0 ? '+' : ''}${formatPercent(ratio, 2)}`
const toneOf = (ratio: number | null): string => (ratio === null || ratio === 0 ? '' : ratio > 0 ? 'is-up' : 'is-down')

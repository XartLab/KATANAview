// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'
import { EquityCurve } from '@katana-ui/react/quant'
import { formatMoneyAmount, formatSignedMoney, NAV_MIN_ANNUALIZE_DAYS, type Round } from '@katanaview/ledger'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { textOptions } from '../../i18n/text'
import { formatDateTime, formatHourMinute, formatMonthDayMinute } from '../../time/format'
import type { DisplayZone } from '../../time/zone'
import { Select } from '../../ui/Select'
import '../../styles/nav-rounds.css'
import type { PanelContext } from '../kit/types'
import { BENCHMARKS, dayTicks, navCurve, navEvents, signedPercent, type NavState } from './nav-view'
import { NavNotes } from './NavNotes'

// 「净值对基准」（#2710、#2728，TSP P09）：每个交易日收盘定版一个净值点（实线），对一个基准（A 股默认沪深 300、加密默认 BTC，可换）；
// 还没收盘的当日按最新价估一个点，画成一条虚线、写明「未定版」，不跟定版点连在一起。图件是 KatanaUI 的 EquityCurve（上区净值与基准、
// 下区镜像回撤、下面一条标注轨），不另造。标注轨上：回合表里点中的回合的持仓区间、最大回撤区间、冲正过的定版日。
// 基准的选法是面板设置 benchmark，改动走 ctx.dispatch。回放交易的概览与交易日志的「净值」页共用。

export function NavBenchmark({
  ctx,
  nav,
  currency,
  cash,
  start,
  zone,
  lastLabel,
  selected,
  full,
  foreign,
  nameOf,
  lastMissing = null,
  chart,
  onWindow,
  period,
}: {
  ctx: PanelContext
  nav: NavState
  currency: string
  cash: string | null
  start: number
  zone: DisplayZone
  /** 估算点按什么价估（「回放最新价」「最新价」）。 */
  lastLabel: string
  /** 回合表里点中的回合：在标注轨上框出它的持仓区间。 */
  selected: Round | null
  /** 读数行带年化与最大回撤（交易日志那页；回放概览的最大回撤在顶上的读数格里，一屏只写一处）。 */
  full: boolean
  /** 盈亏币种跟账户币种不同的品种（币本位合约）：盈亏币种；没有是 null。 */
  foreign: string | null
  /** 多品种的账户：标注轨上的持仓区间前面写品种名。 */
  nameOf?: (instrument: string) => string
  /** 估算点为什么没画（有仓位的品种缺价）；画了或不用画是 null。 */
  lastMissing?: string | null
  /** 日志切换到水下图时复用读数、定版状态和缺价提示。 */
  chart?: ReactNode
  /** 拖了图底下的滑条：选中的点（左闭右开，0 是账户起点）和这时一共几个点。 */
  onWindow?: (window: readonly [number, number], total: number) => void
  /** 选中那一段：盈亏放在图的右侧（窄了到图下），期末的仓位在图下。 */
  period?: { summary: ReactNode; holdings: ReactNode } | null
}) {
  const { t } = useLingui()
  // 净值对比的那个「基准」。同一个中文在图表里是别的意思（以昨收为基准的 Base），目录按（语境、源文）合并，不带语境会撞成两个译文（scripts/check-i18n-catalogs）。
  const benchmarkLabel = t({ message: '基准', context: '净值对比的基准' })
  const { asOf, choice, benchSymbol, closes, bench, series } = nav
  const when = (time: number) => formatDateTime(time, zone)
  const curve = series ? navCurve(series, { cash, start, currency, when, startTitle: t`起点 · ${when(start)}` }) : null
  const hasCurve = curve && curve.points.length > 1
  const summary = series?.summary
  const lastSettled = series?.points.filter((point) => point.settled).at(-1) ?? null
  const benchName = benchSymbol === null ? null : benchSymbol === nav.self ? t`本品种持有` : labelOf(benchSymbol)
  const stale =
    series?.points.filter((point) => point.settled && point.stale.length > 0).map((point) => point.day) ?? []
  const missing = series?.points.some((point) => point.missing.length > 0) ?? false
  const range = summary?.maxDrawdownRange ?? null
  const rangeText = range
    ? t`${range.peak?.day ?? t`起点`} → ${range.trough.day}${range.recovered ? t`，${range.recovered.day} 回到峰值` : t`，还没回到峰值`}`
    : null
  const events =
    series && curve
      ? navEvents(series, {
          start,
          selected,
          holdText: (round) =>
            t`${nameOf ? `${nameOf(round.instrument)} ` : ''}持仓 ${formatMonthDayMinute(round.openTime, zone)} → ${formatMonthDayMinute(round.closeTime, zone)} · ${formatSignedMoney(round.net, round.currency)}`,
          drawdownText: t`最大回撤 ${signedPercent(summary?.maxDrawdownRatio ?? null)}（${rangeText ?? ''}）`,
          recoverText: t`回到峰值`,
          correctionText: (point) =>
            t`${point.day} 冲正 ${plural(point.corrections.length, { other: '# 次' })}：定版 ${money(point.settledNav)} → 现在 ${money(point.nav)}`,
        })
      : []
  function money(value: { toFixed(): string } | null) {
    return value === null ? '—' : formatMoneyAmount(value.toFixed(), currency)
  }
  const emptyText = (state: NavState['closes']): string => {
    if (state.state === 'ready') return t`还没有收盘定版的交易日：走过第一个收盘，这里出第一个点。`
    if (state.state === 'none') return t`还没有成交，没有要定版的品种。`
    switch (state.reason) {
      case 'offline':
        return t`品种的数据源没连接，取不到日收盘，净值没法定版。`
      case 'unknown':
        return t`数据源里没有这个品种，取不到日收盘。`
      case 'failed':
        return t`日收盘没取到：${state.message ?? ''}`
      default:
        return t`正在取日收盘…`
    }
  }

  return (
    <section className="kc-jr-panel kc-nav" aria-label={t`净值对基准`}>
      <header className="kc-nav-head">
        {summary && lastSettled ? (
          <dl className="kc-nav-facts">
            {fact(t`累计收益`, summary.navReturn)}
            {full &&
              (summary.annualizedReason === 'tooFewDays' ? (
                // 样本不足不年化（ledger 的 NAV_MIN_ANNUALIZE_DAYS，依据写在那里）：几天的收益外推一年没有意义
                <div
                  title={t({
                    message: `定版满 ${NAV_MIN_ANNUALIZE_DAYS} 个交易日才折算年化；现在只有 ${summary.settledDays} 个，外推一年没有意义`,
                    context: 'tooltip',
                  })}
                >
                  <dt>{t`年化`}</dt>
                  <dd>
                    —<span className="kc-nav-sub">{t`样本不足 ${summary.settledDays} 个交易日`}</span>
                  </dd>
                </div>
              ) : (
                fact(
                  t`年化`,
                  summary.annualized,
                  t({
                    message: `按定版的 ${summary.settledDays} 个交易日折算到一年（${nav.yearDays} 天）`,
                    context: 'tooltip',
                  }),
                )
              ))}
            <div>
              <dt>{benchName ?? benchmarkLabel}</dt>
              <dd className={toneOf(summary.benchReturn)}>
                {benchName === null ? t`不对比` : signed(summary.benchReturn)}
              </dd>
            </div>
            {fact(
              t`超额`,
              summary.excess,
              t({ message: '账户累计收益 − 基准累计收益（算术差），同一天收盘比', context: 'tooltip' }),
            )}
            {full && (
              <div>
                <dt>{t`最大回撤`}</dt>
                <dd className={toneOf(summary.maxDrawdownRatio)} title={rangeText ?? undefined}>
                  {summary.maxDrawdownRatio === null
                    ? formatSignedMoney(summary.maxDrawdown, currency)
                    : signed(summary.maxDrawdownRatio)}
                </dd>
              </div>
            )}
            <div>
              <dt>{t`定版`}</dt>
              <dd
                title={t({
                  message: `最后一个定版点：${lastSettled.day} 收盘（${when(lastSettled.time)}）。定版后只追加、不改写，后来补记或删掉的成交记一条冲正`,
                  context: 'tooltip',
                })}
              >
                {t`${summary.settledDays} 天 · 至 ${lastSettled.day}`}
                {summary.correctedDays > 0 && (
                  <span className="kc-nav-corrected">{t` · 冲正 ${summary.correctedDays} 天`}</span>
                )}
              </dd>
            </div>
          </dl>
        ) : (
          <h4>{t`净值对基准`}</h4>
        )}
        <span className="kc-jr-spacer" />
        <span className="kc-nav-label">{benchmarkLabel}</span>
        <Select
          label={benchmarkLabel}
          value={choice}
          options={textOptions(BENCHMARKS)}
          onValue={(value) => ctx.dispatch({ type: 'set', key: 'benchmark', value })}
        />
      </header>
      {hasCurve && chart ? (
        chart
      ) : hasCurve ? (
        <div className="kc-nav-split">
          <EquityCurve
            points={curve.points}
            title={t`每日定版净值`}
            hint={t({
              message: `实线是收盘定版的净值（${currency}，含浮动盈亏、扣手续费）；虚线是还没收盘的当日按${lastLabel}估的，未定版`,
              context: 'tooltip',
            })}
            name={cash === null ? t`净盈亏` : t`净值`}
            benchmark={curve.benchmark && benchName ? { name: benchName, values: curve.benchmark } : undefined}
            label={t`每日定版净值与基准`}
            axis={(value) => formatMoneyAmount(String(value), currency)}
            formatTime={(time) => formatDateTime(time, zone)}
            xTicks={(from, to) => dayTicks(curve.days, from, to)}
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
            annotations={
              events.length > 0
                ? {
                    events,
                    tracks: [
                      { key: 'hold', label: t`持仓` },
                      { key: 'drawdown', label: t`回撤` },
                      { key: 'correction', label: t`冲正` },
                    ],
                    label: t`持仓区间、回撤区间与冲正`,
                  }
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
            onValueChange={onWindow && ((window) => onWindow(window, curve.points.length))}
          />
          {period?.summary}
        </div>
      ) : (
        <p className="kc-jr-empty-note">{emptyText(closes)}</p>
      )}
      {hasCurve && !chart && period?.holdings}
      <NavNotes
        provisional={curve?.provisional?.holding ? curve.provisional : null}
        lastLabel={lastLabel}
        asOfText={formatHourMinute(asOf, zone)}
        stale={stale}
        missing={missing}
        foreign={foreign === null ? null : { pnl: foreign, account: currency }}
        bench={benchSymbol === null || benchSymbol === nav.self ? null : bench}
        fromFirst={series?.benchmarkBase?.fromFirst ?? false}
        noCash={cash === null}
        lastMissing={lastMissing}
      />
    </section>
  )
}

/** 读数行的一格：标签在上、带正负号的百分数在下。 */
const fact = (label: string, ratio: number | null, hint?: string) => (
  <div title={hint}>
    <dt>{label}</dt>
    <dd className={toneOf(ratio)}>{signed(ratio)}</dd>
  </div>
)

/** 基准的名字按实际取的代码写（选「自动」时写它落到的沪深 300 / BTC，不写「自动」）；不在表里的写代码。 */
const labelOf = (symbol: string): string => {
  const found = BENCHMARKS.find(([id]) => id === symbol)
  return found ? textOptions([found])[0][1] : symbol
}

const signed = (ratio: number | null): string => signedPercent(ratio)
const toneOf = (ratio: number | null): string => (ratio === null || ratio === 0 ? '' : ratio > 0 ? 'is-up' : 'is-down')

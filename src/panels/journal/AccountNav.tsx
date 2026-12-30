// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Batch, InstrumentSpec, Round, Trade } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { useDisplayZone } from '../../time/use-display-zone'
import { UnderwaterChart } from '@katana-ui/react/quant'
import { formatDateTime } from '../../time/format'
import { Segmented } from '../../ui/Segmented'
import { formatDuration } from '../ledger-tables/journal-view'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { symbolCode as nameOf } from '../kit/symbol/symbol-identity'
import type { PanelContext } from '../kit/types'
import { NavBenchmark } from '../ledger-tables/NavBenchmark'
import {
  dayTicks,
  signedPercent,
  isBenchmark,
  navPeriodOf,
  navSettled,
  navWindow,
  navWithLast,
  orderBatches,
  roundsModel,
  settleKey,
  tradingDayOf,
  type BenchmarkChoice,
  type NavModelInput,
  type NavState,
} from '../ledger-tables/nav-view'
import { RoundsTable } from '../ledger-tables/RoundsTable'
import { mergeStatus, useManyDayCloses } from '../ledger-tables/use-day-closes'
import { useOwnQuote } from '../ledger-tables/use-ledger'
import { useLiveQuotes } from '../../connections/sources/data-sources'
import { openSourceIds } from '../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { canon, D, pairFills } from '@katanaview/ledger'
import { NavHoldings, NavPeriodSummary } from './NavPeriodSummary'
import {
  accountBenchmark,
  mainInstrument,
  navAccountMeta,
  navFills,
  navLastPrices,
  underwaterPoints,
} from './nav-page-model'

// 「净值」页里一个账户的净值与回合（#2728）：取账户做过的全部品种与基准的日 K，台账成交 → 净值（带记账时刻）与 FIFO 回合。

/** 日 K 往起点之前多取几天：拿到起点前一个交易日的基准收盘当基准起点（长假最长 9 个自然日，国庆 + 周末，取 14 留余量；同回放）。 */
const LOOKBACK_MS = 14 * 86_400_000

export function AccountNav({
  ctx,
  account,
  candidates,
  trades,
  now,
}: {
  ctx: PanelContext
  account: Account
  candidates: readonly Account[]
  trades: readonly Trade[]
  now: number
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const zone = useDisplayZone()
  const meta = navAccountMeta(account, now)!
  const live = useMemo(() => trades.filter((trade) => trade.time >= meta.start), [trades, meta.start])
  const instruments = useMemo(() => [...new Set(live.map((trade) => trade.instrument))].sort(), [live])
  const main = mainInstrument(live)
  const choice: BenchmarkChoice = isBenchmark(ctx.settings.benchmark) ? ctx.settings.benchmark : 'auto'
  const benchSymbol = accountBenchmark(choice, main, meta.market)
  const dayRef = main ?? (meta.market === 'ashare' ? '000300.XSHG' : 'BTCUSDT.BINANCE')
  const symbols = benchSymbol && !instruments.includes(benchSymbol) ? [...instruments, benchSymbol] : instruments
  const closes = useManyDayCloses(
    symbols,
    meta.start - LOOKBACK_MS,
    meta.asOf,
    `${settleKey(meta.asOf, dayRef)}|${live.length}`,
  )
  // 估算点的价按账户来源取（navLastPrices）：模拟盘只订实时数据源（liveOnly，全局回放时也不换成回放价），回放账户用它自己的回放价
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const quotes = useLiveQuotes(account.source === 'replay' ? [] : instruments, connections, true)
  const liveQuotes = useMemo(() => {
    const map = new Map<string, string>()
    for (const [ref, quote] of quotes) if (Number.isFinite(quote.last)) map.set(ref, canon(new D(quote.last)))
    return map
  }, [quotes])
  const ownQuote = useOwnQuote()
  const specs = host.ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]
  const batches = useMemo(
    () => new Map((host.ledger.queryAll({ kind: 'batches', account: account.id }) as Batch[]).map((b) => [b.id, b])),
    // 成交变了批次才会变
    // oxlint-disable-next-line react/exhaustive-deps
    [host.ledger, account.id, trades],
  )
  const specOf = (instrument: string) => {
    const spec = specs.find((item) => item.ref === instrument)
    return spec
      ? {
          kind: spec.kind,
          base: spec.base,
          quote: spec.quote,
          tickSize: spec.tickSize,
          contractSize: spec.contractSize,
          allowShort: spec.allowShort,
        }
      : null
  }
  const known = instruments.filter((instrument) => specOf(instrument) !== null)
  const ready = known.every((instrument) => closes.get(instrument)?.state === 'ready')
  const benchState = benchSymbol ? closes.get(benchSymbol) : undefined
  // 定版的部分只在跨过收盘（settled 键）、成交或日 K 变了时重算；最新价每跳一次只补估算点（nav-view 的 navSettled / navWithLast）
  const settledKey = settleKey(meta.asOf, dayRef)
  const input = useMemo((): NavModelInput | null => {
    if (!ready) return null
    return {
      instruments: known.map((instrument) => {
        const state = closes.get(instrument)
        return {
          instrument,
          spec: specOf(instrument)!,
          fills: navFills(
            live.filter((trade) => trade.instrument === instrument),
            batches,
            meta.recorded,
          ),
          closes: state?.state === 'ready' ? state.closes : [],
          last: null,
        }
      }),
      currency: account.currency,
      cash: meta.cash,
      start: meta.start,
      asOf: meta.asOf,
      benchmark: benchState?.state === 'ready' ? benchState.closes : null,
      day: tradingDayOf(meta.asOf, dayRef),
      yearDays: meta.yearDays,
    }
    // specOf 读的是同一份 specs；asOf 只在跨过收盘时才要换（settledKey），每分钟的变化交给下面的估算点
    // oxlint-disable-next-line react/exhaustive-deps
  }, [ready, closes, live, batches, benchState, settledKey, meta.start, account.currency])
  const settled = useMemo(() => (input ? navSettled(input) : null), [input])
  // 手里还有仓位的品种（只有它们要估算点的价）
  const held = useMemo(
    () =>
      input?.instruments
        .filter((item) => pairFills(item.fills, item.spec, 'fifo').position.lots.length > 0)
        .map((item) => item.instrument) ?? [],
    [input],
  )
  const last = navLastPrices(account, held, liveQuotes, ownQuote)
  const lastKey = [...last.prices].map(([ref, price]) => `${ref}=${price}`).join(',')
  const series = useMemo(
    () =>
      input && settled
        ? // 有仓位的品种缺价：不画估算点（不拿最近收盘顶替），图下写原因
          last.missing.length > 0
          ? settled
          : navWithLast(settled, {
              ...input,
              asOf: meta.asOf,
              day: tradingDayOf(meta.asOf, dayRef),
              instruments: input.instruments.map((item) => ({
                ...item,
                last: last.prices.get(item.instrument) ?? null,
              })),
            })
        : null,
    // last 每次渲染是新对象，按价的内容（lastKey）认
    // oxlint-disable-next-line react/exhaustive-deps
    [input, settled, lastKey, last.missing.length, meta.asOf],
  )
  const rounds = useMemo(
    () =>
      roundsModel(
        known.map((instrument) => {
          const state = closes.get(instrument)
          return {
            instrument,
            spec: specOf(instrument)!,
            fills: orderBatches(
              live.filter((trade) => trade.instrument === instrument),
              specOf(instrument)!.kind,
            ),
            dayOf: (time: number) => tradingDayOf(time, instrument),
            bars: state?.state === 'ready' ? state.closes : null,
          }
        }),
      ),
    // oxlint-disable-next-line react/exhaustive-deps
    [live, closes, specs],
  )
  const [selected, setSelected] = useState<Round | null>(null)
  // 图上选的一段。图件自己管滑条，这里只记它报来的窗口；「看全部」换 key 让图件回到全部
  const [picked, setPicked] = useState<{ window: readonly [number, number]; total: number } | null>(null)
  const [chartKey, setChartKey] = useState(0)
  const total = settled ? settled.points.length + 1 : 0
  const view = navWindow(picked, total)
  const [first, end] = view.window
  const period = useMemo(
    () => (input && settled ? navPeriodOf(settled, input, [first, end]) : null),
    [input, settled, first, end],
  )
  const nav: NavState = {
    asOf: meta.asOf,
    choice,
    benchSymbol,
    self: main,
    closes:
      instruments.length === 0 ? { state: 'none' } : mergeStatus(known.map((instrument) => closes.get(instrument)!)),
    bench: benchSymbol
      ? mergeStatus([closes.get(benchSymbol) ?? { state: 'pending', reason: 'loading' }])
      : { state: 'none' },
    series,
    yearDays: meta.yearDays,
  }
  const foreign = series?.points.some((point) => point.foreign.length > 0)
    ? (rounds.rounds.find((round) => round.currency !== account.currency)?.currency ?? null)
    : null
  const multi = instruments.length > 1
  const underwater = ctx.settings.navUnderwater === true
  const points = underwater && series ? underwaterPoints(series.points, meta.start) : []
  return (
    <div className="kc-jr-nav">
      <div className="kc-jr-nav-bar">
        <Segmented
          label={t`净值图`}
          size="sm"
          value={underwater ? 'underwater' : 'nav'}
          options={[
            ['nav', t`净值`],
            ['underwater', t`水下回撤`],
          ]}
          onValue={(value) => {
            // 水下图换掉净值图，回来时图件是全部，选过的一段不留
            setPicked(null)
            ctx.dispatch({ type: 'set', key: 'navUnderwater', value: value === 'underwater' })
          }}
        />
        {ctx.instance.kind !== 'accounts' && (
          <>
            <span className="kc-nav-label">{t`账户`}</span>
            <Select
              label={t`账户`}
              value={account.id}
              options={candidates.map((item) => [item.id, item.name] as const)}
              onValue={(value) => ctx.dispatch({ type: 'set', key: 'navAccount', value })}
            />
          </>
        )}
        <span className="kc-nav-label">
          {account.source === 'paper'
            ? t`模拟盘 · 初始 ${meta.cash} ${account.currency}`
            : t`回放交易 · 初始 ${meta.cash} ${account.currency}`}
        </span>
      </div>
      <NavBenchmark
        key={chartKey}
        onWindow={(window, points) => setPicked({ window, total: points })}
        period={
          period && {
            summary: (
              <NavPeriodSummary
                period={period}
                whole={view.whole}
                onReset={() => {
                  setPicked(null)
                  setChartKey(chartKey + 1)
                }}
                currency={account.currency}
              />
            ),
            holdings: <NavHoldings period={period} nameOf={nameOf} />,
          }
        }
        ctx={ctx}
        nav={nav}
        chart={
          underwater &&
          (points.length > 0 ? (
            <UnderwaterChart
              points={points}
              title={t`水下回撤`}
              label={t`每日定版净值相对历史峰值的回撤率`}
              actionLabels={{ group: t`图表操作`, table: t`表格视图`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` }}
              tableLabel={t`回撤表`}
              tableHead={[t`日期`, t`回撤`]}
              formatTime={(time) => formatDateTime(time, zone)}
              xTicks={(from, to) => dayTicks(points, from, to)}
              formatPercent={(ratio) => signedPercent(ratio)}
              formatDuration={formatDuration}
              gaps="break"
              labels={{
                drawdown: t`回撤`,
                maxDrawdown: t`最大回撤`,
                fall: t`前高到谷底`,
                recovery: t`谷底到恢复`,
                notRecovered: t`尚未恢复`,
                noDrawdown: t`没有回撤`,
              }}
            />
          ) : (
            <p className="kc-jr-empty-note">{t`缺少有效的初始资金或定版净值，无法计算回撤率。`}</p>
          ))
        }
        currency={account.currency}
        cash={meta.cash}
        start={meta.start}
        zone={zone}
        lastLabel={last.source === 'replay' ? t`回放最新价` : t`实时最新价`}
        lastMissing={
          last.missing.length === 0
            ? null
            : last.source === 'replay'
              ? t`当日估算点不画：${last.missing.map(nameOf).join('、')} 没有这个回放账户自己的回放价（回放已结束或正在回放别的账户）`
              : t`当日估算点不画：${last.missing.map(nameOf).join('、')} 还没有实时价（实时数据源没连上或还没报价）`
        }
        selected={selected}
        full
        foreign={foreign}
        nameOf={multi ? nameOf : undefined}
      />
      <RoundsTable
        ctx={ctx}
        model={rounds}
        zone={zone}
        multi={multi}
        nameOf={nameOf}
        selected={selected?.id ?? null}
        onSelect={setSelected}
        footnote={t`回合按先进先出批次切（一次平仓吃掉一个开仓批次的一段）；「统计」「交易」页按空仓到空仓算一笔，两种切法的笔数、胜率不同`}
      />
    </div>
  )
}

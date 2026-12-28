// SPDX-License-Identifier: AGPL-3.0-only
import type { FillIn, SpecIn } from '@katanaview/ledger'
import { useEffect, useMemo, useState } from 'react'
import { useReplay } from '../../connections/sources/data-sources'
import { replayTime } from '../../connections/sources/replay'
import type { PanelContext } from '../kit/types'
import {
  benchmarkSymbol,
  isBenchmark,
  navSettled,
  navWithLast,
  settleKey,
  tradingDayOf,
  yearDaysOf,
  type BenchmarkChoice,
  type DayBar,
  type NavModelInput,
  type NavState,
} from '../ledger-tables/nav-view'
import { mergeStatus, useDayCloses, type DayClosesState } from '../ledger-tables/use-day-closes'

// 净值对基准的数据（#2710）：回放时刻、日收盘、基准、净值序列。概览页取一次，同一份给「净值对基准」那块和顶上的读数行
// （最大回撤按定版净值，一屏只有一个口径），不各算一份。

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

export type ReplayNav = { state: NavState; bars: readonly DayBar[] | null }

/** source 是 null（台账里没有这个品种的规格）时不取数，series 是 null。 */
export function useNavSeries(ctx: PanelContext, source: NavSource | null, last: string | null): ReplayNav {
  const start = source?.start ?? 0
  const instrument = source?.instrument ?? null
  const asOf = Math.max(useReplayNow(source?.lastTime ?? 0), start)
  const choice: BenchmarkChoice = isBenchmark(ctx.settings.benchmark) ? ctx.settings.benchmark : 'auto'
  const benchSymbol = instrument === null ? null : benchmarkSymbol(choice, instrument)
  const from = start - LOOKBACK_MS
  const closes = useDayCloses(
    instrument,
    from,
    asOf,
    instrument === null ? '' : `${settleKey(asOf, instrument)}|${source?.fills.length ?? 0}`,
  )
  const ownBench = benchSymbol === instrument
  const benchState = useDayCloses(
    ownBench ? null : benchSymbol,
    from,
    asOf,
    benchSymbol === null ? '' : settleKey(asOf, benchSymbol),
  )
  const bench: DayClosesState = ownBench ? closes : benchState
  // 定版的部分只在跨过收盘或成交、日 K 变了时重算；回放每秒走一步、最新价每跳一次只补估算点（navSettled / navWithLast）
  const settledKey = instrument === null ? '' : settleKey(asOf, instrument)
  const input = useMemo(
    (): NavModelInput | null =>
      source && closes.state === 'ready'
        ? {
            instruments: [
              {
                instrument: source.instrument,
                spec: source.spec,
                fills: source.fills,
                closes: closes.closes,
                last: null,
              },
            ],
            currency: source.currency,
            cash: source.cash,
            start: source.start,
            asOf,
            benchmark: bench.state === 'ready' ? bench.closes : null,
            day: tradingDayOf(asOf, source.instrument),
            yearDays: yearDaysOf(source.instrument),
          }
        : null,
    // asOf 只在跨过收盘时才要换（settledKey），其余交给估算点
    // oxlint-disable-next-line react/exhaustive-deps
    [closes, bench, source, settledKey],
  )
  const settled = useMemo(() => (input ? navSettled(input) : null), [input])
  const series = useMemo(
    () =>
      input && settled && source
        ? navWithLast(settled, {
            ...input,
            asOf,
            day: tradingDayOf(asOf, source.instrument),
            instruments: input.instruments.map((item) => ({ ...item, last })),
          })
        : null,
    [input, settled, source, asOf, last],
  )
  const state: NavState = {
    asOf,
    choice,
    benchSymbol,
    self: instrument,
    closes: mergeStatus([closes]),
    bench: mergeStatus([bench]),
    series,
    yearDays: instrument === null ? 365 : yearDaysOf(instrument),
  }
  return { state, bars: closes.state === 'ready' ? closes.closes : null }
}

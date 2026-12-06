// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Batch, InstrumentSpec, Round, Trade } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import { useDisplayZone } from '../../time/use-display-zone'
import { Select } from '../../ui/Select'
import { usePanelHost } from '../kit/host'
import { symbolCode as nameOf } from '../kit/symbol-identity'
import type { PanelContext } from '../kit/types'
import { NavBenchmark } from '../ledger-tables/NavBenchmark'
import {
  isBenchmark,
  navSettled,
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
import { usePrices } from '../ledger-tables/use-ledger'
import { accountBenchmark, mainInstrument, navAccountMeta, navFills } from './nav-page-model'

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
  const symbols = useMemo(
    () => (benchSymbol && !instruments.includes(benchSymbol) ? [...instruments, benchSymbol] : instruments),
    [instruments, benchSymbol],
  )
  const closes = useManyDayCloses(
    symbols,
    meta.start - LOOKBACK_MS,
    meta.asOf,
    `${settleKey(meta.asOf, dayRef)}|${live.length}`,
  )
  const prices = usePrices(instruments)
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
  const series = useMemo(
    () =>
      input && settled
        ? navWithLast(settled, {
            ...input,
            asOf: meta.asOf,
            day: tradingDayOf(meta.asOf, dayRef),
            instruments: input.instruments.map((item) => ({ ...item, last: prices.get(item.instrument) ?? null })),
          })
        : null,
    // oxlint-disable-next-line react/exhaustive-deps
    [input, settled, prices, meta.asOf],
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
  return (
    <div className="kc-jr-nav">
      <div className="kc-jr-nav-bar">
        <span className="kc-nav-label">{t`账户`}</span>
        <Select
          label={t`账户`}
          value={account.id}
          options={candidates.map((item) => [item.id, item.name] as const)}
          onValue={(value) => ctx.dispatch({ type: 'set', key: 'navAccount', value })}
        />
        <span className="kc-nav-label">
          {account.source === 'paper'
            ? t`模拟盘 · 初始 ${meta.cash} ${account.currency}`
            : t`回放交易 · 初始 ${meta.cash} ${account.currency}`}
        </span>
      </div>
      <NavBenchmark
        ctx={ctx}
        nav={nav}
        currency={account.currency}
        cash={meta.cash}
        start={meta.start}
        zone={zone}
        lastLabel={t`最新价`}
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

// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { liveSourceFor } from '../../../connections/sources/sources'
import type { DataSource } from '../../../connections/sources/source-types'
import { queryInterval, type Snapshot } from './interval-query'
import {
  fillMarkout,
  observeLimit,
  markoutWindow,
  readMarkoutBook,
  readExecutionBook,
  executionList,
  priceFromBook,
  type ExecutionSample,
  type WindowSpec,
} from './interval-cost'
import { executionRows, type ExecutionRow } from './execution-monitor'
import type { StrategyInstance, StrategyView } from './types'
import type { CostFill } from './execution-cost'
import type { Benchmarks, AfterPrice } from './strategy-benchmarks'

export const MARKOUT_MS = [500, 1000, 5000, 30000, 60000] as const
type Observations = Map<number, Map<number, CostFill>>
type Query = { source: DataSource | null; spec: WindowSpec; observe: Observations; tradeIds: Set<string> }
type Measured = Omit<Benchmarks, 'after'> & {
  history?: Map<number, ReadonlyMap<number, AfterPrice | null>>
  archived?: boolean
}

async function subsequent(
  source: Query['source'],
  observe: Map<number, CostFill>,
  afterMs: number,
  snapshot: Snapshot,
  archived: boolean,
  signal: AbortSignal,
) {
  const after = new Map<number, AfterPrice | null>()
  const fills = Array.from(observe.values())
  const extra = markoutWindow(snapshot, fills, afterMs, undefined)
  // 补到订单结束以后的时点时，仍在原逐笔来源里查。缺档仅影响成交后表现。
  const tail = extra
    ? await queryInterval(source, extra, signal, archived ? 'archive' : 'feed').then(
        (x) => x.snapshot,
        () => null,
      )
    : null
  for (const [time, fill] of observe) {
    signal.throwIfAborted()
    const target = time + afterMs
    const tape = target > snapshot.window.end ? tail : snapshot
    let point = tape && fillMarkout(fill, tape, afterMs)
    if (
      source &&
      !archived &&
      source.feed().getDepthHistory &&
      tape &&
      (point?.issue === 'book' || (point?.issue === null && !point.mid))
    ) {
      const book = await readMarkoutBook(source.feed(), tape.window.instrument, target, signal).catch(() => null)
      if (book) point = fillMarkout(fill, tape, afterMs, undefined, book)
    }
    after.set(time, point?.issue === null ? { tradePrice: point.tradePrice, mid: point.mid } : null)
  }
  return after
}

async function load(job: Query, previous: Measured | undefined, signal: AbortSignal): Promise<Measured> {
  const { spec, source, observe, tradeIds } = job
  try {
    const { snapshot, error, archived } = await queryInterval(source, spec, signal)
    if (!snapshot) return { bench: null, missing: error ?? 'tooMany' }
    if (!snapshot.verified) return { bench: null, missing: 'coverage' }
    const { bench } = snapshot
    const matches = new Map<string, (typeof snapshot.trades)[number] | null>()
    for (const id of tradeIds) matches.set(id, null)
    for (const trade of snapshot.trades) if (tradeIds.has(trade.id)) matches.set(trade.id, trade)
    const feed = source && !archived ? source.feed() : null
    const book = feed?.getDepthHistory
      ? await readExecutionBook(feed, spec.instrument, spec.start, signal).catch(() => null)
      : null
    // 只复用同一行情来源的时点。展开对照时，先前已经核对过的 500 ms 不必重读。
    const history = new Map(previous?.archived === !!archived ? previous.history : undefined)
    for (const [ms, fills] of observe) {
      const known = history.get(ms)
      const wanted = new Map([...fills].filter(([time]) => !known?.has(time)))
      if (!wanted.size) continue
      signal.throwIfAborted()
      const updates = await subsequent(source, wanted, ms, snapshot, !!archived, signal)
      history.set(ms, new Map([...(known ?? []), ...updates]))
    }
    return {
      bench,
      volume: snapshot.volume,
      matches,
      book,
      history,
      archived: !!archived,
      constraint: observeLimit(snapshot, book),
      missing: bench ? undefined : snapshot.excluded ? 'limitOnly' : 'emptyMarket',
    }
  } catch {
    return { bench: null, missing: 'failed' }
  }
}

// 仅在查看这组已结束的委托时读逐笔。不保留整段行情，心跳也不重复发请求。
export function useStrategyBenchmarks(
  samples: ExecutionSample[],
  ids: readonly string[],
  compare: Set<ExecutionSample>,
  now: number | undefined,
) {
  const [data, setData] = useState(new Map<string, Measured>())
  const [curve, setCurve] = useState(false)
  const [focusMs, setFocusMs] = useState<number>(MARKOUT_MS[0])
  const horizon = curve ? focusMs : MARKOUT_MS[0]
  const requests = new Map<string, Query>()
  const idFor = (spec: WindowSpec) => JSON.stringify([liveSourceFor(spec.instrument, ids)?.id, spec])
  for (const sample of samples) {
    const spec = sample.window
    if (sample.issue || !spec) continue
    const id = idFor(spec)
    const job = requests.get(id) ?? {
      source: liveSourceFor(spec.instrument, ids),
      spec,
      observe: new Map<number, Map<number, CostFill>>(),
      tradeIds: new Set<string>(),
    }
    for (const fill of sample.fills) if (fill.tradeId) job.tradeIds.add(fill.tradeId)
    // 同场所、品种、执行窗口共用行情。每个成交时刻只查一次，等观察时点到达后再取。
    if (compare.has(sample) && now !== undefined)
      for (const ms of curve ? MARKOUT_MS : [MARKOUT_MS[0]]) {
        for (const fill of sample.fills) {
          if (fill.time === null || fill.time + ms > now) continue
          const at = job.observe.get(ms) ?? new Map<number, CostFill>()
          at.set(fill.time, fill)
          job.observe.set(ms, at)
        }
      }
    requests.set(id, job)
  }
  const jobs = Array.from(requests).filter(([id, job]) => {
    const old = data.get(id)
    return (
      !old ||
      (!!old.matches && [...job.tradeIds].some((tradeId) => !old.matches?.has(tradeId))) ||
      (!!old.history &&
        [...job.observe].some(([ms, rows]) => [...rows.keys()].some((time) => !old.history?.get(ms)?.has(time))))
    )
  })
  const batch = jobs.slice(0, 3)
  const key = JSON.stringify(
    batch.map(([id, job]) => [
      id,
      [...job.tradeIds].sort(),
      [...job.observe].map(([ms, rows]) => [ms, ...rows.keys()]),
    ]),
  )
  const current = useEffectEvent(() => batch.map(([id, job]) => [id, job, data.get(id)] as const))
  useEffect(() => {
    const tasks = current()
    if (!tasks.length) return
    const controller = new AbortController()
    const { signal } = controller
    void Promise.all(tasks.map(async ([id, job, previous]) => [id, await load(job, previous, signal)] as const)).then(
      (results) => {
        if (!signal.aborted) setData((previous) => new Map([...previous, ...results]))
      },
    )
    return () => controller.abort()
  }, [key])
  return {
    lookup: (spec: WindowSpec | null, ms = horizon): Benchmarks | undefined => {
      const found = spec && data.get(idFor(spec))
      return found ? { ...found, after: found.history?.get(ms) } : undefined
    },
    curve,
    setCurve,
    horizon,
    setFocusMs,
    pending: jobs.length,
    retry: () => setData(new Map()),
  }
}

// 行情可以按场所、品种与时段共用。成交归属只认当前实例及原始成交对象，不跨实例匹配订单号。
export function useExecutionPrices(
  view: StrategyView,
  ids: readonly string[],
  rows: ExecutionRow[],
  compare?: ExecutionRow[],
) {
  const plans = new Map<StrategyInstance, ExecutionSample[]>()
  const needs: ExecutionSample[] = []
  const compareSamples = new Set<ExecutionSample>()
  const costs = new Map(view.instanceCosts)
  if (view.selected) costs.set(view.selected, view.costFills)
  const missingPrice = (f: CostFill) => !f.bench && (f.benchMissing || !view.costPending)
  for (const [instance, fills] of costs) {
    const inspect = instance === view.selected && compare
    if (!inspect && !fills.some(missingPrice)) continue
    const all = instance === view.selected ? rows : executionRows(instance.orders, view.now ?? 0, null)
    const samples = executionList(all, all, fills).flatMap(({ sample }) => (sample && !sample.issue ? [sample] : []))
    const missing = samples.filter((s) => s.fills.length && s.fills.every(missingPrice))
    plans.set(instance, missing)
    needs.push(...missing)
    if (inspect) {
      const visible = new Set(inspect)
      for (const sample of samples) if (visible.has(sample.row)) compareSamples.add(sample)
    }
  }
  const prices = useStrategyBenchmarks([...needs, ...compareSamples], ids, compareSamples, view.now)
  for (const [instance, samples] of plans) {
    const replacements = new Map<CostFill, CostFill>()
    for (const sample of samples) {
      const fills = priceFromBook(sample.fills, prices.lookup(sample.window)?.book)
      if (fills !== sample.fills) sample.fills.forEach((fill, i) => replacements.set(fill, fills[i]))
    }
    if (replacements.size)
      costs.set(
        instance,
        costs.get(instance)!.map((f) => replacements.get(f) ?? f),
      )
  }
  const next: StrategyView = {
    ...view,
    instanceCosts: view.instanceCosts && costs,
    costFills: view.selected ? costs.get(view.selected)! : view.costFills,
    costPending: view.costPending || prices.pending > 0,
    retryPrices: () => {
      view.retryPrices?.()
      prices.retry()
    },
  }
  return { view: next, prices }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useState } from 'react'
import { liveSourceFor } from '../../../connections/sources/sources'
import type { DataSource } from '../../../connections/sources/source-types'
import { queryInterval } from './interval-query'
import { readExecutionBook, executionList, priceFromBook, type ExecutionSample, type WindowSpec } from './interval-cost'
import { executionRows, type ExecutionRow } from './execution-monitor'
import type { StrategyInstance, StrategyView } from './types'
import type { CostFill } from './execution-cost'
import type { Benchmarks } from './strategy-benchmarks'

async function load(source: DataSource | null, spec: WindowSpec, signal: AbortSignal): Promise<Benchmarks> {
  try {
    const { snapshot, error, archived } = await queryInterval(source, spec, signal)
    if (!snapshot) return { bench: null, missing: error ?? 'tooMany' }
    if (!snapshot.verified) return { bench: null, missing: 'coverage' }
    const { bench } = snapshot
    const feed = source && !archived ? source.feed() : null
    const book = feed?.getDepthHistory
      ? await readExecutionBook(feed, spec.instrument, spec.start, signal).catch(() => null)
      : null
    return { bench, book, missing: bench ? undefined : snapshot.excluded ? 'limitOnly' : 'emptyMarket' }
  } catch {
    return { bench: null, missing: 'failed' }
  }
}

// 仅在查看这组已结束的委托时读逐笔。不保留整段行情，心跳也不重复发请求。
function useStrategyBenchmarks(samples: ExecutionSample[], ids: readonly string[]) {
  const [data, setData] = useState(new Map<string, Benchmarks>())
  const jobs = new Map<string, { source: DataSource | null; spec: WindowSpec }>()
  const idFor = (spec: WindowSpec) => JSON.stringify([liveSourceFor(spec.instrument, ids)?.id, spec])
  for (const sample of samples) {
    const spec = sample.window
    if (sample.issue || !spec) continue
    const source = liveSourceFor(spec.instrument, ids)
    const id = idFor(spec)
    if (!data.has(id)) jobs.set(id, { source, spec })
  }
  const batch = [...jobs].slice(0, 3)
  const key = JSON.stringify(batch.map(([id]) => id))
  const current = useEffectEvent(() => batch)
  useEffect(() => {
    const tasks = current()
    if (!tasks.length) return
    const controller = new AbortController()
    const { signal } = controller
    void Promise.all(tasks.map(async ([id, { source, spec }]) => [id, await load(source, spec, signal)] as const)).then(
      (results) => {
        if (!signal.aborted) setData((previous) => new Map([...previous, ...results]))
      },
    )
    return () => controller.abort()
  }, [key])
  return {
    lookup: (spec: WindowSpec | null) => (spec ? data.get(idFor(spec)) : undefined),
    pending: jobs.size,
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
      needs.push(...samples.filter((s) => visible.has(s.row)))
    }
  }
  const prices = useStrategyBenchmarks(needs, ids)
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

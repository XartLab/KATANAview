// SPDX-License-Identifier: AGPL-3.0-only
import { splitBar } from '@katanaview/market/backtest-stats'
import { useSyncExternalStore } from 'react'
import { research, type BacktestRequest, type OptimizeRow } from '../../connections/sources/research'
import type { PanelHost } from '../kit/host'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { periodsPerYear } from './analysis-model'
import type { Axis, Objective, Range } from './optimize-model'
import type { Proof, UsedSpans } from './proof-model'

// 参数优化的运行状态（#1105，决策记录 0065）：按图上的策略图层各存一份，切页签、应用参数后结果还在；是窗口里的运行状态，不存档。
// 一次优化从头到尾用开始那一刻的行情与设置（request 是快照），中途来了新 K 线也不换，每组才可比。

export type OptimizeJob = {
  /** 开始那一刻的回测请求；benchmark 留着，看完整报告时用。 */
  request: BacktestRequest
  /** 开始那一刻的策略运行（标题、资金、信号名、周期），看完整报告时借它的壳。 */
  run: StrategyRun
  axes: Axis[]
  /** 前 total 组是要比的；现在的参数不在里面时多跑一组，放在最后。 */
  combos: number[][]
  total: number
  /** 现在用的参数是第几组。 */
  baseline: number
  split: number
  riskFree: number
  startedAt: number
  threads: number
  /** 最近一组什么时候跑完，估剩余时间用。 */
  lastAt: number
  rows: OptimizeRow[]
  state: 'running' | 'done' | 'cancelled' | { error: string }
  finishedAt: number | null
}

export type OptimizeEntry = {
  ranges: Record<string, Range>
  objective: Objective
  job: OptimizeJob | null
  /** 试跑一组要多久、这台机器最多开几个线程；没试过是 null。key 是试的哪一份（策略、品种、参数），bars 是当时几根 K 线。 */
  probe: { key: string; ms: number; limit: number; bars: number } | null
  /** 打开窗口以来，这份策略在这个品种上一共试过几组。 */
  tried: { key: string; count: number }
  /** 点选的那一组；null 是看最好的一组。 */
  picked: number | null
  /** 拿一组固定参数换一段行情再验的结果；重新优化就清掉。 */
  proof: Proof | null
  /** 打开窗口以来，这份策略在这个品种上挑参数用过、验过哪几段。 */
  used: { key: string } & UsedSpans
}

const EMPTY: OptimizeEntry = {
  ranges: {},
  objective: 'profit',
  job: null,
  probe: null,
  tried: { key: '', count: 0 },
  picked: null,
  proof: null,
  used: { key: '', spans: [], checked: [] },
}

let entries: ReadonlyMap<string, OptimizeEntry> = new Map()
const listeners = new Set<() => void>()
const running = new Map<string, AbortController>()
export const optimizeEntry = (key: string): OptimizeEntry => entries.get(key) ?? EMPTY

export function updateOptimize(key: string, change: Partial<OptimizeEntry>) {
  entries = new Map(entries).set(key, { ...optimizeEntry(key), ...change })
  for (const listener of listeners) listener()
}
const updateJob = (key: string, change: Partial<OptimizeJob>) => {
  const { job } = optimizeEntry(key)
  if (job) updateOptimize(key, { job: { ...job, ...change } })
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useOptimize(key: string): OptimizeEntry {
  const read = () => optimizeEntry(key)
  return useSyncExternalStore(subscribe, read, read)
}

type Charts = Pick<PanelHost['store'], 'get' | 'subscribe'>
let charts: Charts | null = null
/** 图上这份策略现在是哪个品种、哪份脚本；图关了、图层删了是 null。所有工作区都找，切走工作区不算关图。 */
const onChart = (chartId: string, layerId: string) => {
  for (const workspace of charts?.get().workspace.workspaces ?? [])
    for (const pane of workspace.layout.panes)
      for (const widget of pane.widgets) {
        const layer = widget.id === chartId && widget.config.layers.find((item) => item.id === layerId)
        if (layer) return JSON.stringify([widget.symbol, layer.script])
      }
  return null
}
/** 每份结果开始时对着的是什么（onChart 的写法）。 */
const subjects = new Map<string, string | null>()

/** 盯着图：换了品种或脚本、删了图层、关了图，优化就停，结果连同存着的 K 线一起清掉。 */
export function followCharts(store: Charts) {
  if (charts === store) return
  charts = store
  store.subscribe(() => {
    if (charts !== store) return
    for (const [key, subject] of subjects) {
      const { job } = optimizeEntry(key)
      if (!job || onChart(job.run.chartId, job.run.layerId) === subject) continue
      subjects.delete(key)
      running.get(key)?.abort()
      running.delete(key)
      optimizeEntry(key).proof?.abort.abort()
      updateOptimize(key, { job: null, picked: null, proof: null })
    }
  })
}

/** 换了脚本或品种，「一共试过几组」从头数。 */
export const triedKey = (run: StrategyRun) => JSON.stringify([run.symbol, run.request?.source])

const timesOf = (request: BacktestRequest) => request.bars.map((bar) => bar.time)

const basisOf = (run: StrategyRun, request: BacktestRequest, riskFreePercent: number) => ({
  split: splitBar(request.bars.length),
  perYear: periodsPerYear(timesOf(request), run.benchmarkSymbol !== undefined),
  riskFreePercent,
  daily: run.cadence !== 'coarse',
})

/** 试跑几遍：线程最多 4 个，8 遍保证有线程跑到第二遍。头一遍带着刚起来的慢，2026-12-26 实测会估长几倍。 */
const PROBE_RUNS = 8

/** 拿现在这一组试跑，量出一组要多久。优化在跑时不试。 */
export async function probe(key: string, run: StrategyRun, probeKey: string, signal: AbortSignal) {
  const { request } = run
  if (!request || splitBar(request.bars.length) < 1 || optimizeEntry(key).job?.state === 'running') return
  let limit = 1
  let ms: number | null = null
  await research.optimize(
    request,
    Array.from({ length: PROBE_RUNS }, () => request.inputs),
    basisOf(run, request, 0),
    {
      start: (start) => (limit = start.limit),
      row: (row) => {
        if (!('error' in row)) ms = Math.min(ms ?? row.ms, row.ms)
      },
    },
    signal,
  )
  if (!signal.aborted && ms !== null)
    updateOptimize(key, { probe: { key: probeKey, ms, limit, bars: request.bars.length } })
}

/** 攒多久更新一次页面（起步值，待定）：一秒几次，进度看着是连着走的。 */
const FLUSH_MS = 150

export async function startOptimize(
  key: string,
  run: StrategyRun,
  axes: Axis[],
  grid: number[][],
  riskFree: number,
): Promise<void> {
  if (!run.request) return
  running.get(key)?.abort()
  const abort = new AbortController()
  running.set(key, abort)
  subjects.set(key, onChart(run.chartId, run.layerId))
  // 拷一份：从头到尾用开始那一刻的行情。
  const bars = run.request.bars.map((bar) => ({ ...bar }))
  const request = { ...run.request, bars }
  const same = (combo: readonly number[]) => combo.every((value, index) => value === request.inputs[index])
  const at = grid.findIndex(same)
  const combos = at < 0 ? [...grid, [...request.inputs]] : grid
  const basis = basisOf(run, request, riskFree)
  const tried = triedKey(run)
  const { used, proof } = optimizeEntry(key)
  proof?.abort.abort()
  const seen = used.key === tried ? used : { spans: [], checked: [] }
  updateOptimize(key, {
    picked: null,
    proof: null,
    used: { key: tried, checked: seen.checked, spans: [...seen.spans, { from: bars[0]!.time, to: bars.at(-1)!.time }] },
    job: {
      request,
      run,
      axes,
      combos,
      total: grid.length,
      baseline: at < 0 ? grid.length : at,
      split: basis.split,
      riskFree,
      startedAt: Date.now(),
      threads: 0,
      lastAt: 0,
      rows: [],
      state: 'running',
      finishedAt: null,
    },
  })
  // K 线少的时候一秒能回来几百组：攒一下再更新，页面不跟着每组重画。
  let waiting: OptimizeRow[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (waiting.length === 0) return
    const arrived = waiting
    waiting = []
    const { job, tried: before } = optimizeEntry(key)
    const fresh = arrived.filter((row) => row.index < grid.length).length
    updateOptimize(key, {
      job: job && { ...job, rows: [...job.rows, ...arrived], lastAt: Date.now() },
      tried: { key: tried, count: (before.key === tried ? before.count : 0) + fresh },
    })
  }
  abort.signal.addEventListener('abort', flush, { once: true })
  const reply = await research.optimize(
    request,
    combos,
    basis,
    {
      start: ({ threads }) => updateJob(key, { threads, startedAt: Date.now() }),
      row: (row) => {
        if (abort.signal.aborted) return
        waiting.push(row)
        timer ??= setTimeout(flush, FLUSH_MS)
      },
    },
    abort.signal,
  )
  if (abort.signal.aborted) return
  flush()
  running.delete(key)
  // 真跑过一次就按实测的算。
  const { job, probe: tested } = optimizeEntry(key)
  if (reply.ok && job && tested) {
    const each = (Date.now() - job.startedAt) / combos.length
    const ms = each * Math.min(tested.limit, combos.length)
    updateOptimize(key, { probe: { ...tested, ms, bars: request.bars.length } })
  }
  updateJob(key, {
    finishedAt: Date.now(),
    state: reply.ok ? 'done' : { error: reply.reason === 'absent' ? '' : reply.message },
  })
}

/** 取消：连接断开，服务那头的线程立刻结束；已经跑完的那些组留着。 */
export function cancelOptimize(key: string) {
  running.get(key)?.abort()
  running.delete(key)
  updateJob(key, { state: 'cancelled', finishedAt: Date.now() })
}

/** 图上现在的样子跟这份结果开始时哪里不一样。settings：周期、成交设置、成本、离场规则、A 股约束、复权、无风险利率与不能调范围的参数；bars：行情段。 */
export function drift(
  job: OptimizeJob,
  run: StrategyRun,
  now: { inputs: readonly { index: number }[]; riskFree: number },
): { settings: boolean; bars: boolean } {
  if (!run.request) return { settings: true, bars: false }
  const { request } = run
  const numeric = new Set(now.inputs.map((input) => input.index))
  const spacing = (times: readonly number[]) =>
    Math.min(...times.slice(1, 20).map((time, index) => time - times[index]!))
  const terms = (
    of: StrategyRun,
    { strategy, funding, exits, ashare, tickSize, inputs, bars }: BacktestRequest,
    rate: number,
  ) =>
    JSON.stringify([
      strategy,
      funding?.length,
      exits,
      ashare && { ...ashare, limitSchedule: null },
      tickSize,
      inputs.filter((_, index) => !numeric.has(index)),
      spacing(bars.slice(0, 20).map((bar) => bar.time)),
      of.basis?.adjust,
      rate,
    ])
  const span = ({ bars }: BacktestRequest) => `${bars.length}:${bars[0]?.time}:${bars.at(-1)?.time}`
  return {
    settings: terms(job.run, job.request, job.riskFree) !== terms(run, request, now.riskFree),
    bars: span(job.request) !== span(request),
  }
}

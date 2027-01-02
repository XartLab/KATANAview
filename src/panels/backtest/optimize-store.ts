// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import { splitBar } from '@katanaview/market/backtest-stats'
import type { PineInput } from '@katanaview/pine-wasm'
import { useSyncExternalStore } from 'react'
import { optimizePine } from '../../analysis/pine/optimize'
import type { PineMarket } from '../../analysis/pine/security'
import type { PineScriptRun } from '../../analysis/pine/study'
import { research, type BacktestRequest, type OptimizeRow } from '../../connections/sources/research'
import { uiNow } from '../../time/ui-clock'
import type { PanelHost } from '../kit/host'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { periodsPerYear } from './analysis-model'
import {
  pineComboInputs,
  pineCurrentInputs,
  type Axis,
  type GoodRow,
  type Objective,
  type Range,
} from './optimize-model'
import { frameOf, spanOf, type Proof, type UsedSpans } from './proof-model'

// 参数优化的运行状态（#1105，决策记录 0065；#3987 支持 Pine 策略）：按图上的策略图层各存一份，切页签、应用参数后结果还在；
// 是窗口里的运行状态，不存档。一次优化从头到尾用开始那一刻的行情与设置（快照），中途来了新 K 线也不换，每组才可比。

type PineOptimizeJob = {
  script: PineScriptRun & { schema: readonly PineInput[]; rawSource?: string }
  bars: readonly Bar[]
  market?: PineMarket
}

export type OptimizeJob = {
  /** 开始那一刻的回测请求；benchmark 留着，看完整报告时用。Pine 路径没有，改用 pine。 */
  request?: BacktestRequest
  /** 开始那一刻的 Pine 脚本与行情快照；脚本策略路径没有，改用 request。 */
  pine?: PineOptimizeJob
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
  /**
   * 有的组资金费历史不够长，整批都没算，原来的历史留在这里。from 是从哪里起没算：
   * start 是样本内就缺，request 里也去掉；split 是只有样本外缺，样本内照算，排名不受后面的历史影响。
   */
  dropped?: { funding: BacktestRequest['funding']; from: 'start' | 'split' }
}

/** 整段那一列是按什么跑的（仅脚本策略）：看完整报告、换段再验都从它出发。 */
export const wholeRequest = ({ request, dropped }: OptimizeJob): BacktestRequest => {
  const { funding: _funding, ...plain } = request!
  return dropped ? plain : request!
}

/** 这次优化用的 K 线快照。 */
export const jobBars = (job: OptimizeJob): readonly Bar[] => job.request?.bars ?? job.pine?.bars ?? []
/** 策略现在跑的那段 K 线。 */
export const runBars = (run: StrategyRun): readonly Bar[] => run.request?.bars ?? run.pineMarket?.bars ?? []
/** 策略用来匹配优化结果与计数的源码键（不随成本改写变）。 */
export const runSource = (run: StrategyRun): string | undefined =>
  run.request?.source ?? run.pineScript?.rawSource ?? run.pineScript?.source
/** 这次优化开始时的源码键。 */
export const jobSource = (job: OptimizeJob): string | undefined =>
  job.request?.source ?? job.pine?.script.rawSource ?? job.pine?.script.source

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
}

const EMPTY: OptimizeEntry = {
  ranges: {},
  objective: 'profit',
  job: null,
  probe: null,
  tried: { key: '', count: 0 },
  picked: null,
  proof: null,
}

let entries: ReadonlyMap<string, OptimizeEntry> = new Map()
const listeners = new Set<() => void>()
const running = new Map<string, AbortController>()
export const optimizeEntry = (key: string): OptimizeEntry => entries.get(key) ?? EMPTY

const emit = () => {
  for (const listener of listeners) listener()
}
export function updateOptimize(key: string, change: Partial<OptimizeEntry>) {
  entries = new Map(entries).set(key, { ...optimizeEntry(key), ...change })
  emit()
}

/** 打开窗口以来，每份策略在每个品种上挑参数用过、验过哪几段（键是 triedKey）。换周期、换品种、删图层都不清。 */
const usedBy = new Map<string, UsedSpans>()
const NOTHING: UsedSpans = { spans: [], checked: [] }
export const usedSpans = (run: StrategyRun): UsedSpans => usedBy.get(triedKey(run)) ?? NOTHING
export function recordUsed(run: StrategyRun, change: Partial<UsedSpans>) {
  const { spans, checked } = usedSpans(run)
  usedBy.set(triedKey(run), {
    spans: [...spans, ...(change.spans ?? [])],
    checked: [...checked, ...(change.checked ?? [])],
  })
  emit()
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

export function useUsedSpans(run: StrategyRun): UsedSpans {
  const read = () => usedSpans(run)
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
export const triedKey = (run: StrategyRun) => JSON.stringify([run.symbol, runSource(run)])

const timesOf = (bars: readonly Bar[]) => bars.map((bar) => bar.time)

export const basisOf = (
  run: Pick<StrategyRun, 'calendar' | 'cadence'>,
  source: { bars: readonly Bar[] },
  riskFreePercent: number,
) => ({
  split: splitBar(source.bars.length),
  // 样本内只看它自己最后那根在哪一年，不看后面的。
  perYear: {
    inSample: periodsPerYear(run.calendar, source.bars[splitBar(source.bars.length) - 1]!.time),
    whole: periodsPerYear(run.calendar, source.bars.at(-1)!.time),
  },
  riskFreePercent,
  daily: run.cadence !== 'coarse',
})

/** 试跑几遍：线程最多 4 个，8 遍保证有线程跑到第二遍。头一遍带着刚起来的慢，2026-12-26 实测会估长几倍。 */
const PROBE_RUNS = 8

/** 拿现在这一组试跑，量出一组要多久。优化在跑时不试。 */
export async function probe(key: string, run: StrategyRun, probeKey: string, signal: AbortSignal) {
  if (optimizeEntry(key).job?.state === 'running') return
  let limit = 1
  let ms: number | null = null
  if (run.origin === 'pine' && run.pineScript && run.pineMarket) {
    const { bars } = run.pineMarket
    if (splitBar(bars.length) < 1) return
    await optimizePine(
      {
        source: run.pineScript.source,
        bars,
        intervalMs: run.pineScript.intervalMs,
        tick: run.pineScript.tick,
        market: run.pineRun?.market,
        baseInputs: run.pineScript.inputs,
      },
      Array.from({ length: PROBE_RUNS }, () => run.pineScript!.inputs),
      basisOf(run, { bars }, 0),
      {
        start: (start) => (limit = start.limit),
        row: (row) => {
          if (!('error' in row)) ms = Math.min(ms ?? row.ms, row.ms)
        },
      },
      signal,
    )
    if (!signal.aborted && ms !== null) updateOptimize(key, { probe: { key: probeKey, ms, limit, bars: bars.length } })
    return
  }
  const { request } = run
  if (!request || splitBar(request.bars.length) < 1) return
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
  if (run.origin === 'pine' && run.pineScript && run.pineMarket) {
    await startPineOptimize(key, run, run.pineScript, run.pineMarket.bars, axes, grid, riskFree)
    return
  }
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
  const { proof, tried: past } = optimizeEntry(key)
  const triedBefore = past.key === tried ? past.count : 0
  proof?.abort.abort()
  recordUsed(run, { spans: [spanOf(timesOf(request.bars), frameOf(run))] })
  updateOptimize(key, {
    picked: null,
    proof: null,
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
    const { job } = optimizeEntry(key)
    if (!job) return
    const rows = [...job.rows, ...arrived]
    updateOptimize(key, {
      job: { ...job, rows, lastAt: Date.now() },
      tried: { key: tried, count: triedBefore + rows.filter((row) => row.index < grid.length).length },
    })
  }
  abort.signal.addEventListener('abort', flush, { once: true })
  type Short = NonNullable<GoodRow['fundingShort']>
  const batch = async (
    asked: BacktestRequest,
    wholeFunding = true,
  ): Promise<Awaited<ReturnType<typeof research.optimize>> | Short> => {
    const once = new AbortController()
    let short: Short | null = null
    const reply = await research.optimize(
      asked,
      combos,
      { ...basis, wholeFunding },
      {
        start: ({ threads }) => updateJob(key, { threads, startedAt: Date.now() }),
        row: (row) => {
          if (abort.signal.aborted || short) return
          if ('fundingShort' in row && row.fundingShort && asked.funding) {
            short = row.fundingShort
            once.abort()
            return
          }
          waiting.push(row)
          timer ??= setTimeout(flush, FLUSH_MS)
        },
      },
      AbortSignal.any([abort.signal, once.signal]),
    )
    return short ?? reply
  }
  // 有的组历史够、有的不够，一半扣了资金费一半没扣，就没法比：那一段整批去掉重来。样本外缺的只去掉样本外和整段的。
  const again = (funding: BacktestRequest['funding'], asked: BacktestRequest, from: 'start' | 'split') => {
    clearTimeout(timer)
    timer = undefined
    waiting = []
    updateJob(key, { request: asked, dropped: { funding, from }, rows: [] })
    return batch(asked, from === 'start')
  }
  const { funding, ...plain } = request
  let reply = await batch(request)
  if (reply === 'whole' && !abort.signal.aborted) reply = await again(funding, request, 'split')
  if (reply === 'inSample' && !abort.signal.aborted) reply = await again(funding, plain, 'start')
  if (reply === 'inSample' || reply === 'whole') return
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

async function startPineOptimize(
  key: string,
  run: StrategyRun,
  pineScript: NonNullable<StrategyRun['pineScript']>,
  sourceBars: readonly Bar[],
  axes: Axis[],
  grid: number[][],
  riskFree: number,
): Promise<void> {
  running.get(key)?.abort()
  const abort = new AbortController()
  running.set(key, abort)
  subjects.set(key, onChart(run.chartId, run.layerId))
  const bars = sourceBars.map((bar) => ({ ...bar }))
  const script = { ...pineScript, inputs: { ...pineScript.inputs } }
  const current = pineCurrentInputs(script.schema, script.inputs)
  const same = (combo: readonly number[]) => combo.every((value, index) => value === current[index])
  const at = grid.findIndex(same)
  const combos = at < 0 ? [...grid, [...current]] : grid
  const basis = basisOf(run, { bars }, riskFree)
  const tried = triedKey(run)
  const { proof, tried: past } = optimizeEntry(key)
  const triedBefore = past.key === tried ? past.count : 0
  proof?.abort.abort()
  recordUsed(run, { spans: [spanOf(timesOf(bars), frameOf(run))] })
  updateOptimize(key, {
    picked: null,
    proof: null,
    job: {
      pine: { script, bars, market: run.pineRun?.market },
      run,
      axes,
      combos,
      total: grid.length,
      baseline: at < 0 ? grid.length : at,
      split: basis.split,
      riskFree,
      startedAt: uiNow(),
      threads: 0,
      lastAt: 0,
      rows: [],
      state: 'running',
      finishedAt: null,
    },
  })
  let waiting: OptimizeRow[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    if (waiting.length === 0) return
    const arrived = waiting
    waiting = []
    const { job } = optimizeEntry(key)
    if (!job) return
    const rows = [...job.rows, ...arrived]
    updateOptimize(key, {
      job: { ...job, rows, lastAt: uiNow() },
      tried: { key: tried, count: triedBefore + rows.filter((row) => row.index < grid.length).length },
    })
  }
  abort.signal.addEventListener('abort', flush, { once: true })
  const inputsList = combos.map((combo) => pineComboInputs(script.schema, script.inputs, combo))
  const reply = await optimizePine(
    {
      source: script.source,
      bars,
      intervalMs: script.intervalMs,
      tick: script.tick,
      market: run.pineRun?.market,
      baseInputs: script.inputs,
    },
    inputsList,
    basis,
    {
      start: ({ threads }) => updateJob(key, { threads, startedAt: uiNow() }),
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
  const { job, probe: tested } = optimizeEntry(key)
  if (reply.ok && job && tested) {
    const each = (uiNow() - job.startedAt) / combos.length
    const ms = each * Math.min(tested.limit, combos.length)
    updateOptimize(key, { probe: { ...tested, ms, bars: bars.length } })
  }
  updateJob(key, {
    finishedAt: uiNow(),
    state: reply.ok ? 'done' : { error: reply.message },
  })
}

/** 取消：连接断开，服务那头的线程或浏览器 Worker 立刻结束；已经跑完的那些组留着。 */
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
  const numeric = new Set(now.inputs.map((input) => input.index))
  const spacing = (times: readonly number[]) =>
    Math.min(...times.slice(1, 20).map((time, index) => time - times[index]!))
  const barSpan = (bars: readonly Bar[]) => `${bars.length}:${bars[0]?.time}:${bars.at(-1)?.time}`
  if (job.pine) {
    if (!run.pineScript || !run.pineMarket) return { settings: true, bars: false }
    const fixedInputs = (script: NonNullable<StrategyRun['pineScript']>) =>
      script.schema.map((input, index) => (numeric.has(index) ? null : (script.inputs[input.id] ?? input.default)))
    const pineTerms = (
      of: StrategyRun,
      script: NonNullable<StrategyRun['pineScript']>,
      bars: readonly Bar[],
      rate: number,
    ) =>
      JSON.stringify([
        script.source,
        script.tick,
        script.intervalMs,
        fixedInputs(script),
        spacing(bars.slice(0, 20).map((bar) => bar.time)),
        of.basis?.adjust,
        rate,
      ])
    return {
      settings:
        pineTerms(job.run, job.pine.script, job.pine.bars, job.riskFree) !==
        pineTerms(run, run.pineScript, run.pineMarket.bars, now.riskFree),
      bars: barSpan(job.pine.bars) !== barSpan(run.pineMarket.bars),
    }
  }
  if (!run.request || !job.request) return { settings: true, bars: false }
  const { request } = run
  const terms = (
    of: StrategyRun,
    funding: BacktestRequest['funding'],
    { strategy, exits, ashare, tickSize, inputs, bars }: BacktestRequest,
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
  return {
    settings:
      terms(job.run, job.dropped?.funding ?? job.request.funding, job.request, job.riskFree) !==
      terms(run, request.funding, request, now.riskFree),
    bars: barSpan(job.request.bars) !== barSpan(request.bars),
  }
}

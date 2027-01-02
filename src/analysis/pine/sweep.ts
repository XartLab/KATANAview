// SPDX-License-Identifier: AGPL-3.0-only
import { serviceLink } from '../../connections/sources/service-sources'
import { attachWorkerLogging } from '../../logging/global'
import type { PineInputs } from './knobs'
import type { FromPine, SweepCell, ToPine } from './protocol'

// 同一份策略换着参数跑很多遍：
// 1. 连上本机服务且原生 Rust 引擎就绪时，经 POST /research/pine-sweep 流式取回每格（原生多线程 CPU）；
// 2. 本机服务不可用、未编原生模块或半路断连时，透明回退浏览器 Pine Worker 池（仅补算未送达的格），不丢进度、不改上层接口、界面不弹提示。

export type SweepJob = { source: string; inputs: PineInputs }
type Market = { bars: Float64Array; intervalMs: number; tick: number }

/** 留一半核给图表和行情。 */
const workerCount = () => Math.max(2, Math.min(8, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 4) / 2)))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function parseSweepCell(value: unknown): SweepCell | null | undefined {
  if (value === null) return null
  if (!isRecord(value)) return undefined
  const { net, trades, drawdown } = value
  if (!isNum(net) || !isNum(trades) || !isNum(drawdown)) return undefined
  return { net, trades, drawdown }
}

/** 响应体按 NDJSON 行切开；半路停止时主动取消读取以触发服务端中止。 */
async function* readLines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const lines = rest.split('\n')
      rest = lines.pop() ?? ''
      yield* lines
      if (done) break
    }
    if (rest) yield rest
  } finally {
    void reader.cancel().catch(() => {})
  }
}

/** 浏览器 WASM Worker 池回退实现：几个 Worker 各领各的，跟图上那个 Pine Worker 分开，不占它的队。 */
function sweepInWorkers(
  market: Market,
  jobs: readonly SweepJob[],
  order: readonly number[],
  onCell: (index: number, cell: SweepCell | null) => void,
  onDone: () => void,
): () => void {
  const workers = new Set<Worker>()
  let next = 0
  let left = order.length
  const stop = () => {
    for (const worker of workers) worker.terminate()
    workers.clear()
  }
  const settle = (index: number, cell: SweepCell | null) => {
    onCell(index, cell)
    left--
    if (left > 0) return
    stop()
    onDone()
  }
  const hire = () => {
    const worker = new Worker(new URL('../../pine-worker.ts', import.meta.url), { type: 'module' })
    attachWorkerLogging(worker, 'pine')
    workers.add(worker)
    let current = -1
    const give = () => {
      const index = order[next++]
      if (index === undefined) {
        worker.terminate()
        workers.delete(worker)
        return
      }
      current = index
      const job = jobs[index]
      if (!job) {
        settle(index, null)
        if (workers.has(worker)) give()
        return
      }
      worker.postMessage({ type: 'sweep', id: index, ...job } satisfies ToPine)
    }
    worker.onmessage = ({ data }: MessageEvent<FromPine>) => {
      if (data.type !== 'swept' && data.type !== 'error') return
      settle(data.id, data.type === 'swept' ? data.cell : null)
      if (workers.has(worker)) give()
    }
    worker.onerror = () => {
      worker.terminate()
      workers.delete(worker)
      settle(current, null)
      if (left > 0 && next < order.length) hire()
    }
    worker.postMessage({ type: 'sweepBars', ...market } satisfies ToPine)
    give()
  }
  if (left === 0) onDone()
  else for (let count = Math.min(workerCount(), left); count > 0; count--) hire()
  return stop
}

/** 打包去重源码与紧凑作业表，避免万组同源码参数在 JSON 里重复拷贝脚本正文。 */
function packSweepPayload(market: Market, jobs: readonly SweepJob[], order: readonly number[]) {
  const sourceIds = new Map<string, number>()
  const sources: string[] = []
  const compactJobs = jobs.map((job) => {
    let sourceIndex = sourceIds.get(job.source)
    if (sourceIndex === undefined) {
      sourceIndex = sources.length
      sourceIds.set(job.source, sourceIndex)
      sources.push(job.source)
    }
    return { sourceIndex, inputs: job.inputs }
  })
  return {
    bars: Array.from(market.bars),
    intervalMs: market.intervalMs,
    tick: market.tick,
    sources,
    jobs: compactJobs,
    order,
  }
}

/** order 是先算哪些（jobs 的下标）。一组算不出来交 null，不挡别的。返回停下的函数。 */
export function sweepPine(
  market: Market,
  jobs: readonly SweepJob[],
  order: readonly number[],
  onCell: (index: number, cell: SweepCell | null) => void,
  onDone: () => void,
): () => void {
  if (order.length === 0) {
    onDone()
    return () => {}
  }

  const endpoint = serviceLink.endpoint()
  if (!endpoint) return sweepInWorkers(market, jobs, order, onCell, onDone)

  let stopped = false
  let stopWorkers: (() => void) | null = null
  const controller = new AbortController()
  const delivered = new Set<number>()

  const deliver = (index: number, cell: SweepCell | null) => {
    if (stopped || delivered.has(index)) return
    delivered.add(index)
    onCell(index, cell)
  }

  const fallback = () => {
    if (stopped) return
    const remaining = order.filter((index) => !delivered.has(index))
    if (remaining.length === 0) {
      onDone()
      return
    }
    stopWorkers = sweepInWorkers(market, jobs, remaining, deliver, () => {
      if (!stopped) onDone()
    })
  }

  void (async () => {
    try {
      const response = await fetch(`${endpoint.url}/research/pine-sweep`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(packSweepPayload(market, jobs, order)),
        signal: controller.signal,
      })
      if (!response.ok || !response.body) {
        fallback()
        return
      }
      for await (const line of readLines(response.body)) {
        if (stopped) return
        if (!line) continue
        const event: unknown = await new Response(line).json()
        if (!isRecord(event)) {
          fallback()
          return
        }
        if (event.type === 'done') {
          if (!stopped) onDone()
          return
        }
        if (event.type === 'cells' && Array.isArray(event.items)) {
          for (const item of event.items) {
            if (!isRecord(item) || !Number.isInteger(item.index)) {
              fallback()
              return
            }
            const cell = parseSweepCell(item.cell)
            if (cell === undefined) {
              fallback()
              return
            }
            deliver(item.index as number, cell)
          }
          continue
        }
        if (event.type === 'cell' && Number.isInteger(event.index)) {
          const cell = parseSweepCell(event.cell)
          if (cell === undefined) {
            fallback()
            return
          }
          deliver(event.index as number, cell)
        }
      }
      fallback()
    } catch {
      fallback()
    }
  })()

  return () => {
    stopped = true
    controller.abort()
    stopWorkers?.()
    stopWorkers = null
  }
}

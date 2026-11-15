// SPDX-License-Identifier: AGPL-3.0-only
// 一个运行器（清单里 contributes.runners 的一项）在服务里的样子（#2059）：
// 装载时起一次进程列 tool、登记数据集；之后每次取数是一个「任务」：排队（并发上限 concurrency）→ 起一个进程 → 调 tool（进度事件、取消、超时）→ 关进程。
// - 同一份请求（缓存键相同）正在跑就共用那个任务；全部等它的人都放弃了，才真的取消。人按「取消」是直接取消。
// - 数据集状态：计算中 / 完成于 … / 失败：原因。每次变化发一条事件，进度也是事件，按到达的次序发。
// - 崩了、超时、被杀：这个任务失败、数据集状态写原因；服务与别的数据集不受影响，下一次取数重新起进程（恢复）。
// 为什么不用 tasks/（定时的 Agent 运行）：它的运行是模型流，形状不同；这里只借它「起步值待定 + 测量票」的写法。

import { randomUUID } from 'node:crypto'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire'
import { createResultCache } from './cache.ts'
import { RunnerError, reasonOf } from './errors.ts'
import type { RunnerEntry } from './manifest.ts'
import { runnerCwd } from './manifest.ts'
import { openSession, type Progress } from './process.ts'
import { datasetsOf, tableOf, type RunnerDataset } from './table.ts'

export type DatasetStatus =
  | { state: 'idle' }
  | { state: 'running'; since: number; progress?: Progress }
  | { state: 'done'; asOf: number; availableAt: number; completedAt: number; cached: boolean }
  | { state: 'failed'; reason: { code: string; text: string }; at: number }

export type RunnerEvent =
  | { type: 'status'; runner: string; dataset: string; status: DatasetStatus }
  | { type: 'progress'; runner: string; dataset: string; job: string; progress: Progress }

export type JobHandle = {
  id: string
  dataset: string
  result: Promise<DatasetTable>
  /** 放弃：别人还在等同一个任务时只是少一个等的人；传 force 是人按了「取消」，任务直接停。 */
  cancel(force?: boolean): void
}

export type RunnerContext = {
  packId: string
  packDir: string
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export type Runner = {
  readonly id: string
  readonly entry: RunnerEntry
  /** 装载时列出的数据集；起不来时是空，failure 写原因。 */
  datasets(): readonly DatasetSpec[]
  failure(): RunnerError | null
  status(dataset: string): DatasetStatus
  submit(dataset: string, params: Record<string, unknown>): JobHandle
  /** 取消一个正在跑或在排队的任务（人按的）；没有这个任务返回 false。 */
  cancel(job: string): boolean
  watch(listener: (event: RunnerEvent) => void): () => void
  /** 卸载：取消全部任务、等进程都退出。 */
  close(): Promise<void>
}

type Job = {
  id: string
  dataset: string
  key: string | null
  abort: AbortController
  waiters: number
  result: Promise<DatasetTable>
}

/** 装载：起进程列 tool 登记数据集。起不来不抛，runner.failure() 写原因（一个扩展坏了不拦别的扩展）。 */
export async function createRunner(entry: RunnerEntry, ctx: RunnerContext): Promise<Runner> {
  const now = ctx.now ?? Date.now
  const cwd = runnerCwd(ctx.packDir, entry)
  const cache = createResultCache()
  const listeners = new Set<(event: RunnerEvent) => void>()
  const statuses = new Map<string, DatasetStatus>()
  const running = new Map<string, Set<string>>()
  const jobs = new Map<string, Job>()
  const inflight = new Map<string, Job>()
  const queue: Array<() => void> = []
  let active = 0
  let closed = false
  let datasets: RunnerDataset[] = []
  let failure: RunnerError | null = null

  const emit = (event: RunnerEvent) => {
    for (const listener of listeners) {
      try {
        listener(event)
      } catch (error) {
        ctx.log?.('runner listener failed', error)
      }
    }
  }
  const setStatus = (dataset: string, status: DatasetStatus) => {
    statuses.set(dataset, status)
    emit({ type: 'status', runner: entry.id, dataset, status })
  }

  try {
    const probe = await openSession({ entry, cwd, startTimeoutMs: entry.timeoutMs })
    try {
      datasets = datasetsOf(entry.id, await probe.listTools(entry.timeoutMs))
    } finally {
      await probe.close()
    }
    for (const { spec } of datasets) statuses.set(spec.id, { state: 'idle' })
  } catch (error) {
    failure = error instanceof RunnerError ? error : new RunnerError('start_failed', String(error))
    ctx.log?.(`runner ${entry.id} could not be loaded`, failure)
  }

  /** 排一个并发位；排队时被放弃就退出队列。 */
  const acquire = (signal: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new RunnerError('cancelled', 'Cancelled'))
      const grant = () => {
        signal.removeEventListener('abort', leave)
        active += 1
        resolve()
      }
      const leave = () => {
        const at = queue.indexOf(grant)
        if (at >= 0) queue.splice(at, 1)
        reject(new RunnerError('cancelled', 'Cancelled'))
      }
      signal.addEventListener('abort', leave, { once: true })
      if (active < entry.concurrency) grant()
      else queue.push(grant)
    })
  const release = () => {
    active -= 1
    queue.shift()?.()
  }

  async function execute(
    job: Pick<Job, 'id' | 'abort'>,
    dataset: RunnerDataset,
    params: Record<string, unknown>,
  ): Promise<DatasetTable> {
    await acquire(job.abort.signal)
    try {
      const session = await openSession({ entry, cwd, startTimeoutMs: entry.timeoutMs, signal: job.abort.signal })
      try {
        const reply = await session.callTool(dataset.tool, params, {
          signal: job.abort.signal,
          timeoutMs: entry.timeoutMs,
          onProgress: (progress) => {
            const status = statuses.get(dataset.spec.id)
            if (status?.state === 'running') statuses.set(dataset.spec.id, { ...status, progress })
            emit({ type: 'progress', runner: entry.id, dataset: dataset.spec.id, job: job.id, progress })
          },
        })
        const table = tableOf(entry.id, dataset.spec, reply)
        await session.close()
        return table
      } catch (error) {
        await session.terminate()
        throw error
      }
    } finally {
      release()
    }
  }

  function finish(job: Job, dataset: string, outcome: DatasetTable | RunnerError) {
    jobs.delete(job.id)
    if (job.key !== null) inflight.delete(job.key)
    const others = running.get(dataset)
    others?.delete(job.id)
    if (others && others.size > 0) return
    if (outcome instanceof RunnerError) setStatus(dataset, { state: 'failed', reason: reasonOf(outcome), at: now() })
    else
      setStatus(dataset, {
        state: 'done',
        asOf: outcome.asOf,
        availableAt: outcome.availableAt,
        completedAt: now(),
        cached: false,
      })
  }

  function submit(datasetId: string, params: Record<string, unknown>): JobHandle {
    const id = randomUUID()
    const handle = (job: Job): JobHandle => ({
      id: job.id,
      dataset: datasetId,
      result: job.result,
      cancel(force = false) {
        job.waiters -= 1
        if (force || job.waiters <= 0) job.abort.abort(new RunnerError('cancelled', 'Cancelled'))
      },
    })
    const rejected = (error: RunnerError): JobHandle => {
      const result = Promise.reject(error)
      result.catch(() => {})
      return { id, dataset: datasetId, result, cancel: () => {} }
    }
    if (closed) return rejected(new RunnerError('closed', `Runner ${entry.id} is closed`))
    if (failure) return rejected(failure)
    const dataset = datasets.find((one) => one.spec.id === datasetId)
    if (!dataset) return rejected(new RunnerError('bad_result', `Runner ${entry.id} has no dataset ${datasetId}`))

    const key = cache.keyOf(ctx.packId, entry, datasetId, params)
    if (key !== null) {
      const hit = cache.get(key, now())
      if (hit) {
        setStatus(datasetId, {
          state: 'done',
          asOf: hit.asOf,
          availableAt: hit.availableAt,
          completedAt: now(),
          cached: true,
        })
        return { id, dataset: datasetId, result: Promise.resolve(hit), cancel: () => {} }
      }
      const shared = inflight.get(key)
      if (shared) {
        shared.waiters += 1
        return handle(shared)
      }
    }

    const base = { id, dataset: datasetId, key, abort: new AbortController() }
    const set = running.get(datasetId) ?? new Set<string>()
    set.add(id)
    running.set(datasetId, set)
    setStatus(datasetId, { state: 'running', since: now() })
    // execute 与下面的回调都在这一段同步代码之后才跑，所以能引用后面才赋值的 job。
    const result = execute(base, dataset, params).then(
      (table) => {
        if (key !== null && entry.cacheKey) cache.put(key, table, params, now(), entry.cacheKey.ttlMs)
        finish(job, datasetId, table)
        return table
      },
      (error: unknown) => {
        const failed = error instanceof RunnerError ? error : new RunnerError('crashed', String(error))
        finish(job, datasetId, failed)
        throw failed
      },
    )
    // 没人等结果的任务（只是被取消）不要变成未处理的拒绝。
    result.catch(() => {})
    const job: Job = { ...base, waiters: 1, result }
    jobs.set(id, job)
    if (key !== null) inflight.set(key, job)
    return handle(job)
  }

  return {
    id: entry.id,
    entry,
    datasets: () => datasets.map((one) => one.spec),
    failure: () => failure,
    status: (dataset) => statuses.get(dataset) ?? { state: 'idle' },
    submit,
    cancel(id) {
      const job = jobs.get(id)
      if (!job) return false
      job.abort.abort(new RunnerError('cancelled', 'Cancelled'))
      return true
    },
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async close() {
      closed = true
      const pending = [...jobs.values()]
      for (const job of pending) job.abort.abort(new RunnerError('closed', `Runner ${entry.id} is closed`))
      await Promise.allSettled(pending.map((job) => job.result))
    },
  }
}

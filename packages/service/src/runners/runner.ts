// SPDX-License-Identifier: AGPL-3.0-only
// 一个运行器（清单里 contributes.runners 的一项）在服务里的样子（#2059）：
// 装载时起一次进程列 tool、登记数据集；之后每次取数是一个「任务」：排队（并发上限 concurrency）→ 起一个进程 → 调 tool（进度事件、取消、超时）→ 关进程。
// - 同一份请求（缓存键相同）正在跑就共用那个任务；全部等它的人都放弃了，才真的取消。人按「取消」是直接取消。
// - 数据集状态：计算中 / 完成于 … / 失败：原因。每次变化发一条事件，进度也是事件，按到达的次序发。
// - 崩了、超时、被杀：这个任务失败、数据集状态写原因；服务与别的数据集不受影响，下一次取数重新起进程（恢复）。
// 为什么不用 tasks/（定时的 Agent 运行）：它的运行是模型流，形状不同；这里只借它「起步值待定 + 测量票」的写法。

import { randomUUID } from 'node:crypto'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import { createResultCache } from './cache.ts'
import { RunnerError, reasonOf } from './errors.ts'
import type { RunnerEntry } from './manifest.ts'
import { runnerCwd } from './manifest.ts'
import { openSession, type Progress } from './process.ts'
import { datasetsOf, tableOf, type RunnerDataset } from './table.ts'

/** 进度事件每个数据集最多多久发一条（毫秒）：合并，只发最新一条，防运行器一秒发几千条把事件循环占满（独立审第 6 条）；4 Hz 是主会话建议的起步值（待定，#2063，没有实测）。 */
export const PROGRESS_INTERVAL_MS = 250
/** 进度里的文字最多留多少字符：起步值（待定，#2063）。 */
const PROGRESS_MESSAGE_CHARS = 200
/** 装载时起不来，下一次取数时重试启动：最多几次、第一次退避多久（毫秒，之后每次翻倍）：起步值（待定，#2063，没有实测）。 */
export const START_ATTEMPTS = 3
export const START_BACKOFF_MS = 200

export type DatasetStatus =
  | { state: 'idle' }
  | { state: 'running'; since: number; progress?: Progress }
  | { state: 'done'; asOf: number; availableAt: number; completedAt: number; cached: boolean }
  | { state: 'failed'; reason: { code: string; text: string }; at: number }

export type RunnerEvent =
  | { type: 'loaded'; runner: string }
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

  /** 起一个进程列 tool、登记数据集、核对缓存键里写的参数名；成功清掉 failure，失败写 failure（不抛）。 */
  async function discover(): Promise<void> {
    try {
      const probe = await openSession({ entry, cwd, startTimeoutMs: entry.timeoutMs })
      let found: RunnerDataset[]
      try {
        found = datasetsOf(entry.id, ctx.packId, await probe.listTools(entry.timeoutMs))
      } finally {
        await probe.close()
      }
      // 缓存键里写的参数名必须是 tool 真有的参数：写错了就是少命中或错命中，装载时报出来（独立审第 10 条）。
      const known = new Set(
        found.flatMap((one) => Object.keys((one.spec.params.properties as object | undefined) ?? {})),
      )
      const named = [entry.cacheKey?.entity, ...(entry.cacheKey?.ignore ?? [])].filter((name) => name !== undefined)
      const unknown = named.find((name) => name !== 'asOf' && !known.has(name))
      if (unknown !== undefined)
        throw new RunnerError('bad_result', `Runner ${entry.id}: cacheKey names a parameter no tool has: ${unknown}`)
      datasets = found
      failure = null
      for (const { spec } of datasets) if (!statuses.has(spec.id)) statuses.set(spec.id, { state: 'idle' })
      emit({ type: 'loaded', runner: entry.id })
    } catch (error) {
      failure = error instanceof RunnerError ? error : new RunnerError('start_failed', String(error))
      ctx.log?.(`runner ${entry.id} could not be loaded`, failure)
    }
  }
  await discover()

  /** 只有起不来、崩溃、超时这类可能是一时的才重试；回复不合约定、取数出错这类每次都一样，重试只会白等。 */
  const retryable = (error: RunnerError) =>
    error.code === 'start_failed' || error.code === 'crashed' || error.code === 'timeout'

  /** 装载时没起来：取数时重试启动（退避），Python 第一次 import 慢、装载时恰好超时这类不是永久失败（独立审第 8 条）。同时来的取数共用一次重试。 */
  let recovering: Promise<void> | null = null
  function recover(signal: AbortSignal): Promise<void> {
    recovering ??= (async () => {
      for (
        let attempt = 0;
        attempt < START_ATTEMPTS && failure && retryable(failure) && !closed && !signal.aborted;
        attempt += 1
      ) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, START_BACKOFF_MS * 2 ** (attempt - 1)))
        await discover()
      }
    })().finally(() => {
      recovering = null
    })
    return recovering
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
    datasetId: string,
    params: Record<string, unknown>,
  ): Promise<DatasetTable> {
    await acquire(job.abort.signal)
    // 进度合并：每个任务最多每 PROGRESS_INTERVAL_MS 发一条，发最新的那条；任务结束时没发的丢掉（紧接着就是状态事件）。
    let lastEmit = Number.NEGATIVE_INFINITY
    let latest: Progress | null = null
    let timer: NodeJS.Timeout | undefined
    const emitProgress = () => {
      timer = undefined
      if (latest === null || job.abort.signal.aborted) return
      lastEmit = Date.now()
      const progress = latest
      latest = null
      const status = statuses.get(datasetId)
      if (status?.state === 'running') statuses.set(datasetId, { ...status, progress })
      emit({ type: 'progress', runner: entry.id, dataset: datasetId, job: job.id, progress })
    }
    try {
      if (failure) await recover(job.abort.signal)
      if (failure) throw failure
      const dataset = datasets.find((one) => one.spec.id === datasetId)
      if (!dataset) throw new RunnerError('bad_result', `Runner ${entry.id} has no dataset ${datasetId}`)
      const session = await openSession({ entry, cwd, startTimeoutMs: entry.timeoutMs, signal: job.abort.signal })
      try {
        const reply = await session.callTool(dataset.tool, params, {
          signal: job.abort.signal,
          timeoutMs: entry.timeoutMs,
          maxTotalMs: entry.maxTotalMs,
          onProgress: (progress) => {
            latest = {
              ...progress,
              ...(progress.message === undefined ? {} : { message: progress.message.slice(0, PROGRESS_MESSAGE_CHARS) }),
            }
            const wait = lastEmit + PROGRESS_INTERVAL_MS - Date.now()
            if (wait <= 0) emitProgress()
            else timer ??= setTimeout(emitProgress, wait)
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
      clearTimeout(timer)
      release()
    }
  }

  function finish(job: Job, dataset: string, outcome: DatasetTable | RunnerError) {
    jobs.delete(job.id)
    if (job.key !== null) {
      if (inflight.get(job.key) !== job) return
      inflight.delete(job.key)
    }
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
    const handle = (job: Job): JobHandle => {
      let cancelled = false
      return {
        id: job.id,
        dataset: datasetId,
        result: job.result,
        cancel(force = false) {
          if (cancelled) return
          cancelled = true
          job.waiters -= 1
          if (force || job.waiters <= 0) job.abort.abort(new RunnerError('cancelled', 'Cancelled'))
        },
      }
    }
    const rejected = (error: RunnerError): JobHandle => {
      const result = Promise.reject(error)
      result.catch(() => {})
      return { id, dataset: datasetId, result, cancel: () => {} }
    }
    if (closed) return rejected(new RunnerError('closed', `Runner ${entry.id} is closed`))
    if (!failure && !datasets.some((one) => one.spec.id === datasetId))
      return rejected(new RunnerError('bad_result', `Runner ${entry.id} has no dataset ${datasetId}`))

    const key = cache.keyOf(ctx.packId, entry, datasetId, params)
    if (key !== null) {
      const hit = cache.get(key, now())
      if (hit) {
        // 同一数据集另一份参数的任务还在跑时，状态仍是计算中（独立审：缓存命中不能把它盖成完成）。
        if ((running.get(datasetId)?.size ?? 0) === 0)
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
      if (shared && !shared.abort.signal.aborted) {
        shared.waiters += 1
        return handle(shared)
      }
      // 取消到进程退出之间又来了同键请求。旧任务仍占并发槽，但数据集状态从这里交给新任务。
      if (shared) running.get(datasetId)?.delete(shared.id)
    }

    const base = { id, dataset: datasetId, key, abort: new AbortController() }
    const set = running.get(datasetId) ?? new Set<string>()
    set.add(id)
    running.set(datasetId, set)
    setStatus(datasetId, { state: 'running', since: now() })
    // execute 与下面的回调都在这一段同步代码之后才跑，所以能引用后面才赋值的 job。
    const result = execute(base, datasetId, params).then(
      (table) => {
        if (key !== null && entry.cacheKey && !job.abort.signal.aborted)
          cache.put(key, table, params, now(), entry.cacheKey.ttlMs)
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

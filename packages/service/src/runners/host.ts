// SPDX-License-Identifier: AGPL-3.0-only
// 运行器宿主（#2059）：装了哪些运行器、每个登记成一个只有 query 能力的数据源（同 exchanges/custom/sources.ts 的做法，进 sources.ts 的 AdapterSet），
// 装载与撤销（load 返回撤销函数）。数据集取数是 query；长任务的进度、取消、状态走 Runner 本身（host.runners()）。
// 数据源编号：ext-<扩展号>-<运行器号>（扩展号里不是小写字母数字的换成连字符）。

import {
  CAPABILITY_IDS,
  WireError,
  type Capability,
  type DatasetTable,
  type ServedSource,
  type SourceInfo,
} from '@katanaview/market/wire'
import type { AdapterSet, SourceAdapter } from '../sources.ts'
import { RunnerError, reasonOf, toWireError } from './errors.ts'
import type { RunnerEntry } from './manifest.ts'
import { createRunner, type Runner, type RunnerContext, type RunnerEvent } from './runner.ts'

/** 装载一项运行器时扩展包给的上下文（窄接口：M1 的装载层按这个形状交，#2057）。 */
export type PackContext = RunnerContext & {
  /** 扩展清单里的 markets（ISO MIC）：数据源供数的交易所；至少一个。 */
  markets: readonly string[]
}

/** 撤销一次登记（卸载、热重载时调）。 */
export type Revoke = () => void | Promise<void>

const unsupported: Capability = {
  ok: false,
  reason: { code: 'source_unsupported', text: 'A runner source only provides datasets' },
}

export const sourceIdOf = (packId: string, runnerId: string): string =>
  `ext-${packId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}-${runnerId}`.slice(0, 64)

export type RunnerHost = {
  /** 登记成数据源的运行器；进 createLiveSources 的 custom 集合（production.ts）。 */
  adapters: AdapterSet
  load(entry: RunnerEntry, ctx: PackContext): Promise<Revoke>
  /** 现在装着的运行器（扩展号、运行器）。 */
  runners(): ReadonlyArray<{ packId: string; source: string; runner: Runner }>
  watch(listener: (event: RunnerEvent & { source: string }) => void): () => void
  close(): Promise<void>
}

function adapterOf(source: string, ctx: PackContext, runner: Runner): SourceAdapter {
  const failure = runner.failure()
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = unsupported
  capabilities.query = failure ? { ok: false, reason: reasonOf(failure) } : { ok: true }
  const label = `${ctx.packId}/${runner.id}`
  const info: SourceInfo = {
    id: source,
    venues: [...ctx.markets],
    name: label,
    scope: 'Extension runner',
    note: '',
    firstTime: 0,
    state: failure ? 'unavailable' : 'ready',
    capabilities,
    datasets: [...runner.datasets()],
  }
  const served: ServedSource = {
    query: async (dataset, params, signal): Promise<DatasetTable> => {
      if (!runner.datasets().some((spec) => spec.id === dataset))
        throw new WireError('not_found', `${label} has no dataset ${dataset}`)
      const job = runner.submit(dataset, params)
      const abandon = () => job.cancel()
      signal.addEventListener('abort', abandon, { once: true })
      try {
        return await job.result
      } catch (error) {
        throw toWireError(error instanceof RunnerError ? error : new RunnerError('crashed', String(error)))
      } finally {
        signal.removeEventListener('abort', abandon)
      }
    },
  }
  return { info: () => info, open: () => served }
}

export function createRunnerHost(): RunnerHost {
  const loaded = new Map<string, { packId: string; runner: Runner; adapter: SourceAdapter }>()
  const listeners = new Set<() => void>()
  const eventListeners = new Set<(event: RunnerEvent & { source: string }) => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    adapters: {
      list: () => [...loaded.values()].map((one) => one.adapter),
      watch(listener) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    },
    async load(entry, ctx) {
      const source = sourceIdOf(ctx.packId, entry.id)
      if (loaded.has(source)) throw new Error(`runner ${source} is already loaded`)
      if (ctx.markets.length === 0) throw new Error(`pack ${ctx.packId} declares no markets`)
      const runner = await createRunner(entry, ctx)
      const stop = runner.watch((event) => {
        for (const listener of eventListeners) listener({ ...event, source })
      })
      loaded.set(source, { packId: ctx.packId, runner, adapter: adapterOf(source, ctx, runner) })
      notify()
      return async () => {
        stop()
        loaded.delete(source)
        notify()
        await runner.close()
      }
    },
    runners: () => [...loaded.entries()].map(([source, one]) => ({ packId: one.packId, source, runner: one.runner })),
    watch(listener) {
      eventListeners.add(listener)
      return () => void eventListeners.delete(listener)
    },
    async close() {
      await Promise.allSettled([...loaded.values()].map((one) => one.runner.close()))
      loaded.clear()
      notify()
    },
  }
}

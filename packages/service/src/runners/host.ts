// SPDX-License-Identifier: AGPL-3.0-only
// 运行器宿主（#2059）：装了哪些运行器、每个登记成一个只有 query 能力的数据源（同 exchanges/custom/sources.ts 的做法，进 sources.ts 的 AdapterSet），
// 装载与撤销（load 返回撤销函数）。数据集取数是 query；长任务的进度、取消、状态走 Runner 本身（host.runners()）。
// 数据源编号：ext-<扩展号>-<运行器号>（扩展号里不是小写字母数字的换成连字符）。

import { createHash } from 'node:crypto'
import { CAPABILITY_IDS, WireError, type Capability, type SourceInfo } from '@katanaview/market/wire/protocol'
import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { type ServedSource } from '@katanaview/market/wire/source'
import type { AdapterSet, SourceAdapter } from '../sources.ts'
import { RunnerError, reasonOf, toWireError } from './errors.ts'
import type { RunnerEntry } from './manifest.ts'
import { createRunner, type Runner, type RunnerContext, type RunnerEvent } from './runner.ts'

/** 装载一项运行器时扩展包给的上下文（category.ts 从 M1 的 LoadContext 里取）。 */
export type PackContext = RunnerContext

/** 撤销一次登记（卸载、热重载时调）。 */
export type Revoke = () => void | Promise<void>

const unsupported: Capability = {
  ok: false,
  reason: { code: 'source_unsupported', text: 'A runner source only provides datasets' },
}

/** 数据源编号上限：SourceInfo.id 最长 64。超长时截断并补一段哈希，不同的包与运行器不会截成同一个编号（独立审第 7 条）。 */
export function sourceIdOf(packId: string, runnerId: string): string {
  const slug = packId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  const full = `ext-${slug}-${runnerId}`
  if (full.length <= 64) return full
  return `${full.slice(0, 55)}-${createHash('sha256').update(`${packId}\n${runnerId}`).digest('hex').slice(0, 8)}`
}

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
  const label = `${ctx.packId}/${runner.id}`
  // 每次调用都按现在的状态算：装载时没起来、取数时重试成功后，数据源要变成可用、数据集要出现（host 在 loaded 事件时通知清单变了）。
  const info = (): SourceInfo => {
    const failure = runner.failure()
    const capabilities: SourceInfo['capabilities'] = {}
    for (const id of CAPABILITY_IDS) capabilities[id] = unsupported
    capabilities.query = failure ? { ok: false, reason: reasonOf(failure) } : { ok: true }
    return {
      id: source,
      venues: [...runner.entry.markets],
      name: label,
      scope: 'Extension runner',
      note: '',
      firstTime: 0,
      state: failure ? 'unavailable' : 'ready',
      capabilities,
      datasets: [...runner.datasets()],
    }
  }
  const served: ServedSource = {
    query: async (dataset, params, signal): Promise<DatasetTable> => {
      if (!runner.failure() && !runner.datasets().some((spec) => spec.id === dataset))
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
  return { info, open: () => served }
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
      const runner = await createRunner(entry, ctx)
      // 非标准的数据集编号不许两个运行器各登记一个，不分包（前缀撞了或哈希撞了也挡住）；标准的可以：多个提供者是备选来源，0030。
      for (const spec of runner.datasets()) {
        const twin = [...loaded.values()].find((one) => one.runner.datasets().some((other) => other.id === spec.id))
        if (twin && !CN_DATASETS.some((item) => item.id === spec.id)) {
          await runner.close()
          throw new Error(`dataset ${spec.id} is already provided by runner ${twin.runner.id} of pack ${twin.packId}`)
        }
      }
      const stop = runner.watch((event) => {
        for (const listener of eventListeners) listener({ ...event, source })
        if (event.type === 'loaded') notify()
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

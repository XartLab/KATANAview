// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { describeProblem, type CustomSourcesClient, type CustomSourceSummary } from './custom-sources'

// 自定义 API 连接（#1658）的现状：本机服务里存着的配置清单，和每个源最近一次「试取」的结果。连接行的行情灯、顶栏药丸都读它。
// 一个源「连着」的意思是：配置在、token 够、试取一次能取到数据（只供表格的源没有长连接，没有别的可连）。
// 不碰 React 与 DOM；每个线程一份，同 source-health。

export type CustomProbe =
  | { kind: 'testing' }
  | { kind: 'ok'; at: number; rows: number }
  | { kind: 'fail'; message: string }

export type CustomSourceStore = {
  /** 服务里的清单；还没取到是 null。 */
  summaries(): readonly CustomSourceSummary[] | null
  probe(id: string): CustomProbe | undefined
  /** 全部试取结果（每次变了换一个新对象，给 useSyncExternalStore 比）。 */
  probes(): Readonly<Record<string, CustomProbe>>
  setSummaries(next: readonly CustomSourceSummary[]): void
  upsert(saved: CustomSourceSummary): void
  remove(id: string): void
  setProbe(id: string, probe: CustomProbe | undefined): void
  /** 要重新向服务取一次清单（别处存好 / 改了配置）。 */
  reload(): void
  version(): number
  subscribe(listener: () => void): () => void
}

export function createCustomSourceStore(): CustomSourceStore {
  let summaries: readonly CustomSourceSummary[] | null = null
  let probes: Record<string, CustomProbe> = {}
  let version = 0
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  // 配置或 token 变了，旧的试取结果就过时了。
  const dropStale = (next: readonly CustomSourceSummary[]) => {
    const kept = { ...probes }
    for (const item of next) {
      const before = summaries?.find((other) => other.id === item.id)
      if (before && (before.text !== item.text || before.tokenStored !== item.tokenStored)) delete kept[item.id]
    }
    for (const id of Object.keys(kept)) if (!next.some((item) => item.id === id)) delete kept[id]
    probes = kept
  }
  return {
    summaries: () => summaries,
    probe: (id) => probes[id],
    probes: () => probes,
    setSummaries(next) {
      dropStale(next)
      summaries = next
      notify()
    },
    upsert(saved) {
      const next = [...(summaries ?? []).filter((item) => item.id !== saved.id), saved]
      dropStale(next)
      summaries = next
      notify()
    },
    remove(id) {
      const next = (summaries ?? []).filter((item) => item.id !== id)
      dropStale(next)
      summaries = next
      notify()
    },
    setProbe(id, probe) {
      if (probe === undefined) {
        const { [id]: _gone, ...rest } = probes
        probes = rest
      } else probes = { ...probes, [id]: probe }
      notify()
    },
    reload() {
      version++
      notify()
    },
    version: () => version,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const customSourceStore = createCustomSourceStore()

/** 试取的原因写成一句话（配置有问题就逐条写）。 */
export function probeFailureText(failure: Exclude<Awaited<ReturnType<CustomSourcesClient['preview']>>, { ok: true }>) {
  return failure.error === 'invalid_config' ? failure.problems.map(describeProblem).join(t`；`) : failure.message
}

/**
 * 试取一次：取配置里第一个数据集（参数都用默认），服务用存着的 token。结果记进 store。
 * 同一个源已经在试取（行里点了测试、药丸的探测同时到）就不重复发。返回这次的结果。
 */
export async function probeCustomSource(
  client: CustomSourcesClient,
  summary: CustomSourceSummary,
  store: CustomSourceStore = customSourceStore,
  now: () => number = Date.now,
): Promise<CustomProbe> {
  const running = store.probe(summary.id)
  if (running?.kind === 'testing') return running
  const dataset = summary.datasets[0]
  // 只有自定义扩展表（#3034）的源：试取第一张表（参数都可不写）。
  const table = dataset === undefined ? summary.tables?.[0]?.key : undefined
  // 只接记录型 schema 的源没有表格可试取：连着的意思是登记时的一致性检查过了（登记过的才在服务里，下面按它存下的结果）。
  if (dataset === undefined && table === undefined && (summary.schemas?.length ?? 0) > 0) {
    const admission = summary.admission
    const result: CustomProbe = admission?.ok
      ? { kind: 'ok', at: admission.at, rows: 0 }
      : { kind: 'fail', message: t`登记时的一致性检查没有通过` }
    store.setProbe(summary.id, result)
    return result
  }
  if (dataset === undefined && table === undefined) {
    const result: CustomProbe = { kind: 'fail', message: t`配置里没有写任何数据集` }
    store.setProbe(summary.id, result)
    return result
  }
  store.setProbe(summary.id, { kind: 'testing' })
  const reply = await client.preview(
    table !== undefined
      ? { text: summary.text, table, params: {} }
      : { text: summary.text, dataset: dataset!, params: {} },
  )
  const result: CustomProbe = reply.ok
    ? { kind: 'ok', at: now(), rows: reply.value.total }
    : { kind: 'fail', message: probeFailureText(reply) }
  // 等的时候这个源被删了或改了：结果不记。
  if (store.summaries()?.some((item) => item.id === summary.id && item.text === summary.text) ?? true)
    store.setProbe(summary.id, result)
  return result
}

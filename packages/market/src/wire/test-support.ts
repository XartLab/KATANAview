// SPDX-License-Identifier: AGPL-3.0-only
import { createSimFeed, loadSimDirectory, subscribeSimQuotes, type SimClock } from '../sim'
import type { AccountFeed } from './account.ts'
import { createReplayRegistry, type ServiceClock } from './clock.ts'
import { createMemoryTransport, type MemoryTransport } from './memory-link.ts'
import { CAPABILITY_IDS, type CapabilityId, type SourceInfo } from './protocol.ts'
import { createRemoteSource, type RemoteOptions } from './remote.ts'
import { createChannelServer, type ChannelServer } from './serve.ts'
import type { ServedSource } from './source.ts'

// 线上约定的测试夹具：手动走的时钟、模拟市场当数据源、内存传输把服务和前端一侧接起来。

export const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
export const SIM1 = 'SIM1USDT.P@sim'
export const SIM2 = 'SIM2USDT.P@sim'

export type ManualClock = SimClock & ServiceClock & { advance(ms: number): void; active(): number }

export function manualClock(start: number): ManualClock {
  let now = start
  const ticks = new Set<() => void>()
  return {
    now: () => now,
    every: (_ms, tick) => {
      ticks.add(tick)
      return () => {
        ticks.delete(tick)
      }
    },
    advance(ms) {
      now += ms
      for (const tick of ticks) tick()
    },
    active: () => ticks.size,
  }
}

/** 模拟市场当数据源：目录、报价、Datafeed 都在这个时钟上。 */
export function simSource(clock: ServiceClock): ServedSource {
  return {
    feed: createSimFeed(clock),
    directory: async () => loadSimDirectory(clock),
    subscribeQuotes: (refs, on) => subscribeSimQuotes(refs, on, clock),
  }
}

/** 账户、下单不是行情的一部分：模拟源默认没有，要测账户的用例自己声明（options.account）。 */
const ACCOUNT_IDS: readonly CapabilityId[] = ['account', 'trading']

/** 所有行情能力都有的数据源声明；without 里的去掉（写上原因）。account 为真时再加上账户（只读，没有下单）。 */
export function sourceInfo(without: readonly CapabilityId[] = [], account = false): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) {
    if (ACCOUNT_IDS.includes(id)) {
      capabilities[id] =
        account && id === 'account'
          ? { ok: true }
          : { ok: false, reason: { code: 'source_unsupported', text: `模拟源没有 ${id}` } }
      continue
    }
    capabilities[id] = without.includes(id)
      ? { ok: false, reason: { code: 'source_unsupported', text: `模拟源没有 ${id}` } }
      : { ok: true }
  }
  return {
    id: 'sim',
    venue: 'sim',
    name: '模拟行情',
    scope: '测试',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
  }
}

export type Harness = {
  clock: ManualClock
  info: SourceInfo
  transport: MemoryTransport
  /** 经线路的数据源（前端一侧）。 */
  remote(options?: RemoteOptions): ServedSource
  /** 直连的数据源：同一个时钟，不经线路，一致性测试拿它当标准答案。 */
  direct: ServedSource
  /** 直连某一段回放的数据源。 */
  directAt(clock: ServiceClock): ServedSource
  logs: { message: string; error: unknown }[]
}

export function createHarness(
  options: { without?: readonly CapabilityId[]; keepReplays?: number; account?: AccountFeed } = {},
): Harness {
  const clock = manualClock(START)
  const info = sourceInfo(options.without, options.account !== undefined)
  const replays = createReplayRegistry(clock, options.keepReplays)
  const cache = new WeakMap<ServiceClock, ServedSource>()
  const logs: Harness['logs'] = []
  const transport = createMemoryTransport((io): ChannelServer =>
    createChannelServer({
      version: 'test',
      // 这一侧是界面（ui 角色）：account.watch 只给 ui（#424）
      role: 'ui',
      clock,
      replays,
      sources: { list: () => [info], subscribe: () => () => {} },
      resolve(id, at) {
        if (id !== info.id) return null
        let source = cache.get(at)
        if (!source) {
          source = options.account ? { ...simSource(at), account: options.account } : simSource(at)
          cache.set(at, source)
        }
        return source
      },
      log: (message, error) => logs.push({ message, error }),
      ...io,
    }),
  )
  transport.connect()
  return {
    clock,
    info,
    transport,
    remote: (remoteOptions) => createRemoteSource(transport.link, info, remoteOptions),
    direct: simSource(clock),
    directAt: simSource,
    logs,
  }
}

export const signal = () => new AbortController().signal

/** 订阅收集器：条目、状态变化、取消订阅。 */
export function collector<T>() {
  const items: T[] = []
  const statuses: { live: boolean; message?: string }[] = []
  return {
    items,
    statuses,
    push: (value: T | readonly T[]) => {
      if (Array.isArray(value)) items.push(...(value as T[]))
      else items.push(value as T)
    },
    status: (live: boolean, message?: string) => statuses.push(message === undefined ? { live } : { live, message }),
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '../instruments'
import { withAdjustment } from '../adjust'
import {
  createSimFeed,
  loadSimDirectory,
  simFactors,
  querySimDataset,
  simDatasetSpecs,
  subscribeSimQuotes,
  type SimClock,
} from '../sim'
import type { AccountFeed } from './account.ts'
import { createReplayRegistry, type ServiceClock } from './clock.ts'
import { createMemoryTransport, type MemoryTransport } from './memory-link.ts'
import { CAPABILITY_IDS, type CapabilityId, type SourceInfo } from './protocol.ts'
import type { Text } from './message.ts'
import type { Role } from './trading.ts'
import { createRemoteSource, type RemoteOptions } from './remote.ts'
import { createChannelServer, type ChannelServer } from './serve.ts'
import type { RemoteSource, ServedFeed, ServedSource } from './source.ts'
import type { Datafeed } from '@katanaview/chart/datafeed'

// 线上约定的测试夹具：手动走的时钟、模拟市场当数据源、内存传输把服务和前端一侧接起来。

export const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
export const SIM1 = 'SIM1USDT-PERP.SIM'
export const SIM2 = 'SIM2USDT-PERP.SIM'
/** 有一次除权除息的模拟 A 股（模拟深主板，#460）。 */
export const SIM_EX_RIGHTS = '004998.XSHE'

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

/** 有 K 线的数据源（夹具里的模拟市场都是）。 */
export type MarketSource = ServedSource & { feed: ServedFeed }
/** 线的前端一侧：状态文字已翻成字符串。 */
export type RemoteMarketSource = RemoteSource & { feed: Datafeed }

/** 模拟市场当数据源：目录、报价、Datafeed、数据集都在这个时钟上。K 线照服务里的做法套上复权（因子来自模拟的除权事件）。 */
export function simSource(clock: ServiceClock): MarketSource {
  return {
    feed: withAdjustment(createSimFeed(clock), { factors: async (symbol) => simFactors(symbol) }),
    directory: async () => loadSimDirectory(clock),
    subscribeQuotes: (refs, on) => subscribeSimQuotes(refs, on, clock),
    query: (dataset, params) => querySimDataset(clock, dataset, params),
  }
}

/** 给每条行情填上交易所口径的昨收（模拟市场自己不给；测 prevClose 经线路往返用）。 */
export function withPrevClose(source: MarketSource, prevClose: number): MarketSource {
  const add = (quotes: ReadonlyMap<string, Quote24h>) =>
    new Map([...quotes].map(([ref, quote]) => [ref, { ...quote, prevClose }] as const))
  return {
    ...source,
    directory: async () => {
      const { instruments, quotes } = await source.directory!()
      return { instruments, quotes: add(quotes) }
    },
    subscribeQuotes: (refs, on) => source.subscribeQuotes!(refs, (quotes) => on(add(quotes))),
  }
}

/** 账户、下单不是行情的一部分：模拟源默认没有，要测账户的用例自己声明（options.account）。 */
const ACCOUNT_IDS: readonly CapabilityId[] = ['account', 'trading']

/**
 * 所有行情能力都有的数据源声明；without 里的去掉（写上原因）。account 为真时再加上账户（只读，没有下单）。
 * K 线声明能复权；adjust 为假时不声明（测「不支持复权的数据源」）。
 */
export function sourceInfo(without: readonly CapabilityId[] = [], account = false, adjust = true): SourceInfo {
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
      : id === 'bars' && adjust
        ? { ok: true, adjust: true }
        : { ok: true }
  }
  return {
    id: 'sim',
    venues: ['SIM'],
    name: '模拟行情',
    scope: '测试',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities,
    ...(without.includes('query') ? {} : { datasets: simDatasetSpecs() }),
  }
}

export type Harness = {
  clock: ManualClock
  info: SourceInfo
  transport: MemoryTransport
  /** 经线路的数据源（前端一侧）。 */
  remote(options?: RemoteOptions): RemoteMarketSource
  /** 直连的数据源：同一个时钟，不经线路，一致性测试拿它当标准答案。 */
  direct: MarketSource
  /** 直连某一段回放的数据源。 */
  directAt(clock: ServiceClock): MarketSource
  logs: { message: string; error: unknown }[]
}

export function createHarness(
  options: {
    without?: readonly CapabilityId[]
    keepReplays?: number
    account?: AccountFeed
    prevClose?: number
    /** 为假时数据源不声明复权。 */
    adjust?: boolean
    /** 给了：数据源的品种目录抛这个错（上游被拒的测试）。 */
    directoryError?: Error
    /** 为真时 query 能力声明回放里也出表（模拟行情那样）；默认不声明（币安、OKX 那样只有行情能回放）。 */
    replayDatasets?: boolean
    /** 这条连接的角色（默认 ui）。 */
    role?: Role
    /** 给了：数据源的 K 线换成它包过的这一个。 */
    feed?: (feed: ServedFeed) => ServedFeed
    /** 时钟从这一刻起（默认 START）。A 股的逐笔委托要开市时刻。 */
    start?: number
  } = {},
): Harness {
  const clock = manualClock(options.start ?? START)
  const info = sourceInfo(options.without, options.account !== undefined, options.adjust ?? true)
  if (options.replayDatasets) info.capabilities.query = { ok: true, replay: true }
  const replays = createReplayRegistry(clock, options.keepReplays)
  const sim = (at: ServiceClock): MarketSource =>
    options.prevClose === undefined ? simSource(at) : withPrevClose(simSource(at), options.prevClose)
  const cache = new WeakMap<ServiceClock, ServedSource>()
  const logs: Harness['logs'] = []
  const transport = createMemoryTransport((io): ChannelServer =>
    createChannelServer({
      version: 'test',
      // 这一侧是界面（ui 角色）：account.watch 只给 ui（#424）
      role: options.role ?? 'ui',
      clock,
      replays,
      sources: { list: () => [info], subscribe: () => () => {} },
      resolve(id, at) {
        if (id !== info.id) return null
        let source = cache.get(at)
        if (!source) {
          source = options.account ? { ...sim(at), account: options.account } : sim(at)
          if (options.feed) source = { ...source, feed: options.feed(source.feed!) }
          const directoryError = options.directoryError
          if (directoryError)
            source = {
              ...source,
              directory: () => Promise.reject(directoryError),
            }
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
    remote: (remoteOptions) => {
      const remote = createRemoteSource(transport.link, info, remoteOptions)
      if (!remote.feed) throw new Error('夹具的数据源都有 K 线')
      return remote as RemoteMarketSource
    },
    direct: sim(clock),
    directAt: sim,
    logs,
  }
}

export const signal = () => new AbortController().signal

/** 订阅收集器：条目、状态变化、取消订阅。 */
export function collector<T>() {
  const items: T[] = []
  const statuses: { live: boolean; message?: Text }[] = []
  return {
    items,
    statuses,
    push: (value: T | readonly T[]) => {
      if (Array.isArray(value)) items.push(...(value as T[]))
      else items.push(value as T)
    },
    status: (live: boolean, message?: Text) => statuses.push(message === undefined ? { live } : { live, message }),
  }
}

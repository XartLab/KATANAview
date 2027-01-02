// SPDX-License-Identifier: AGPL-3.0-only
// 行情源上的流量（#1666）：每个数据源上现在挂着几条订阅、最近一条数据什么时候到、每路订阅按历史到达节奏算出的断流阈值。
// 日志面板顶上的「行情源」摘要和断流提示读它。
// 只数实时行情的订阅通道（流类 op、参数带 source、不是回放、不是账户）；请求类（取历史、取目录）不算，它们不说明行情在不在流。
// 数据在哪个线程收，就在哪个线程数：主线程（自选、盘口、告警）与画图、订单流两个 Worker 各有一条链路（图表包决策记录 0006），
// 各数各的；Worker 里的每秒报给主线程（reportFeedTraffic / attachFeedTraffic），主线程合在一起（snapshot）。
// 不碰 React 与 DOM，Worker 里也引。
//
// 链路断了：通道以 disconnected 结束，订阅者（market 的 subscribe）不关它、等链路回来按 since 重订。这些「等着重订的」
// 仍然算订阅（parked），链路再连上时清零（那时订阅者已经重订、重新计入 open）；断着期间订阅者自己退订的，在连上之前会多算几个。

import { createFeedCadence, type FeedCadence } from '@katanaview/market/feed-cadence'
import { OPS } from '@katanaview/market/wire/protocol'
import type { Channel, ChannelHandlers, Link, LinkOpName } from '@katanaview/market/wire/link'
import { now } from '../clock'
import { sourceHealth } from './source-health'

export type FeedStreamTraffic = {
  /** 订阅通道键（op 或 op:symbol），用于跨线程合并同一路订阅。 */
  key: string
  /** 单品种订阅时的品种标识；多品种报价或未知时为 null。 */
  symbol: string | null
  /** 这路订阅最近一帧到的时刻（毫秒）；还没收到过是 null。 */
  lastDataAt: number | null
  /** 这路订阅开始的时刻（毫秒）。 */
  since: number
  /** 按这路订阅到达节奏算出的断流阈值（毫秒）；样本不足时是默认 25 秒。 */
  staleMs: number
  /** 已采集的去突发到达间隔数。 */
  samples: number
  /** 稀疏事件流（如强平）：样本未满时不单独触发断流，避免平静行情误报。 */
  sparse: boolean
}

export type FeedTrafficEntry = {
  /** 数据源在服务里的 id（不带 service: 前缀）。 */
  source: string
  subscriptions: number
  /** 最近一帧数据到的时刻（毫秒，跟页面时钟一致）；没收到过是 null。 */
  lastDataAt: number | null
  /** 这个数据源从没有订阅变成有订阅的时刻；现在没有订阅是 null。 */
  since: number | null
  /** 正在订阅的各路实时流及其自适应断流阈值；老测试或未采样时可省。 */
  streams?: readonly FeedStreamTraffic[]
}

export type FeedTrafficOrigin = 'main' | 'paint' | 'flow'
/** Worker 发回主线程的流量报告。字段别叫 event：flow-client 靠 'event' in data 认自己的消息。 */
export type FeedTrafficMessage = {
  type: 'feed-traffic'
  worker: Exclude<FeedTrafficOrigin, 'main'>
  entries: FeedTrafficEntry[]
}

export const isFeedTrafficMessage = (data: unknown): data is FeedTrafficMessage =>
  typeof data === 'object' && data !== null && (data as { type?: unknown }).type === 'feed-traffic'

type LocalStream = {
  key: string
  symbol: string | null
  sparse: boolean
  open: number
  parked: number
  since: number
  cadence: FeedCadence
}

type Local = {
  open: number
  parked: number
  lastDataAt: number | null
  since: number | null
  streams: Map<string, LocalStream>
}

/** 这条通道算不算「实时行情订阅」：返回数据源 id；不算返回 null。 */
function feedSourceOf(op: LinkOpName, params: unknown): string | null {
  if (!Object.hasOwn(OPS, op)) return null
  const def = OPS[op as keyof typeof OPS]
  if (def.kind !== 'stream' || op === 'account.watch') return null
  const { source, replay } = (params ?? {}) as { source?: unknown; replay?: unknown }
  return typeof source === 'string' && replay === undefined ? source : null
}

/** 提取通道的品种标识与分组键：单品种按 op:symbol 分开量节奏，多品种报价按 op 算一路。 */
function feedStreamMeta(op: LinkOpName, params: unknown): { key: string; symbol: string | null; sparse: boolean } {
  const raw = (params ?? {}) as { symbol?: unknown; refs?: unknown; symbols?: unknown }
  let symbol: string | null = null
  if (typeof raw.symbol === 'string' && raw.symbol !== '') symbol = raw.symbol
  else if (Array.isArray(raw.refs) && raw.refs.length === 1 && typeof raw.refs[0] === 'string' && raw.refs[0] !== '')
    symbol = raw.refs[0]
  else if (
    Array.isArray(raw.symbols) &&
    raw.symbols.length === 1 &&
    typeof raw.symbols[0] === 'string' &&
    raw.symbols[0] !== ''
  )
    symbol = raw.symbols[0]
  return {
    key: symbol ? `${op}:${symbol}` : op,
    symbol,
    sparse: op === 'liquidations.subscribe',
  }
}

function mergeStreams(
  left: readonly FeedStreamTraffic[] | undefined,
  right: readonly FeedStreamTraffic[] | undefined,
): FeedStreamTraffic[] | undefined {
  if (!left?.length && !right?.length) return undefined
  const byKey = new Map<string, FeedStreamTraffic>()
  const add = (stream: FeedStreamTraffic) => {
    const before = byKey.get(stream.key)
    if (!before) return void byKey.set(stream.key, { ...stream })
    const pickRight =
      stream.samples > before.samples || (stream.samples === before.samples && stream.staleMs < before.staleMs)
    byKey.set(stream.key, {
      key: stream.key,
      symbol: before.symbol ?? stream.symbol,
      lastDataAt:
        before.lastDataAt === null || (stream.lastDataAt !== null && stream.lastDataAt > before.lastDataAt)
          ? stream.lastDataAt
          : before.lastDataAt,
      since: Math.min(before.since, stream.since),
      staleMs: pickRight ? stream.staleMs : before.staleMs,
      samples: pickRight ? stream.samples : before.samples,
      sparse: before.sparse && stream.sparse,
    })
  }
  if (left) for (const stream of left) add(stream)
  if (right) for (const stream of right) add(stream)
  return [...byKey.values()]
}

export type FeedTraffic = {
  /** 包一条链路：从它上面开的行情订阅通道被数起来。别的请求原样放行。 */
  track(link: Link): Link
  /** 这个线程自己的数。 */
  local(): FeedTrafficEntry[]
  /** 收一个 Worker 的报告（整份替换那个 Worker 上次的）。 */
  absorb(origin: Exclude<FeedTrafficOrigin, 'main'>, entries: readonly FeedTrafficEntry[]): void
  /** 所有线程合在一起，按数据源 id：订阅数相加，最近数据取最晚的，since 取最早的，各路流按通道键合并。 */
  snapshot(): ReadonlyMap<string, FeedTrafficEntry>
  /** 订阅数变了（开了、关了、重连清零）时通知；数据帧到达不通知（那样一帧一次，太频繁），要新鲜度的自己定时读 snapshot。 */
  subscribe(listener: () => void): () => void
}

export function createFeedTraffic(clock: () => number = now, health = sourceHealth): FeedTraffic {
  const locals = new Map<string, Local>()
  const remotes = new Map<string, readonly FeedTrafficEntry[]>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const entryOf = (id: string): Local => {
    let entry = locals.get(id)
    if (!entry) {
      entry = { open: 0, parked: 0, lastDataAt: null, since: null, streams: new Map() }
      locals.set(id, entry)
    }
    return entry
  }
  /** open 或 parked 变了之后：从无到有记下 since，从有到无清掉。 */
  const settle = (entry: Local, hadAny: boolean) => {
    const has = entry.open + entry.parked > 0
    if (has && !hadAny) entry.since = clock()
    else if (!has) entry.since = null
  }

  const localEntries = (): FeedTrafficEntry[] =>
    [...locals]
      .filter(([, entry]) => entry.open + entry.parked > 0 || entry.lastDataAt !== null)
      .map(([source, entry]) => {
        const streams: FeedStreamTraffic[] = []
        for (const stream of entry.streams.values()) {
          if (stream.open + stream.parked <= 0) continue
          streams.push({
            key: stream.key,
            symbol: stream.symbol,
            lastDataAt: stream.cadence.lastDataAt(),
            since: stream.since,
            staleMs: stream.cadence.staleMs(),
            samples: stream.cadence.samples(),
            sparse: stream.sparse,
          })
        }
        return {
          source,
          subscriptions: entry.open + entry.parked,
          lastDataAt: entry.lastDataAt,
          since: entry.since,
          ...(streams.length > 0 ? { streams } : {}),
        }
      })

  return {
    track(link) {
      link.onState((state) => {
        if (state !== 'up') return
        let changed = false
        for (const entry of locals.values()) {
          if (entry.parked === 0) continue
          const had = entry.open + entry.parked > 0
          entry.parked = 0
          for (const [key, stream] of entry.streams) {
            stream.parked = 0
            if (stream.open === 0) entry.streams.delete(key)
          }
          settle(entry, had)
          changed = true
        }
        if (changed) notify()
      })
      return {
        open(op, params, handlers) {
          const source = feedSourceOf(op, params)
          if (source === null) return link.open(op, params, handlers)
          const entry = entryOf(source)
          const had = entry.open + entry.parked > 0
          entry.open += 1
          settle(entry, had)
          const meta = feedStreamMeta(op, params)
          let stream = entry.streams.get(meta.key)
          if (!stream) {
            stream = {
              ...meta,
              open: 0,
              parked: 0,
              since: clock(),
              cadence: createFeedCadence(),
            }
            entry.streams.set(meta.key, stream)
          }
          stream.open += 1
          notify()
          let counted = true
          const leave = (disconnected: boolean) => {
            if (!counted) return
            counted = false
            const before = entry.open + entry.parked
            entry.open -= 1
            if (disconnected) entry.parked += 1
            settle(entry, before > 0)
            stream.open -= 1
            if (disconnected) stream.parked += 1
            if (stream.open + stream.parked <= 0) entry.streams.delete(meta.key)
            notify()
          }
          const wrapped: ChannelHandlers = {
            ...handlers,
            data: (body) => {
              const at = clock()
              entry.lastDataAt = at
              stream.cadence.record(at)
              health.ok(source, at)
              handlers.data(body)
            },
            done: () => {
              leave(false)
              handlers.done()
            },
            error: (error) => {
              leave(error.code === 'disconnected')
              handlers.error(error)
            },
          }
          const channel: Channel = link.open(op, params, wrapped)
          return {
            close() {
              leave(false)
              channel.close()
            },
          }
        },
        state: () => link.state(),
        ...(link.wake ? { wake: () => link.wake?.() } : {}),
        onState: (listener) => link.onState(listener),
      }
    },
    local: localEntries,
    absorb(origin, entries) {
      remotes.set(origin, entries)
      for (const { source, lastDataAt } of entries) {
        if (lastDataAt !== null) health.ok(source, lastDataAt)
      }
      notify()
    },
    snapshot() {
      const merged = new Map<string, FeedTrafficEntry>()
      const add = (entry: FeedTrafficEntry) => {
        const before = merged.get(entry.source)
        if (!before) {
          merged.set(entry.source, {
            ...entry,
            ...(entry.streams ? { streams: entry.streams.map((stream) => ({ ...stream })) } : {}),
          })
          return
        }
        const streams = mergeStreams(before.streams, entry.streams)
        merged.set(entry.source, {
          source: entry.source,
          subscriptions: before.subscriptions + entry.subscriptions,
          lastDataAt:
            before.lastDataAt === null || (entry.lastDataAt !== null && entry.lastDataAt > before.lastDataAt)
              ? entry.lastDataAt
              : before.lastDataAt,
          since:
            before.since === null || (entry.since !== null && entry.since < before.since) ? entry.since : before.since,
          ...(streams ? { streams } : {}),
        })
      }
      for (const entry of localEntries()) add(entry)
      for (const list of remotes.values()) for (const entry of list) add(entry)
      return merged
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** 这个线程里的那一份（主线程与两个 Worker 各一份，同一个模块、各自的实例）。 */
export const feedTraffic = createFeedTraffic()

/**
 * 在 Worker 入口调一次：每 intervalMs 把自己的数发给主线程（没变就不发）。一秒一次：数据帧一帧一报太碎，
 * 摘要只要「几秒前」的精度。
 */
export function reportFeedTraffic(
  worker: Exclude<FeedTrafficOrigin, 'main'>,
  scope: { postMessage(message: FeedTrafficMessage): void } = self as unknown as {
    postMessage(message: FeedTrafficMessage): void
  },
  traffic: FeedTraffic = feedTraffic,
  intervalMs = 1000,
): () => void {
  let last = ''
  const flush = () => {
    const entries = traffic.local()
    const text = JSON.stringify(entries)
    if (text === last) return
    last = text
    scope.postMessage({ type: 'feed-traffic', worker, entries })
  }
  const timer = setInterval(flush, intervalMs)
  return () => clearInterval(timer)
}

/** 主线程接一个 Worker：它发回的流量报告合进 traffic。 */
export function attachFeedTraffic(
  target: EventTarget,
  worker: Exclude<FeedTrafficOrigin, 'main'>,
  traffic: FeedTraffic = feedTraffic,
): void {
  target.addEventListener('message', (event) => {
    const data: unknown = (event as MessageEvent<unknown>).data
    if (isFeedTrafficMessage(data) && data.worker === worker) traffic.absorb(worker, data.entries)
  })
}

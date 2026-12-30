// SPDX-License-Identifier: AGPL-3.0-only
import type {
  OfflineData,
  Adjust,
  Bar,
  Datafeed,
  DepthSnapshot,
  DepthUpdate,
  Liquidation,
  OrderEvent,
  PriceVolume,
  Trade,
  TradeCoverage,
} from '@katanaview/chart/datafeed'
import type { Instrument, Quote24h } from '../instruments.ts'
import type { AccountEvent } from './account.ts'
import type { DatasetTable } from './dataset.ts'
import type { Channel, ChannelHandlers, Link, LinkOpInput, LinkOpName } from './link.ts'
import {
  hasCapability,
  servesBars,
  type HistoryCacheStatus,
  type ReplayClockParams,
  type Since,
  type SourceInfo,
} from './protocol.ts'
import { messageText, type Message } from './message.ts'
import type { Directory, RemoteSource } from './source.ts'
import { decodeTradeColumns } from './trade-columns.ts'
import { decodeRecordedBars, type RecordedBarsHead, type WireBar } from './recorded-bars.ts'
import type { TradeArchiveInput, TradeArchiveStatus } from './trade-archive.ts'

// 前端一侧：把线上的通道变回 Datafeed（createRemoteSource）。能力声明里没有的数据，对象上就没有对应的方法（沿用「没有就不提供」），
// 面板据此显示空态；有的，请求变成 request 通道、订阅变成 stream 通道。
// 连接断了：进行中的请求以 disconnected 拒绝；订阅报 onStatus(false, …)，连上以后自动重订并带 since（柱用最后一根的开盘时间，
// 逐笔、强平用最后一笔的 time 与 id），所以对 attachDatafeed 这些消费方是透明的。

const DISCONNECTED: Message = /*i18n*/ { id: 'market.remote.disconnected', message: '本机服务已断开' }
/** 默认的翻译：不翻，显示中文源文。应用经 RemoteOptions.translate 换成按界面语言翻的。 */
const plain: Translate = messageText
type Translate = (message: Message) => string
/** 通道因为客户端读得太慢被服务结束（slow_consumer）后，等多久再重订：立刻重订会在还堵着的时候又来一整本。 */
export const SLOW_CONSUMER_RETRY_MS = 250

const abortReason = (signal: AbortSignal) => signal.reason ?? new DOMException('Aborted', 'AbortError')

/** 一次请求：收 data 帧（数组的拼起来，别的原样放进去），收到 done 才算完。 */
export function request<Op extends LinkOpName>(
  link: Link,
  op: Op,
  params: LinkOpInput<Op>,
  signal?: AbortSignal,
): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortReason(signal))
    const received: unknown[] = []
    let channel: Channel | null = null
    const onAbort = () => {
      channel?.close()
      reject(abortReason(signal!))
    }
    const finish = () => signal?.removeEventListener('abort', onAbort)
    signal?.addEventListener('abort', onAbort, { once: true })
    channel = link.open(op, params, {
      data: (body) => {
        if (Array.isArray(body)) received.push(...body)
        else received.push(body)
      },
      status: () => {},
      done: () => {
        finish()
        resolve(received)
      },
      error: (error) => {
        finish()
        reject(error)
      },
    })
  })
}

type StreamHandlers<T> = {
  onData(items: T[]): void
  /** 说明文字已经是界面语言的字符串（subscribe 的 translate 翻过）。 */
  onStatus?(live: boolean, message?: string): void
  /** 服务说续传补不全，要整张重取。 */
  onReset?(): void
  /** 重订时带给服务的续传位置（没有就不带）。 */
  since?(): unknown
  /** 服务结束通道时给的续传位置（一笔都没收到过时靠它，免得重订以后漏掉中间的）；自己已经有位置就用自己的。 */
  adopt?(since: Since): void
}

/** 一条订阅：连接断了等它回来再订，通道被服务结束（slow_consumer）立刻再订，别的错误报给消费方就停。返回取消订阅函数。 */
function subscribe<Op extends LinkOpName, T>(
  link: Link,
  translate: Translate,
  op: Op,
  base: LinkOpInput<Op>,
  handlers: StreamHandlers<T>,
  normalize: (body: unknown) => T[],
): () => void {
  let stopped = false
  let channel: Channel | null = null
  let retry: ReturnType<typeof setTimeout> | undefined

  const start = () => {
    if (stopped || channel) return
    if (link.state() === 'down') {
      link.wake?.()
      handlers.onStatus?.(false, translate(DISCONNECTED))
      return
    }
    const since = handlers.since?.()
    const params = since === undefined ? base : { ...base, since }
    const mine: ChannelHandlers = {
      data: (body) => {
        if (channel === handle) handlers.onData(normalize(body))
      },
      status: (live, message) => {
        if (channel === handle)
          handlers.onStatus?.(
            live,
            message === undefined ? undefined : typeof message === 'string' ? message : translate(message),
          )
      },
      reset: () => {
        if (channel === handle) handlers.onReset?.()
      },
      done: () => {
        if (channel === handle) channel = null
      },
      error: (error) => {
        if (channel !== handle) return
        channel = null
        if (stopped) return
        if (error.code === 'slow_consumer') {
          if (error.since) handlers.adopt?.(error.since)
          retry = setTimeout(start, SLOW_CONSUMER_RETRY_MS)
          return
        }
        // 通道的错误文字是数据源给的原话（WireError 的 message，不翻译）。
        handlers.onStatus?.(false, error.code === 'disconnected' ? translate(DISCONNECTED) : error.message)
        // disconnected 等连接回来（onState）；别的错误是这条订阅本身不行，重订也一样，不重试。
      },
    }
    const handle: Channel = link.open(op, params as LinkOpInput<Op>, mine)
    channel = handle
  }

  const stopState = link.onState((state) => {
    if (state === 'up') start()
  })
  start()
  return () => {
    stopped = true
    clearTimeout(retry)
    stopState()
    const current = channel
    channel = null
    current?.close()
  }
}

const asArray = <T>(body: unknown): T[] => (Array.isArray(body) ? (body as T[]) : [body as T])

type Stamp = Since
const lastStamp = (items: readonly Stamp[], previous: Stamp | undefined): Stamp | undefined => {
  const last = items[items.length - 1]
  return last ? { time: last.time, id: last.id } : previous
}

export type RemoteOptions = {
  /** 把服务发来的消息描述符翻成界面语言的字符串（图表包的 Datafeed 收的状态文字是字符串）；不给就显示中文源文。 */
  translate?: (message: Message) => string
  /** 第几段回放（对应前端的 replay-<n> 数据源）：每个请求都带上，服务用这一段回放的时钟。 */
  replay?: number
}

/** 请求对象去掉 signal，把「不限」的 limit（Infinity）写成 null。 */
const wireLimit = (limit: number) => (Number.isFinite(limit) ? limit : null)

/** 复权：不复权就不写这一项（线上的参数跟以前一样）。 */
const adjustOf = (adjust: Adjust | undefined) => (adjust && adjust !== 'none' ? { adjust } : {})

/** 行情源的 Datafeed：能力声明里有的才放对应的方法。 */
function remoteFeed(
  link: Link,
  translate: Translate,
  info: SourceInfo,
  base: { source: string; replay?: number },
): Datafeed {
  const feed: Datafeed = {
    getBars: async ({ symbol, interval, start, end, limit, signal, adjust, offline }) => {
      const rows = (await request(
        link,
        'bars.get',
        {
          ...base,
          symbol,
          interval,
          start,
          end,
          limit: wireLimit(limit),
          ...adjustOf(adjust),
          ...(offline ? { offline: 'allow' as const } : {}),
        },
        signal,
      )) as (Bar | { offline: OfflineData })[]
      // 离线数据的标记单独走在最前面（serve.ts 的 head）。
      const [head] = rows
      if (!head || !('offline' in head)) return rows as Bar[]
      offline?.(head.offline)
      return rows.slice(1) as Bar[]
    },
    subscribeBars({ symbol, interval, adjust, offline }, onBar, onStatus, onResetCacheNeeded) {
      let since: number | undefined
      return subscribe<'bars.subscribe', Bar>(
        link,
        translate,
        'bars.subscribe',
        { ...base, symbol, interval, ...adjustOf(adjust), ...(offline ? { offline: 'allow' as const } : {}) },
        {
          onData: (bars) => {
            for (const bar of bars) {
              since = bar.time
              onBar(bar)
            }
          },
          onStatus,
          onReset: onResetCacheNeeded,
          since: () => since,
        },
        asArray,
      )
    },
  }

  if (hasCapability(info, 'trades')) {
    feed.getTrades = async ({ symbol, start, end, limit, signal }) =>
      (await request(link, 'trades.get', { ...base, symbol, start, end, limit: wireLimit(limit) }, signal)).flatMap(
        decodeTradeColumns,
      )
    if (info.capabilities.trades?.archive || info.capabilities.trades?.coverage) {
      feed.getTradeCoverage = async ({ symbol, start, end, signal }) => {
        const [body] = await request(link, 'tradeCoverage.get', { ...base, symbol, start, end }, signal)
        return body as TradeCoverage | null
      }
    }
    if (info.capabilities.trades?.archive) {
      feed.getTradeBars = async ({ symbol, ms, tickSize, start, end, signal }) => {
        // 第一帧是表头（没有在存就是 null），之后是一根根的柱。
        const [head, ...bars] = (await request(
          link,
          'tradeBars.get',
          { ...base, symbol, ms, tickSize, start, end },
          signal,
        )) as [RecordedBarsHead | null, ...WireBar[]]
        return head && decodeRecordedBars(head, bars, tickSize)
      }
    }
    feed.subscribeTrades = ({ symbol }, onTrades, onStatus) => {
      let since: Stamp | undefined
      return subscribe<'trades.subscribe', Trade>(
        link,
        translate,
        'trades.subscribe',
        { ...base, symbol },
        {
          onData: (trades) => {
            since = lastStamp(trades, since)
            onTrades(trades)
          },
          onStatus,
          since: () => since,
          adopt: (given) => void (since ??= given),
        },
        asArray,
      )
    }
  }
  if (hasCapability(info, 'liquidations')) {
    feed.getLiquidations = async ({ symbol, start, end, limit, signal }) =>
      (await request(
        link,
        'liquidations.get',
        { ...base, symbol, start, end, limit: wireLimit(limit) },
        signal,
      )) as Liquidation[]
    feed.subscribeLiquidations = ({ symbol }, onLiquidations, onStatus) => {
      let since: Stamp | undefined
      return subscribe<'liquidations.subscribe', Liquidation>(
        link,
        translate,
        'liquidations.subscribe',
        { ...base, symbol },
        {
          onData: (items) => {
            since = lastStamp(items, since)
            onLiquidations(items)
          },
          onStatus,
          since: () => since,
          adopt: (given) => void (since ??= given),
        },
        asArray,
      )
    }
  }
  if (hasCapability(info, 'orders')) {
    feed.getOrderEvents = async ({ symbol, start, end, limit, signal }) =>
      (await request(
        link,
        'orders.get',
        { ...base, symbol, start, end, limit: wireLimit(limit) },
        signal,
      )) as OrderEvent[]
    feed.subscribeOrderEvents = ({ symbol }, onEvents, onStatus, onResetNeeded) => {
      let since: Stamp | undefined
      return subscribe<'orders.subscribe', OrderEvent>(
        link,
        translate,
        'orders.subscribe',
        { ...base, symbol },
        {
          onData: (events) => {
            since = lastStamp(events, since)
            onEvents(events)
          },
          onStatus,
          onReset: onResetNeeded,
          since: () => since,
          adopt: (given) => void (since ??= given),
        },
        asArray,
      )
    }
  }
  if (hasCapability(info, 'depth')) {
    feed.subscribeDepth = ({ symbol, withOrders, paperAccount }, onDepth, onStatus) =>
      subscribe<'depth.subscribe', DepthUpdate>(
        link,
        translate,
        'depth.subscribe',
        { ...base, symbol, ...(withOrders ? { withOrders: true, ...(paperAccount ? { paperAccount } : {}) } : {}) },
        { onData: (updates) => updates.forEach(onDepth), onStatus },
        (body) => [body as DepthUpdate],
      )
  }
  if (hasCapability(info, 'depthHistory')) {
    feed.getDepthHistory = async ({ symbol, start, end, step, group, depth, signal }) =>
      (await request(
        link,
        'depth.history',
        { ...base, symbol, start, end, step, group, depth },
        signal,
      )) as DepthSnapshot[]
  }
  if (hasCapability(info, 'volumeAtPrice')) {
    feed.getVolumeAtPrice = async ({ symbol, start, end, group, signal }) =>
      (await request(link, 'volumeAtPrice.get', { ...base, symbol, start, end, group }, signal)) as PriceVolume[]
  }

  return feed
}

export function createRemoteSource(link: Link, info: SourceInfo, options: RemoteOptions = {}): RemoteSource {
  const translate = options.translate ?? plain
  const base = { source: info.id, ...(options.replay === undefined ? {} : { replay: options.replay }) }
  const source: RemoteSource = {}
  if (servesBars(info)) source.feed = remoteFeed(link, translate, info, base)
  if (hasCapability(info, 'directory')) {
    source.directory = async (): Promise<Directory> => {
      const [body] = (await request(link, 'directory.get', base)) as [
        { instruments: Instrument[]; quotes: [string, Quote24h][] },
      ]
      return { instruments: body.instruments, quotes: new Map(body.quotes) }
    }
  }
  if (hasCapability(info, 'quotes')) {
    source.subscribeQuotes = (refs, onQuotes, onStatus) =>
      subscribe<'quotes.subscribe', ReadonlyMap<string, Quote24h>>(
        link,
        translate,
        'quotes.subscribe',
        { ...base, refs: [...refs] },
        { onData: (maps) => maps.forEach(onQuotes), ...(onStatus ? { onStatus } : {}) },
        (body) => [new Map(body as [string, Quote24h][])],
      )
  }
  if (hasCapability(info, 'query')) {
    source.query = async (dataset, params, signal) => {
      // 第一帧是表头（不带行），之后的帧是一块块的行（serve.ts）。
      const [head, ...rows] = (await request(link, 'query.get', { ...base, dataset, params }, signal)) as [
        Omit<DatasetTable, 'rows'>,
        ...DatasetTable['rows'],
      ]
      return { ...head, rows }
    }
  }
  if (hasCapability(info, 'account') && options.replay === undefined) {
    source.account = {
      // 重订（断线重连、通道被服务结束）会拿到新的快照，所以不用续传位置。
      subscribe: (onEvent, onStatus, connection) =>
        subscribe<'account.watch', AccountEvent>(
          link,
          translate,
          'account.watch',
          { source: info.id, ...(connection === undefined ? {} : { connection }) },
          { onData: (events) => events.forEach(onEvent), onStatus },
          asArray,
        ),
    }
  }
  return source
}

/** 把回放时钟的参数同步给服务（rev 不比服务已有的大会被忽略，返回是否收下）。 */
export async function setReplay(link: Link, params: ReplayClockParams): Promise<boolean> {
  const [body] = (await request(link, 'replay.set', params)) as [{ accepted: boolean }]
  return body.accepted
}

/** 页面播到了 time：服务的回放撮合跟到这里。 */
export async function confirmReplay(link: Link, session: number, time: number): Promise<void> {
  await request(link, 'replay.seen', { session, time })
}

/** 这一段回放结束了，服务可以丢掉它的时钟；time 是页面停在的那一刻。 */
export async function endReplay(link: Link, session: number, time?: number): Promise<void> {
  await request(link, 'replay.end', { session, ...(time === undefined ? {} : { time }) })
}

/** 本机服务存的历史的现状（占用；决策记录 0045）。 */
export async function historyCacheStatus(link: Link): Promise<HistoryCacheStatus> {
  const [body] = (await request(link, 'historyCache.get', {})) as [HistoryCacheStatus]
  return body
}

/** 逐笔存档的设置与现状（#1786）。 */
export async function tradeArchiveStatus(link: Link): Promise<TradeArchiveStatus> {
  const [body] = (await request(link, 'tradeArchive.get', {})) as [TradeArchiveStatus]
  return body
}

/** 改逐笔存档的设置（只写要改的项），回改完的现状。 */
export async function setTradeArchive(link: Link, input: TradeArchiveInput): Promise<TradeArchiveStatus> {
  const [body] = (await request(link, 'tradeArchive.set', input)) as [TradeArchiveStatus]
  return body
}

/** 强平常驻订阅的结果：实际订上几个、列表里有几个永续（差额是超出上限或暂时订不上的）。 */
export type DerivativesWatchResult = { watching: number; requested: number }

/** 把要常驻订阅强平的永续品种全量交给本机服务（#1995）。 */
export async function watchDerivatives(link: Link, symbols: readonly string[]): Promise<DerivativesWatchResult> {
  const [body] = (await request(link, 'derivatives.watch', { symbols: [...symbols] })) as [DerivativesWatchResult]
  return body
}

/** 清空本机服务存的历史（本地数据仓库里的全部数据，不可恢复）。 */
export async function clearHistoryCache(link: Link): Promise<HistoryCacheStatus> {
  const [body] = (await request(link, 'historyCache.clear', {})) as [HistoryCacheStatus]
  return body
}

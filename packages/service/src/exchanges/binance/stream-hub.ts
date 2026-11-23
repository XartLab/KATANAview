// SPDX-License-Identifier: AGPL-3.0-only
// 币安的组合流连接，多个订阅者共用一条（refcount）：按流名订阅，流的消息路由给各自的监听者；
// 要订的流变了就用 SUBSCRIBE / UNSUBSCRIBE 在线改，不重连；最后一个监听者走了就关连接。
// 连接断了由 reconnecting-socket.ts 按退避重连，重连上以后把流重新订上，并告诉监听者「这是重连」（reconnected），
// 它们据此去 REST 补断开期间错过的数据（补什么是各数据集自己的事：K 线补柱、逐笔按 id 补、盘口重取快照）。
//
// 协议出处（2026-10-17 读自 binance-spot-api-docs 的 web-socket-streams.md 与 U 本位文档的 ws-streams）：
// - 组合流地址 <基址>/stream?streams=<流1>/<流2>，消息包成 {"stream":"流名","data":负载}；流名全小写。
// - 在线订阅：{"method":"SUBSCRIBE","params":[流名…],"id":n}，成功回 {"result":null,"id":n}；UNSUBSCRIBE 同理。
// - 一条连接每秒最多收 5 条上行消息（ping、pong 和 JSON 控制消息都算），超了会被断开；一条连接最多 1024 个流。
//   所以订阅的改动攒 SYNC_MS 一批发，一批里每 BATCH 个流一条消息。
// - 24 小时断线、serverShutdown 事件：收到后马上换一条连接（restart），不等它自己断。

import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import type { Network } from '../../network/network.ts'
import { createReconnectingSocket, type CloseInfo, type ReconnectingSocket } from '../reconnecting-socket.ts'
import type { BackoffOptions } from '../backoff.ts'

export type StreamListener = {
  /** 这个流来了一条消息（负载已经拆掉 stream 包装）。 */
  message(data: unknown): void
  /** 这个流订上了。reconnected 为 true：连接是断了又重连上的，断开期间的数据要补。 */
  up(reconnected: boolean): void
  /** 连接断了或没连上；reason 是给人看的原因。 */
  down(reason: Text): void
}

export type HubOptions = {
  /** 组合流的基址：现货 wss://stream.binance.com:9443，U 本位 wss://fstream.binance.com/market。 */
  base: string
  backoff: BackoffOptions
  idleMs: number
  stableMs: number
  /** 在线改订阅的间隔，毫秒。 */
  syncMs?: number
  /** 连接断了又重连上（不是第一次连上）：断开期间的行情要回补（仓库的回补，决策记录 0045）。 */
  onReconnected?: () => void
  log?: (message: string, error?: unknown) => void
  /** 出网代理（#1609）：连接经它的 agent；代理设置变了，已连上的连接断开重连。 */
  network?: Network
}

export type StreamHub = {
  subscribe(stream: string, listener: StreamListener): () => void
}

const BATCH = 100
const MAX_STREAMS = 1024

function describeClose(info: CloseInfo): Message {
  const why: Message = info.status
    ? info.status === 451
      ? /*i18n*/ { id: 'service.binance.region451Stream', message: '币安不允许这个网络所在的地区连接（HTTP 451）' }
      : /*i18n*/ {
          id: 'service.binance.connectRefused',
          message: '币安拒绝了连接（HTTP {status}）',
          values: { status: info.status },
        }
    : info.error
      ? /*i18n*/ {
          id: 'service.binance.cannotConnect',
          message: '连不上币安行情（{error}）',
          values: { error: info.error },
        }
      : info.reason
        ? /*i18n*/ {
            id: 'service.binance.streamClosedWithReason',
            message: '币安行情连接断开（{code} {reason}）',
            values: { code: info.code, reason: info.reason },
          }
        : /*i18n*/ {
            id: 'service.binance.streamClosed',
            message: '币安行情连接断开（{code}）',
            values: { code: info.code },
          }
  if (info.retryInMs === null) return why
  // 秒数是个数：英文要分单复数，en.po 里写成 ICU 的 plural。
  return /*i18n*/ {
    id: 'service.binance.retryIn',
    message: '{why}，{seconds} 秒后重连',
    values: { why, seconds: Math.max(1, Math.round(info.retryInMs / 1000)) },
  }
}

export function createStreamHub(options: HubOptions): StreamHub {
  const syncMs = options.syncMs ?? 250
  const listeners = new Map<string, Set<StreamListener>>()
  /** 服务器那头现在确实订着的流（URL 里带的，或 SUBSCRIBE 回了成功）。 */
  const live = new Set<string>()
  /** 这一次连接的 URL 里带了哪些流。 */
  let inUrl: string[] = []
  const inFlight = new Map<number, { add: boolean; streams: string[] }>()
  let nextId = 1
  let syncTimer: ReturnType<typeof setTimeout> | undefined
  let lastSync = 0
  let socket: ReconnectingSocket

  const each = (stream: string, run: (listener: StreamListener) => void) => {
    for (const listener of Array.from(listeners.get(stream) ?? [])) run(listener)
  }

  const scheduleSync = () => {
    if (syncTimer !== undefined || !socket.isOpen()) return
    const wait = Math.max(0, lastSync + syncMs - Date.now())
    syncTimer = setTimeout(sync, wait)
    syncTimer.unref()
  }

  const send = (method: 'SUBSCRIBE' | 'UNSUBSCRIBE', streams: string[]) => {
    for (let at = 0; at < streams.length; at += BATCH) {
      const chunk = streams.slice(at, at + BATCH)
      const id = nextId++
      inFlight.set(id, { add: method === 'SUBSCRIBE', streams: chunk })
      socket.send(JSON.stringify({ method, params: chunk, id }))
    }
  }

  function sync() {
    syncTimer = undefined
    if (!socket.isOpen()) return
    lastSync = Date.now()
    const pendingAdd = new Set<string>()
    const pendingRemove = new Set<string>()
    for (const { add, streams } of inFlight.values())
      for (const stream of streams) (add ? pendingAdd : pendingRemove).add(stream)
    const add = [...listeners.keys()].filter((stream) => !live.has(stream) && !pendingAdd.has(stream))
    const remove = [...live].filter((stream) => !listeners.has(stream) && !pendingRemove.has(stream))
    if (add.length > 0) send('SUBSCRIBE', add)
    if (remove.length > 0) send('UNSUBSCRIBE', remove)
  }

  const handleAck = (id: number, error: string | null) => {
    const sent = inFlight.get(id)
    if (!sent) return
    inFlight.delete(id)
    for (const stream of sent.streams) {
      if (error !== null) {
        if (sent.add)
          each(stream, (listener) =>
            listener.down(
              /*i18n*/ {
                id: 'service.binance.subscribeRefused',
                message: '币安拒绝订阅 {stream}：{error}',
                values: { stream, error },
              },
            ),
          )
      } else if (sent.add) {
        if (listeners.has(stream)) {
          live.add(stream)
          each(stream, (listener) => listener.up(false))
        } else scheduleSync()
      } else {
        live.delete(stream)
        // 退订确认到之前有人又订了同名流：它被当成已上线，服务器那头其实已经退了，要重新订。
        if (listeners.has(stream)) scheduleSync()
      }
    }
  }

  const onMessage = (text: string) => {
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return options.log?.('币安发来的不是 JSON')
    }
    if (typeof value !== 'object' || value === null) return
    const frame = value as {
      stream?: unknown
      data?: unknown
      id?: unknown
      result?: unknown
      code?: unknown
      msg?: unknown
    }
    if (typeof frame.stream === 'string') {
      if (frame.stream === '!serverShutdown' || (frame.data as { e?: unknown } | undefined)?.e === 'serverShutdown') {
        options.log?.('币安通知服务器要关了，换一条连接')
        return socket.restart()
      }
      return each(frame.stream, (listener) => listener.message(frame.data))
    }
    if (typeof frame.id === 'number') {
      const error =
        typeof frame.code === 'number' ? `${frame.code} ${typeof frame.msg === 'string' ? frame.msg : ''}` : null
      return handleAck(frame.id, error)
    }
  }

  socket = createReconnectingSocket(
    {
      url() {
        inUrl = [...listeners.keys()]
        if (inUrl.length === 0) return null
        return `${options.base}/stream?streams=${inUrl.join('/')}`
      },
      backoff: options.backoff,
      idleMs: options.idleMs,
      stableMs: options.stableMs,
      ...(options.network ? { agent: options.network.agent } : {}),
    },
    {
      open(reconnected) {
        if (reconnected) options.onReconnected?.()
        live.clear()
        inFlight.clear()
        for (const stream of inUrl) {
          if (!listeners.has(stream)) continue
          live.add(stream)
          each(stream, (listener) => listener.up(reconnected))
        }
        // 连的时候 URL 里没有的（连接过程中新加的流），和 URL 里有但已经没人要的，在线改。
        scheduleSync()
      },
      message: onMessage,
      close(info) {
        const reason = describeClose(info)
        live.clear()
        inFlight.clear()
        clearTimeout(syncTimer)
        syncTimer = undefined
        options.log?.(textOf(reason))
        for (const stream of Array.from(listeners.keys())) each(stream, (listener) => listener.down(reason))
      },
    },
  )

  // 代理换了：已经连着的是走旧代理建的，马上断开重连（重连时现问当前设置）。连接器活得跟进程一样长，不退订。
  options.network?.onChange(() => {
    if (socket.isOpen()) socket.restart()
  })

  return {
    subscribe(stream, listener) {
      let set = listeners.get(stream)
      if (!set) {
        if (listeners.size >= MAX_STREAMS) {
          queueMicrotask(() =>
            listener.down(
              /*i18n*/ {
                id: 'service.binance.maxStreams',
                message: '一条币安连接最多订 {count} 个流',
                values: { count: MAX_STREAMS },
              },
            ),
          )
          return () => {}
        }
        listeners.set(stream, (set = new Set()))
      }
      set.add(listener)
      if (live.has(stream)) queueMicrotask(() => listeners.get(stream)?.has(listener) && listener.up(false))
      if (socket.isOpen()) scheduleSync()
      else socket.start()
      return () => {
        const current = listeners.get(stream)
        if (!current?.delete(listener)) return
        if (current.size > 0) return
        listeners.delete(stream)
        if (listeners.size === 0) {
          socket.stop()
          live.clear()
          inFlight.clear()
          clearTimeout(syncTimer)
          syncTimer = undefined
        } else scheduleSync()
      }
    },
  }
}

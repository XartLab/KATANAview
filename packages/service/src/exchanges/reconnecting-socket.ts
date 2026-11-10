// SPDX-License-Identifier: AGPL-3.0-only
// 一条会自己重连的 WebSocket 客户端连接（给交易所的行情流用）。管四件事：
// - 断了按指数退避重连（backoff.ts），连上并稳定一段时间以后退避归零；
// - 心跳看门狗：太久没收到任何东西（消息、服务器的 ping 都算）就当连接死了，强制断开重连——半开的连接不会自己报错；
// - 握手被拒的 HTTP 状态单独处理：429 / 418 按 Retry-After 等（不顶着重连把 IP 封了），451 / 403 是地区或防火墙，照最长间隔慢慢试，并把原因报出去；
// - 谁关的：调用方的 close() 不重连；服务器或网络断的才重连。
// 不认识任何交易所的消息格式，只管收发文本；订阅哪些流、断了以后补什么，是上层（binance/stream-hub.ts）的事。

import type { Agent } from 'node:http'
import { WebSocket } from 'ws'
import { backoffDelay, type BackoffOptions } from './backoff.ts'

export type CloseInfo = {
  /** 关闭码；握手没成功或网络直接断了是 1006。 */
  code: number
  reason: string
  /** 握手被拒时的 HTTP 状态。 */
  status?: number
  /** 底层报的错误（连不上、证书、超时一类）。 */
  error?: string
  /** 多久以后重连；null 表示不会重连（调用方已经关了）。 */
  retryInMs: number | null
}

export type SocketHandlers = {
  /** 连上了。reconnected 为 true 表示这不是第一次连上。 */
  open(reconnected: boolean): void
  message(text: string): void
  close(info: CloseInfo): void
}

export type SocketOptions = {
  /** 每次连接时现算网址（要订阅的流会变）；返回 null 表示现在没有要订的，不连。 */
  url(): string | null
  backoff: BackoffOptions
  /** 超过多久没收到任何东西就断开重连，毫秒。币安每 20 秒发一个 ping，所以 45 秒没动静就是不对。 */
  idleMs: number
  /** 连上以后撑过多久才算「稳定」、退避归零，毫秒；防止连上就被踢的循环里一直用最短间隔。 */
  stableMs: number
  /** 握手最多等多久，毫秒。 */
  handshakeMs?: number
  /** 出网的 agent（出网代理，#1609）；不给就直连（连本机的引擎桥）。 */
  agent?: Agent
  /** 看门狗多久看一次，毫秒，默认 idleMs 的四分之一。 */
  checkMs?: number
  now?: () => number
}

export type ReconnectingSocket = {
  /** 开始连（已经在连就什么也不做）。 */
  start(): void
  /** 关掉，不再重连。 */
  stop(): void
  /** 马上断开重连（服务器通知要关了，或上层发现状态不对）。 */
  restart(): void
  send(text: string): boolean
  isOpen(): boolean
}

/** 握手被这些状态拒时，下一次尝试至少等多久（没有 Retry-After 头时）。 */
const REFUSED_WAIT_MS = 60_000

export function createReconnectingSocket(options: SocketOptions, handlers: SocketHandlers): ReconnectingSocket {
  const now = options.now ?? Date.now
  let socket: WebSocket | null = null
  let wanted = false
  let everOpened = false
  let attempt = 0
  let openedAt = 0
  let lastActivity = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setInterval> | undefined
  /** 握手时被拒的状态与等待提示，交给紧接着的 close 事件。 */
  let refused: { status: number; waitMs: number } | undefined
  let failure: string | undefined
  /** restart() 要的是马上重连：下一次 close 不等退避。 */
  let immediate = false

  const clearTimers = () => {
    clearTimeout(retry)
    retry = undefined
    clearInterval(watchdog)
    watchdog = undefined
  }

  const connect = () => {
    retry = undefined
    if (!wanted || socket) return
    const url = options.url()
    if (url === null) return
    refused = undefined
    failure = undefined
    const ws = new WebSocket(url, {
      handshakeTimeout: options.handshakeMs ?? 10_000,
      perMessageDeflate: false,
      ...(options.agent ? { agent: options.agent } : {}),
    })
    socket = ws
    ws.on('open', () => {
      if (socket !== ws) return ws.terminate()
      openedAt = lastActivity = now()
      const reconnected = everOpened
      everOpened = true
      watchdog = setInterval(
        () => {
          if (socket === ws && now() - lastActivity > options.idleMs) ws.terminate()
        },
        options.checkMs ?? Math.max(1, Math.floor(options.idleMs / 4)),
      )
      watchdog.unref()
      handlers.open(reconnected)
    })
    ws.on('message', (data, isBinary) => {
      lastActivity = now()
      if (isBinary || socket !== ws) return
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.from(data as Buffer).toString('utf8')
      handlers.message(text)
    })
    // 服务器的 ping 由 ws 自动回 pong；它也算「还活着」。
    ws.on('ping', () => {
      lastActivity = now()
    })
    ws.on('unexpected-response', (_request, response) => {
      const header = response.headers['retry-after']
      const seconds = Number(Array.isArray(header) ? header[0] : header)
      refused = {
        status: response.statusCode ?? 0,
        waitMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : REFUSED_WAIT_MS,
      }
      // 有 unexpected-response 监听时 ws 不会自己收尾，要我们断：断了才有 close 事件，重连的计划才会走。
      response.resume()
      ws.terminate()
    })
    ws.on('error', (error) => {
      if (!refused) failure = error.message
    })
    ws.on('close', (code, reason) => {
      if (socket !== ws) return
      socket = null
      clearTimers()
      const wasStable = openedAt > 0 && now() - openedAt >= options.stableMs
      if (wasStable) attempt = 0
      openedAt = 0
      let retryInMs: number | null = null
      if (wanted && immediate) retryInMs = 0
      else if (wanted) {
        retryInMs = backoffDelay(attempt, options.backoff)
        attempt += 1
        if (refused && [429, 418].includes(refused.status)) retryInMs = Math.max(retryInMs, refused.waitMs)
      }
      immediate = false
      handlers.close({
        code: refused ? 1006 : code,
        reason: reason.toString('utf8'),
        ...(refused ? { status: refused.status } : {}),
        ...(failure ? { error: failure } : {}),
        retryInMs,
      })
      if (retryInMs !== null && wanted) {
        retry = setTimeout(connect, retryInMs)
      }
    })
  }

  return {
    start() {
      wanted = true
      if (!socket && retry === undefined) connect()
    },
    stop() {
      wanted = false
      clearTimers()
      attempt = 0
      everOpened = false
      const ws = socket
      if (!ws) return
      // 先摘掉再断：close 事件里认的是 socket === ws，摘掉以后它不会再通知上层。
      socket = null
      ws.removeAllListeners()
      ws.on('error', () => {})
      ws.terminate()
    },
    restart() {
      if (!wanted) return
      clearTimeout(retry)
      retry = undefined
      const ws = socket
      if (ws) {
        immediate = true
        ws.terminate()
      } else connect()
    },
    send(text) {
      if (!socket || socket.readyState !== WebSocket.OPEN) return false
      socket.send(text)
      return true
    },
    isOpen: () => socket?.readyState === WebSocket.OPEN,
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// QMT 桥的客户端：本机服务去连桥（桥开端口，token 鉴权），断了退避重连；一条连接上发命令、收回答与推送。
// 连上先发 auth，收到 hello 才算「上线」（上层此时订推送、读当天全量，先订后读：推送与全量之间不漏）。
// 命令回答按 id 对；超时是 'timeout'（下单发出后超时 = 不知道成没成，场所据此标待核实，不重发）；连接断了在途命令是 'closed'。
// 应用层 ping：桥端没有心跳帧，空闲连接靠它保活，也让重连看门狗（半开的连接不会自己报错）有东西可看。

import { createReconnectingSocket, type ReconnectingSocket } from '../reconnecting-socket.ts'
import type { BackoffOptions } from '../backoff.ts'
import { parseFrame, type BridgeEvent, type BridgeHello, type BridgeReply, QMT_PROTOCOL_VERSION } from './protocol.ts'

export type BridgeState = 'connecting' | 'up' | 'down' | 'rejected'

export class BridgeRequestError extends Error {
  readonly kind: 'timeout' | 'closed'
  constructor(kind: 'timeout' | 'closed') {
    super(kind)
    this.name = 'BridgeRequestError'
    this.kind = kind
  }
}

export type BridgeClientOptions = {
  url: string
  token: string
  /** 命令回答最多等多久，毫秒。取 8 秒：xtquant 的下单与全量查询是阻塞调用，局域网往返很快，慢的是 QMT（自定，待真机实测）。 */
  requestMs?: number
  backoff?: BackoffOptions
  /** 多久没收到任何东西就断开重连；ping 每三分之一这么久发一次。 */
  idleMs?: number
  now?: () => number
  log?: (message: string) => void
}

export type BridgeClient = {
  start(): void
  stop(): void
  state(): BridgeState
  hello(): BridgeHello | null
  /** 桥的现在（毫秒）：本机时钟加上 hello 时估出的差；没连过是 null。 */
  bridgeNow(): number | null
  request(frame: Record<string, unknown>): Promise<BridgeReply>
  onEvent(listener: (event: BridgeEvent) => void): () => void
  /** 状态变了（连上收到 hello、断了、被拒）。 */
  onState(listener: (state: BridgeState) => void): () => void
}

export function createBridgeClient(options: BridgeClientOptions): BridgeClient {
  const now = options.now ?? Date.now
  const log = options.log ?? (() => {})
  const requestMs = options.requestMs ?? 8000
  const idleMs = options.idleMs ?? 30_000
  const eventListeners = new Set<(event: BridgeEvent) => void>()
  const stateListeners = new Set<(state: BridgeState) => void>()
  const pending = new Map<
    number,
    { resolve: (reply: BridgeReply) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >()
  let socket: ReconnectingSocket | null = null
  let state: BridgeState = 'connecting'
  let hello: BridgeHello | null = null
  let offset: number | null = null
  let nextId = 1
  let pinger: ReturnType<typeof setInterval> | undefined

  const setState = (next: BridgeState) => {
    if (state === next) return
    state = next
    for (const listener of stateListeners) listener(next)
  }

  const failPending = () => {
    for (const [id, item] of pending) {
      clearTimeout(item.timer)
      item.reject(new BridgeRequestError('closed'))
      pending.delete(id)
    }
  }

  const handle = (text: string) => {
    const frame = parseFrame(text)
    if (!frame) return log('桥发来的帧读不懂，丢掉')
    if (frame.kind === 'hello') {
      if (frame.hello.v !== QMT_PROTOCOL_VERSION) {
        log(`桥的协议版本是 ${frame.hello.v}，这边是 ${QMT_PROTOCOL_VERSION}：不连`)
        setState('rejected')
        socket?.stop()
        return
      }
      hello = frame.hello
      offset = frame.hello.time - now()
      setState('up')
    } else if (frame.kind === 'error') {
      // 目前只有 unauthorized：token 不对，重连也没用，停掉等人改
      log(`桥拒绝了连接：${frame.code}`)
      if (frame.code === 'unauthorized') {
        setState('rejected')
        socket?.stop()
      }
    } else if (frame.kind === 'event') {
      for (const listener of eventListeners) listener(frame.event)
    } else {
      const id = frame.reply.type === 'pong' ? (frame.reply.id ?? null) : frame.reply.id
      const item = id === null ? undefined : pending.get(id)
      if (item) {
        clearTimeout(item.timer)
        pending.delete(id!)
        item.resolve(frame.reply)
      }
    }
  }

  return {
    start() {
      if (socket) return
      socket = createReconnectingSocket(
        {
          url: () => options.url,
          backoff: options.backoff ?? { baseMs: 1000, maxMs: 30_000 },
          idleMs: idleMs * 2,
          stableMs: 10_000,
          ...(options.now ? { now: options.now } : {}),
        },
        {
          open() {
            hello = null
            setState('connecting')
            socket?.send(JSON.stringify({ op: 'auth', token: options.token }))
          },
          message: handle,
          close(info) {
            hello = null
            failPending()
            if (state !== 'rejected') setState('down')
            if (info.error) log(`桥断开：${info.error}`)
          },
        },
      )
      pinger = setInterval(
        () => {
          if (state === 'up') socket?.send(JSON.stringify({ op: 'ping', id: nextId++ }))
        },
        Math.max(1000, Math.round(idleMs / 3)),
      )
      ;(pinger as { unref?: () => void }).unref?.()
      socket.start()
    },
    stop() {
      clearInterval(pinger)
      socket?.stop()
      socket = null
      hello = null
      failPending()
      if (state !== 'rejected') setState('down')
    },
    state: () => state,
    hello: () => hello,
    bridgeNow: () => (offset === null ? null : now() + offset),
    request(frame) {
      return new Promise<BridgeReply>((resolve, reject) => {
        if (state !== 'up' || !socket) return reject(new BridgeRequestError('closed'))
        const id = nextId++
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new BridgeRequestError('timeout'))
        }, requestMs)
        pending.set(id, { resolve, reject, timer })
        if (!socket.send(JSON.stringify({ ...frame, id }))) {
          clearTimeout(timer)
          pending.delete(id)
          reject(new BridgeRequestError('closed'))
        }
      })
    },
    onEvent(listener) {
      eventListeners.add(listener)
      return () => eventListeners.delete(listener)
    },
    onState(listener) {
      stateListeners.add(listener)
      return () => stateListeners.delete(listener)
    },
  }
}

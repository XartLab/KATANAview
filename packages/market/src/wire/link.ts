// SPDX-License-Identifier: AGPL-3.0-only
import {
  ERROR_CODES,
  REASON_CODES,
  WireError,
  type ClientFrame,
  type ErrorCode,
  type OpInput,
  type OpName,
  type Reason,
  type ReasonCode,
  type ServerFrame,
  type Since,
  type Upstream,
} from './protocol.ts'
import type { EngineOpInput, EngineOpName } from './engine.ts'
import { isMessage, type Text } from './message.ts'
import type { TradingOpInput, TradingOpName } from './trading.ts'

// 前端一侧的链路：把「开一条通道」变成线上的帧。这里只有传输无关的核心（帧的编解码与通道的登记）；
// 真正的 WebSocket、换票据、退避重连在前端的 service-link（PR3），测试用内存通道（memory-link.ts）。

export type ChannelHandlers = {
  data(body: unknown): void
  /** 说明文字是消息描述符，翻成界面语言由用的人做（remote.ts 的 translate）。 */
  status(live: boolean, message?: Text): void
  /** 服务说续传补不全，要整张重取（bars.subscribe）。不关心的通道可以不实现。 */
  reset?(): void
  done(): void
  /** 通道出错：服务发来的 error 帧，或者连接断了（code 为 disconnected）。出错就是通道的结束。 */
  error(error: WireError): void
}

export type Channel = { close(): void }

/** 链路上能开的 op：基础表加外部引擎（engine.ts）与交易（trading.ts，决策记录 0029）这两族。 */
export type LinkOpName = OpName | EngineOpName | TradingOpName
export type LinkOpInput<Op extends LinkOpName> = Op extends OpName
  ? OpInput<Op>
  : Op extends EngineOpName
    ? EngineOpInput<Op>
    : Op extends TradingOpName
      ? TradingOpInput<Op>
      : never

export type LinkState = 'up' | 'down'

export type Link = {
  /** 开一条通道。连接断着时通道马上以 disconnected 结束（异步，不在调用栈里回调）。 */
  open<Op extends LinkOpName>(op: Op, params: LinkOpInput<Op>, handlers: ChannelHandlers): Channel
  state(): LinkState
  /**
   * 有人想用这条链路了：惰性的链路（画图 Worker 里的，没人用就不占连接）在这时才去连。订阅看到链路是 down 时先叫醒它再等 up；
   * 只会订阅、不发请求的面板（市场深度）要是没这一步，链路永远等不到「第一个请求」，面板就一直停在「正在等盘口」。
   * 链路本来就连着、或不是惰性的，什么也不做；可以不实现。
   */
  wake?(): void
  /** 连接状态变化时通知；返回取消订阅函数。 */
  onState(listener: (state: LinkState) => void): () => void
}

export type LinkCore = {
  link: Link
  /** 传输层收到一个文本帧。 */
  receive(text: string): void
  /** 传输层连上了。 */
  up(): void
  /** 传输层断了：所有通道以 disconnected 结束。 */
  down(): void
  /** 服务在 hello 里说的版本；还没收到是 null。 */
  hello(): { protocol: number; version: string } | null
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0

function parseProgress(value: unknown): Reason['progress'] | null {
  if (!isRecord(value) || !isCount(value.done)) return null
  if (value.total !== null && !(isCount(value.total) && value.total > 0)) return null
  return { done: value.done, total: value.total }
}

function parseReason(value: unknown): Reason | null {
  if (!isRecord(value) || (typeof value.text !== 'string' && !isMessage(value.text))) return null
  if (typeof value.code !== 'string' || !(REASON_CODES as readonly string[]).includes(value.code)) return null
  const progress = parseProgress(value.progress)
  return {
    code: value.code as ReasonCode,
    text: value.text as Reason['text'],
    ...(progress ? { progress } : {}),
  }
}

function parseSince(value: unknown): Since | null {
  if (!isRecord(value) || typeof value.time !== 'number' || !Number.isFinite(value.time)) return null
  return typeof value.id === 'string' ? { time: value.time, id: value.id } : null
}

function parseUpstream(value: unknown): Upstream | null {
  if (!isRecord(value)) return null
  const upstream: Upstream = {
    ...(typeof value.code === 'string' && value.code !== '' ? { code: value.code } : {}),
    ...(typeof value.status === 'number' && Number.isFinite(value.status) ? { status: value.status } : {}),
  }
  return upstream.code === undefined && upstream.status === undefined ? null : upstream
}

/** 认不得的帧（未知类型、缺字段）一律忽略：客户端宽松，服务以后加帧类型不会弄坏旧界面。 */
export function parseServerFrame(text: string): ServerFrame | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(value) || typeof value.type !== 'string') return null
  const id = typeof value.id === 'string' ? value.id : null
  switch (value.type) {
    case 'hello':
      return typeof value.protocol === 'number' && typeof value.version === 'string'
        ? { type: 'hello', protocol: value.protocol, version: value.version }
        : null
    case 'data':
      return id === null ? null : { type: 'data', id, body: value.body }
    case 'status':
      return id !== null && typeof value.live === 'boolean'
        ? {
            type: 'status',
            id,
            live: value.live,
            ...(typeof value.message === 'string' || isMessage(value.message) ? { message: value.message } : {}),
          }
        : null
    case 'reset':
      return id === null ? null : { type: 'reset', id }
    case 'done':
      return id === null ? null : { type: 'done', id }
    case 'error': {
      if (id === null || typeof value.code !== 'string' || typeof value.message !== 'string') return null
      // 认不得的错误代码当 internal：服务以后加代码，旧界面照样结束这条通道。
      const code: ErrorCode = (ERROR_CODES as readonly string[]).includes(value.code)
        ? (value.code as ErrorCode)
        : 'internal'
      const reason = parseReason(value.reason)
      const since = parseSince(value.since)
      const upstream = parseUpstream(value.upstream)
      return {
        type: 'error',
        id,
        code,
        message: value.message,
        ...(reason ? { reason } : {}),
        ...(since ? { since } : {}),
        ...(upstream ? { upstream } : {}),
      }
    }
    case 'pong':
      return { type: 'pong' }
    default:
      return null
  }
}

export function createLinkCore(send: (text: string) => void): LinkCore {
  const channels = new Map<string, ChannelHandlers>()
  const listeners = new Set<(state: LinkState) => void>()
  let state: LinkState = 'down'
  let hello: { protocol: number; version: string } | null = null
  let counter = 0

  const setState = (next: LinkState) => {
    if (next === state) return
    state = next
    for (const listener of listeners) listener(next)
  }
  const frame = (value: ClientFrame) => send(JSON.stringify(value))

  const link: Link = {
    open(op, params, handlers) {
      const id = String(++counter)
      if (state === 'down') {
        queueMicrotask(() => handlers.error(new WireError('disconnected', '本机服务已断开')))
        return { close() {} }
      }
      channels.set(id, handlers)
      frame({ type: 'open', id, op, params: params as Record<string, unknown> })
      return {
        close() {
          // 已经结束的通道不再发 close（服务那边也已经收尾了）。
          if (channels.delete(id) && state === 'up') frame({ type: 'close', id })
        },
      }
    },
    state: () => state,
    onState(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }

  return {
    link,
    receive(text) {
      const message = parseServerFrame(text)
      if (!message) return
      if (message.type === 'hello') {
        hello = { protocol: message.protocol, version: message.version }
        return
      }
      if (message.type === 'pong') return
      const handlers = channels.get(message.id)
      // 通道已经结束时还在途的消息忽略（照 Hose）。
      if (!handlers) return
      switch (message.type) {
        case 'data':
          handlers.data(message.body)
          break
        case 'status':
          handlers.status(message.live, message.message)
          break
        case 'reset':
          handlers.reset?.()
          break
        case 'done':
          channels.delete(message.id)
          handlers.done()
          break
        case 'error':
          channels.delete(message.id)
          handlers.error(new WireError(message.code, message.message, message.reason, message.since, message.upstream))
          break
      }
    },
    up: () => setState('up'),
    down() {
      const ended = [...channels.values()]
      channels.clear()
      hello = null
      setState('down')
      for (const handlers of ended) handlers.error(new WireError('disconnected', '本机服务已断开'))
    },
    hello: () => hello,
  }
}

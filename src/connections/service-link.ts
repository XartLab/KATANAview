// SPDX-License-Identifier: AGPL-3.0-only
// 前端到本机服务的行情链路（#324，决策记录 0020）：换一次性票据、建 WebSocket、等 hello、心跳、断了按退避重连。
// 线上的帧怎么编解码、通道怎么登记在市场包的 wire（createLinkCore，跟本机服务共用一份）；这里只管传输。
// 不碰 React 与 DOM，主线程和两个 Worker 里都能跑：每个线程各一条链路、各一条 WebSocket、各自重连（图表包决策记录 0006 的「各订各的」）。
// token 只在这个线程的内存里：换票据时放 Authorization 头，不进 URL、WebSocket、日志（local-service.md）。
//
// 链路对象（link）在换端点、重连之间是同一个：订阅者（createRemoteSource）靠它的 onState 在连上后按 since 重订。
// 请求在连接还没建好（换票据、握手中）时不立刻失败，排着队等连上；连不上才以 disconnected 结束，带上原因。
//
// hello 里的协议版本和界面的不一样：不重试（重试也一样），状态是 incompatible，带「服务是几、界面要几」；连接窗里写着。

import { textOf, type Text } from '../i18n/text'
import { msg, t } from '@lingui/core/macro'
import {
  createLinkCore,
  parseServerFrame,
  PROTOCOL_VERSION,
  SUBPROTOCOL,
  TICKET_SUBPROTOCOL_PREFIX,
  WireError,
  type Channel,
  type ChannelHandlers,
  type Link,
  type LinkOpInput,
  type LinkOpName,
} from '@katanaview/market/wire'
import type { ServiceEndpoint } from './local-service'

export type ServiceLinkState =
  /** 没有服务的地址（浏览器里没起服务）：空态，不是错误。 */
  | { status: 'idle' }
  /** 有地址，但这条链路是惰性的（Worker），还没人要用。 */
  | { status: 'waiting' }
  | { status: 'connecting' }
  | { status: 'up'; version: string }
  /** 断了或没连上，等退避时间到了重连。 */
  | { status: 'retrying'; message: Text }
  /** 服务的协议版本和界面不一样：不重试。 */
  | { status: 'incompatible'; message: Text }
  /** 服务不认这个 token 或来源：不重试，等主线程给新的地址。 */
  | { status: 'rejected'; message: Text }

/** WebSocket 用到的那一点（测试用假的）。 */
export type SocketLike = {
  readonly protocol: string
  send(text: string): void
  close(code?: number, reason?: string): void
  onopen: (() => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: (() => void) | null
  onerror: (() => void) | null
}

export type ServiceLinkOptions = {
  /** 惰性：有通道要开时才连（Worker 用，没用到行情的页面不白占一条连接）；默认有地址就连。 */
  lazy?: boolean
  webSocket?: new (url: string, protocols: string[]) => SocketLike
  fetchImpl?: typeof fetch
  /** 退避：第一次重连等多久、最长等多久（毫秒）。 */
  backoff?: { initialMs: number; maxMs: number }
}

export type ServiceLink = {
  /** 稳定的链路对象：换地址、重连都是它。 */
  link: Link
  /** 设服务的地址与 token（null 是没有服务）。同一个地址再设一遍无事。 */
  setEndpoint(endpoint: ServiceEndpoint | null): void
  endpoint(): ServiceEndpoint | null
  state(): ServiceLinkState
  subscribe(listener: () => void): () => void
}

export const HEARTBEAT_MS = 10_000
/** 这么久没收到任何帧（pong 也算）就当连接死了：服务那头 30 秒没帧会自己关，这里先走一步。 */
export const SILENCE_MS = 25_000
export const HELLO_TIMEOUT_MS = 5_000
const DEFAULT_BACKOFF = { initialMs: 500, maxMs: 10_000 }

// 状态文字：函数，切语言后下一次取就是新的（状态里存的 message 仍是创建时的语言）。
const notConnected = () => msg`未连接本机服务`
const disconnected = () => msg`本机服务已断开`

type Parked = {
  op: LinkOpName
  params: unknown
  handlers: ChannelHandlers
  channel: Channel | null
  closed: boolean
}

const websocketUrl = (endpoint: ServiceEndpoint) => `${endpoint.url.replace(/^http/, 'ws')}/ws`

export function createServiceLink(options: ServiceLinkOptions = {}): ServiceLink {
  const backoff = options.backoff ?? DEFAULT_BACKOFF
  const doFetch = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const Socket = options.webSocket ?? (WebSocket as unknown as new (url: string, protocols: string[]) => SocketLike)

  let endpoint: ServiceEndpoint | null = null
  let state: ServiceLinkState = { status: 'idle' }
  let wanted = !options.lazy
  // 每次换地址、每次新的连接尝试加一：旧的尝试回来的东西不再生效。
  let generation = 0
  let socket: SocketLike | null = null
  let failures = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let helloTimer: ReturnType<typeof setTimeout> | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined
  // 上一帧以来过了几次心跳。按心跳次数算静默，不按 Date.now()：墙上时钟会跳（系统校时、睡眠，测试里拨时间），
  // 一跳就把活着的连接当成死了。
  let silentBeats = 0
  const parked: Parked[] = []
  const listeners = new Set<() => void>()

  const core = createLinkCore((text) => socket?.send(text))

  const setState = (next: ServiceLinkState) => {
    state = next
    for (const listener of listeners) listener()
  }

  const reasonOf = (current: ServiceLinkState): Text => {
    switch (current.status) {
      case 'idle':
        return notConnected()
      case 'retrying':
      case 'incompatible':
      case 'rejected':
        return current.message
      default:
        return disconnected()
    }
  }

  /** 排着队的请求：连上了就按先后开出去，连不上就带原因结束。 */
  const flush = () => {
    for (const item of parked.splice(0)) {
      if (item.closed) continue
      item.channel = core.link.open(item.op, item.params as LinkOpInput<typeof item.op>, item.handlers)
    }
  }
  const failParked = (message: Text) => {
    for (const item of parked.splice(0)) {
      if (item.closed) continue
      queueMicrotask(() => item.handlers.error(new WireError('disconnected', textOf(message))))
    }
  }

  const clearTimers = () => {
    clearTimeout(retryTimer)
    clearTimeout(helloTimer)
    clearInterval(heartbeat)
    retryTimer = helloTimer = heartbeat = undefined
  }

  /** 丢掉当前的连接（不再听它的任何事件）。 */
  const drop = () => {
    generation += 1
    clearTimers()
    const old = socket
    socket = null
    if (old) {
      old.onopen = old.onmessage = old.onclose = old.onerror = null
      try {
        old.close(1000)
      } catch {
        // 已经关了。
      }
    }
    core.down()
  }

  const retry = (message: Text) => {
    const mine = generation
    failures += 1
    const delay = Math.min(backoff.maxMs, backoff.initialMs * 2 ** (failures - 1))
    setState({ status: 'retrying', message })
    failParked(message)
    retryTimer = setTimeout(() => {
      if (mine === generation) void connect()
    }, delay)
  }

  const terminal = (next: ServiceLinkState & { status: 'incompatible' | 'rejected' }) => {
    drop()
    setState(next)
    failParked(next.message)
  }

  async function connect(): Promise<void> {
    const target = endpoint
    if (!target) return
    generation += 1
    const mine = generation
    setState({ status: 'connecting' })

    let ticket: string
    try {
      const reply = await doFetch(`${target.url}/ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${target.token}` },
        cache: 'no-store',
      })
      if (mine !== generation) return
      if (reply.status === 401)
        return terminal({ status: 'rejected', message: msg`本机服务重启过，界面手里的凭据已失效` })
      if (reply.status === 403)
        return terminal({ status: 'rejected', message: msg`本机服务拒绝了这个页面的来源或地址` })
      if (!reply.ok) return retry(msg`本机服务换票据回了 ${reply.status}`)
      const body = (await reply.json()) as { ticket?: unknown }
      if (mine !== generation) return
      if (typeof body.ticket !== 'string' || body.ticket === '') return retry(msg`本机服务换票据的回答不对`)
      ticket = body.ticket
    } catch {
      if (mine !== generation) return
      return retry(msg`连不上本机服务`)
    }

    let opened: SocketLike
    try {
      opened = new Socket(websocketUrl(target), [SUBPROTOCOL, `${TICKET_SUBPROTOCOL_PREFIX}${ticket}`])
    } catch {
      return retry(msg`连不上本机服务`)
    }
    socket = opened
    let greeted = false
    helloTimer = setTimeout(() => {
      if (mine === generation && !greeted) {
        drop()
        retry(msg`本机服务没有打招呼`)
      }
    }, HELLO_TIMEOUT_MS)

    opened.onmessage = ({ data }) => {
      if (mine !== generation || typeof data !== 'string') return
      silentBeats = 0
      if (greeted) return core.receive(data)
      const frame = parseServerFrame(data)
      if (frame?.type !== 'hello') return
      greeted = true
      clearTimeout(helloTimer)
      if (frame.protocol !== PROTOCOL_VERSION) {
        return terminal({
          status: 'incompatible',
          message: msg`本机服务和界面的版本对不上（服务 ${frame.protocol}，界面 ${PROTOCOL_VERSION}）：请把两边更新到同一个版本`,
        })
      }
      if (opened.protocol !== SUBPROTOCOL) {
        drop()
        return retry(msg`本机服务没有选中约定的子协议`)
      }
      core.receive(data)
      failures = 0
      core.up()
      setState({ status: 'up', version: frame.version })
      silentBeats = 0
      heartbeat = setInterval(() => {
        if (mine !== generation) return
        silentBeats += 1
        if (silentBeats * HEARTBEAT_MS > SILENCE_MS) {
          drop()
          retry(msg`本机服务没有回应`)
        } else opened.send('{"type":"ping"}')
      }, HEARTBEAT_MS)
      flush()
    }
    opened.onclose = () => {
      if (mine !== generation) return
      drop()
      retry(greeted ? disconnected() : msg`连不上本机服务`)
    }
    opened.onerror = () => {
      // 紧接着会有 close，在那里处理。
    }
  }

  const connectIfWanted = () => {
    if (!endpoint) return
    if (!wanted) return setState({ status: 'waiting' })
    void connect()
  }

  const wake = () => {
    if (wanted) return
    wanted = true
    if (endpoint && state.status === 'waiting') connectIfWanted()
  }

  const link: Link = {
    open(op, params, handlers) {
      if (core.link.state() === 'up') return core.link.open(op, params, handlers)
      wake()
      if (state.status === 'connecting' || state.status === 'waiting') {
        const item: Parked = { op, params, handlers, channel: null, closed: false }
        parked.push(item)
        return {
          close() {
            item.closed = true
            item.channel?.close()
          },
        }
      }
      const message = textOf(reasonOf(state))
      queueMicrotask(() => handlers.error(new WireError('disconnected', message)))
      return { close() {} }
    },
    state: () => core.link.state(),
    wake,
    onState: (listener) => core.link.onState(listener),
  }

  return {
    link,
    setEndpoint(next) {
      if (next?.url === endpoint?.url && next?.token === endpoint?.token) return
      drop()
      failures = 0
      endpoint = next
      if (!next) {
        setState({ status: 'idle' })
        failParked(notConnected())
        return
      }
      connectIfWanted()
    },
    endpoint: () => endpoint,
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export type ServiceLinkView = {
  led: 'off' | 'on' | 'ok' | 'warn' | 'danger'
  label: string
  detail: string
}

/** 行情通道怎么说（本机服务的状态弹出层用；idle 是没有服务，不列这一行）。 */
export function describeServiceLink(state: ServiceLinkState): ServiceLinkView | null {
  switch (state.status) {
    case 'idle':
      return null
    case 'waiting':
      return { led: 'on', label: t`行情通道待用`, detail: t`有数据源用到本机服务时才连` }
    case 'connecting':
      return { led: 'on', label: t`行情通道连接中`, detail: t`正在连接本机服务的行情通道…` }
    case 'up':
      return { led: 'ok', label: t`行情通道已连上`, detail: t`服务版本 ${state.version}` }
    case 'retrying':
      return { led: 'warn', label: t`行情通道已断开`, detail: t`${textOf(state.message)}，稍后自动重连` }
    case 'incompatible':
      return { led: 'danger', label: t`行情通道版本不符`, detail: textOf(state.message) }
    case 'rejected':
      return { led: 'danger', label: t`行情通道被本机服务拒绝`, detail: textOf(state.message) }
  }
}

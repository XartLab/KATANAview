// SPDX-License-Identifier: AGPL-3.0-only
import type { Agent } from 'node:http'
import { WebsocketClient } from 'okx-api'
import type { Network } from '../../network/network.ts'
import type { OkxLinkState, OkxPush, OkxTopic } from './types.ts'

// OKX 的 WebSocket 只经这里：okx-api 的 WebsocketClient 管连接、心跳（ping 10 秒 / pong 2 秒超时）、断线重连与重订、公有 / business 端点按通道分流
// （okx-api@3.2.6 的 websocket-client.js、util/BaseWSClient.js、util/websocket-util.js，2026-10-20 读）。
// 它不管盘口：增量、序号、校验和在 book.ts / depth.ts。这里在它上面加两件事：同一主题多个订阅者共用一次订阅（引用计数）；
// 「重订」一个主题（退订再订，服务端会重新发整本）。没有任何登录、密钥、私有通道。

export type OkxStream = {
  /** 订阅一个主题的推送；返回取消订阅函数（最后一个订阅者走了才真退订）。 */
  subscribe(topic: OkxTopic, on: (push: OkxPush) => void): () => void
  /** 这个主题现在有几个订阅者（盘口后来者要靠它知道自己没赶上整本）。 */
  subscribers(topic: OkxTopic): number
  /** 退订再订同一个主题：服务端会重发整本（盘口校验失败 / 断档时用）。没人订的主题不动。 */
  resubscribe(topic: OkxTopic): void
  /** 底层连接的状态变化：所有连接都连着是 up，有一条断了 / 正在重连是 down；只在状态变了时通知。从没连过时没有事件。 */
  onLink(listener: (state: OkxLinkState) => void): () => void
  close(): void
}

export type OkxStreamOptions = {
  /** 连别处（开发 / 测试里的假 OKX）；不给就是 OKX 官方端点（公有、business 由 okx-api 按通道挑）。 */
  wsUrl?: string
  /** 连模拟盘的公开行情（okx-api 挑 wspap 端点）；给了 wsUrl 时不起作用。 */
  demo?: boolean
  /** 断线后多久重连，毫秒（okx-api 默认 500）。 */
  reconnectMs?: number
  /** 心跳间隔、等 pong 的时间，毫秒（okx-api 默认 10000、2000）。 */
  pingMs?: number
  pongMs?: number
  /** okx-api 自己的日志（连接、重连）往哪写；默认只留错误。 */
  log?: (message: string, detail?: unknown) => void
  /** 出网代理（#1609）：连官方时 WebSocket 经它的 agent；代理设置变了，已连上的连接自己断开重连。 */
  network?: Network
  /** 建连用的 agent（建连限速，paced-agent.ts）；给了就不用 network 的那个。 */
  agent?: Agent
}

/**
 * 代理设置变了，让 okx-api 的 WebSocket 客户端换路重连（#1609）。已经连上的断开，okx-api 在断开后按自己的重连与重订走；
 * 握手到一半的（比如旧代理接了 TCP 却不回话，okx-api 没有握手超时，会一直卡在连接中）也直接终止，不然要一直等旧代理。
 * 已经断了在等重连计时器的不用管：下一次尝试现问当前设置。okx-api 的 WsStore 没有公开「终止」，握手中的那条直接调 ws 的 terminate（Node 的 ws）。
 * okx-api@3.2.8 的 BaseWSClient.executeReconnectableClose 与 getWsStore 是公开方法（2026-11-06 读）。账户的私有流（account/stream.ts）也用它。
 */
export function reconnectAll(client: WebsocketClient) {
  const store = client.getWsStore()
  for (const key of store.getKeys()) {
    if (store.isWsOpen(key)) client.executeReconnectableClose(key, 'proxy settings changed')
    else (store.getWs(key) as { terminate?: () => void } | undefined)?.terminate?.()
  }
}

export const topicKey = (topic: OkxTopic) => `${topic.channel}:${topic.instId}`

type DataEvent = {
  arg?: { channel?: string; instId?: string; instType?: string }
  action?: string
  data?: unknown
}

export function createOkxStream(options: OkxStreamOptions = {}): OkxStream {
  const log = options.log ?? ((message, detail) => console.error(`[okx] ${message}`, detail ?? ''))
  const agent = options.agent ?? (options.wsUrl ? undefined : options.network?.agent)
  const client = new WebsocketClient(
    {
      demoTrading: options.demo === true,
      ...(options.wsUrl ? { wsUrl: options.wsUrl } : {}),
      ...(agent ? { wsOptions: { agent } } : {}),
      ...(options.reconnectMs === undefined ? {} : { reconnectTimeout: options.reconnectMs }),
      ...(options.pingMs === undefined ? {} : { pingInterval: options.pingMs }),
      ...(options.pongMs === undefined ? {} : { pongTimeout: options.pongMs }),
    },
    { trace: () => {}, info: () => {}, error: (message: unknown, detail: unknown) => log(String(message), detail) },
  )

  const handlers = new Map<string, Set<(push: OkxPush) => void>>()
  const topics = new Map<string, OkxTopic>()
  const linkListeners = new Set<(state: OkxLinkState) => void>()
  let closed = false

  const deliver = (key: string, push: OkxPush) => {
    for (const handler of handlers.get(key) ?? []) handler(push)
  }
  const failed = (topic: OkxTopic) => (error: unknown) => {
    // 订阅被拒（例如品种不存在）：告诉这个主题的订阅者，不吞掉。
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 上游没给说明时的兜底，和 OKX 的原话一样作为占位符的值发出，不翻译
    const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '订阅被 OKX 拒绝'
    deliver(topicKey(topic), { kind: 'error', message })
  }
  const send = (action: 'subscribe' | 'unsubscribe', topic: OkxTopic) => {
    if (closed) return
    // okx-api 的类型按通道名收窄（几百种），我们的通道名是字符串，所以这里收一道类型。
    const arg = (
      topic.byInstType
        ? { channel: topic.channel, instType: topic.instId }
        : { channel: topic.channel, instId: topic.instId }
    ) as Parameters<WebsocketClient['subscribe']>[0]
    for (const pending of action === 'subscribe' ? client.subscribe(arg) : client.unsubscribe(arg))
      Promise.resolve(pending).catch(failed(topic))
  }
  // 每条连接（okx-api 的 wsKey：K 线走 business，其余走公有）现在连着没有。两条都连着才算 up：一条重连上了另一条可能还断着；
  // 主动关掉的那条（close）从表里拿掉，不再拖着别的。只在合起来的状态变了时通知（#1754）。
  const connected = new Map<string, boolean>()
  let reported: OkxLinkState | null = null
  const link = (event: unknown, up: boolean | null) => {
    const wsKey = (event as { wsKey?: string } | undefined)?.wsKey ?? ''
    if (up === null) connected.delete(wsKey)
    else connected.set(wsKey, up)
    const state: OkxLinkState = connected.size > 0 && [...connected.values()].every(Boolean) ? 'up' : 'down'
    if (state === reported) return
    reported = state
    for (const listener of linkListeners) listener(state)
  }

  client.on('update', (event: unknown) => {
    const { arg, action, data } = event as DataEvent
    if (!arg?.channel || !Array.isArray(data)) return
    // 按产品类型订的通道（liquidation-orders）推送的 arg 里没有 instId，只有 instType。
    const id = arg.instId ?? arg.instType
    if (!id) return
    deliver(topicKey({ channel: arg.channel, instId: id }), {
      kind: 'data',
      action: action === 'snapshot' || action === 'update' ? action : undefined,
      data,
    })
  })
  // 代理换了：已经连着的连接是走旧代理建的，断开让 okx-api 重连（重连时现问当前设置）；还没连上的下一次尝试自己就用新设置。
  const unwatch = !options.wsUrl ? options.network?.onChange(() => reconnectAll(client)) : undefined
  client.on('open', (event: unknown) => link(event, true))
  client.on('reconnected', (event: unknown) => link(event, true))
  client.on('close', (event: unknown) => link(event, null))
  client.on('reconnect', (event: unknown) => link(event, false))

  return {
    subscribe(topic, on) {
      const key = topicKey(topic)
      let set = handlers.get(key)
      if (!set) handlers.set(key, (set = new Set()))
      set.add(on)
      if (!topics.has(key)) {
        topics.set(key, topic)
        send('subscribe', topic)
      }
      return () => {
        const current = handlers.get(key)
        current?.delete(on)
        if (current && current.size === 0) {
          handlers.delete(key)
          topics.delete(key)
          send('unsubscribe', topic)
        }
      }
    },
    subscribers: (topic) => handlers.get(topicKey(topic))?.size ?? 0,
    resubscribe(topic) {
      if (!topics.has(topicKey(topic))) return
      send('unsubscribe', topic)
      send('subscribe', topic)
    },
    onLink(listener) {
      linkListeners.add(listener)
      return () => {
        linkListeners.delete(listener)
      }
    },
    close() {
      if (closed) return
      closed = true
      unwatch?.()
      handlers.clear()
      topics.clear()
      linkListeners.clear()
      client.closeAll(true)
    },
  }
}

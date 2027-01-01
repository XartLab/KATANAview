// SPDX-License-Identifier: AGPL-3.0-only
import type { Agent } from 'node:http'
import { WebsocketClient } from 'okx-api'
import type { Network } from '../../../network/network.ts'
import type { OkxLinkState } from '../types.ts'
import { reconnectAll } from '../stream.ts'
import { redact, type OkxCredentials } from './credentials.ts'
import { classifyFailure } from './rest.ts'
import type { OkxBalanceAndPositionRaw, OkxPrivatePush } from './types.ts'

// OKX 账户的私有 WebSocket 只经这里：okx-api 的 WebsocketClient 管连接、登录（连上就登录）、心跳、断线重连与重订
// （okx-api@3.2.6 的 websocket-client.js、util/BaseWSClient.js，2026-10-20 读）。这里订三个私有频道：account（余额）、
// positions（持仓）、orders（委托，里面带着每一笔成交）、orders-algo（条件单的状态，#1702：它只在 business 端点上，okx-api 为它另开一条连接）。只读：没有 WebSocket 下单（okx-api 的 WebsocketAPIClient 不引用）。
//
// 密钥只在这里的 WebsocketClient 里。它的日志会把 apiKey 打出来（认证失败时：「Account with key … could not be authenticated」），
// 登录请求的对象里还有签名和口令，所以日志函数只收文字、先脱敏、不收它附带的细节对象。

export type OkxPrivateStream = {
  /** 开始连接并订阅；on 收三个频道的推送，以及登录 / 订阅被拒。只能调一次。 */
  start(on: (push: OkxPrivatePush) => void): void
  /** up = 已登录且三个频道都订上了（这时再读 REST，推送与快照之间不会漏）；down = 断了或还没连上。 */
  onLink(listener: (state: OkxLinkState) => void): () => void
  close(): void
}

export type OkxPrivateStreamOptions = {
  credentials: OkxCredentials
  /** 默认 demo；live 连实盘私有端点。 */
  env?: 'demo' | 'live'
  /** 连别处（开发 / 测试里的假 OKX）；不给就是 OKX 官方的私有端点（okx-api 按 demoTrading 自己挑模拟盘或实盘）。 */
  wsUrl?: string
  reconnectMs?: number
  pingMs?: number
  pongMs?: number
  /** okx-api 的日志往哪写（已脱敏的文字）。 */
  log?: (message: string) => void
  /** 出网代理（#1609）：连官方时 WebSocket 经它的 agent；代理设置变了，已连上的连接自己断开重连。 */
  network?: Network
  /** 建连用的 agent（建连限速，paced-agent.ts）；给了就不用 network 的那个。 */
  agent?: Agent
}

const CHANNELS = ['account', 'balance_and_position', 'positions', 'orders', 'orders-algo', 'algo-advance'] as const
/** OKX v5 balance_and_position 文档中对应转入转出交易账户的 eventType。 */
const TRANSFER_EVENTS = new Set(['transfer', 'deposit', 'withdraw'])
type Channel = (typeof CHANNELS)[number]

type PrivateEvent = {
  event?: string
  arg?: { channel?: string }
  data?: unknown
  code?: string
  msg?: string
  /** okx-api 给每个事件标上是哪条连接（private、business 各一条）。 */
  wsKey?: string
}

/**
 * okx-api 要的日志对象：只留 error，只收第一个参数（文字），先脱敏再写出去。
 * 它别的参数是调试用的对象（连接标识、出错的原始对象，登录失败时那里面有请求），一概不写；trace 与 info 里有订阅内容，也不写。
 */
export function createRedactingLogger(log: (message: string) => void, credentials: OkxCredentials) {
  return {
    trace: () => {},
    info: () => {},
    error: (message: unknown) => log(redact(String(message), credentials)),
  }
}

export function createOkxPrivateStream(options: OkxPrivateStreamOptions): OkxPrivateStream {
  const { credentials } = options
  const log = options.log ?? ((message) => console.error(`[okx-account] ${message}`))
  const logger = createRedactingLogger(log, credentials)
  const agent = options.agent ?? (options.wsUrl ? undefined : options.network?.agent)
  const client = new WebsocketClient(
    {
      accounts: [{ apiKey: credentials.apiKey, apiSecret: credentials.apiSecret, apiPass: credentials.passphrase }],
      demoTrading: options.env !== 'live',
      ...(options.wsUrl ? { wsUrl: options.wsUrl } : {}),
      ...(agent ? { wsOptions: { agent } } : {}),
      ...(options.reconnectMs === undefined ? {} : { reconnectTimeout: options.reconnectMs }),
      ...(options.pingMs === undefined ? {} : { pingInterval: options.pingMs }),
      ...(options.pongMs === undefined ? {} : { pongTimeout: options.pongMs }),
    },
    logger,
  )

  const linkListeners = new Set<(state: OkxLinkState) => void>()
  // 订上的频道 → 订上它的那条连接。orders-algo 走 business 连接，其余三个走 private 连接，两条各断各的、各自重订：
  // 一条断了只清它自己的频道，否则另一条上的订阅没人重订，link 就一直是 down（#1754）。
  const confirmed = new Map<Channel, string | undefined>()
  let on: ((push: OkxPrivatePush) => void) | null = null
  let linked: OkxLinkState = 'down'
  let closed = false

  const link = (state: OkxLinkState) => {
    if (linked === state) return
    linked = state
    for (const listener of linkListeners) listener(state)
  }
  const refuse = (event: PrivateEvent | undefined) => {
    const code = typeof event?.code === 'string' ? event.code : 'unknown'
    // OKX 的话原样给出去（不含密钥：是 OKX 对错误的说明），先脱敏再说。
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- OKX 没给说明时的兜底，和 OKX 的原话一样作为占位符的值发出，不翻译
    const message = redact(typeof event?.msg === 'string' ? event.msg : 'OKX 拒绝了请求', credentials)
    on?.({ kind: classifyFailure(code) === 'auth' ? 'rejected' : 'failed', code, message })
  }

  client.on('update', (raw: unknown) => {
    const event = raw as PrivateEvent
    const channel = event.arg?.channel
    if (!Array.isArray(event.data)) return
    if (channel === 'account') on?.({ kind: 'balance', data: event.data as never })
    else if (channel === 'balance_and_position') {
      const rows = event.data as OkxBalanceAndPositionRaw[]
      const funding = rows.filter((row) => row?.eventType === 'funding_fee')
      if (funding.length > 0) on?.({ kind: 'funding', data: funding })
      const transfer = rows.filter((row) => row?.eventType !== undefined && TRANSFER_EVENTS.has(row.eventType))
      if (transfer.length > 0) on?.({ kind: 'transfer', data: transfer })
    } else if (channel === 'positions') on?.({ kind: 'positions', data: event.data as never })
    else if (channel === 'orders') on?.({ kind: 'orders', data: event.data as never })
    else if (channel === 'orders-algo' || channel === 'algo-advance') on?.({ kind: 'algo', data: event.data as never })
  })
  client.on('response', (raw: unknown) => {
    const event = raw as PrivateEvent
    const channel = event.arg?.channel as Channel | undefined
    if (event.event !== 'subscribe' || !channel || !CHANNELS.includes(channel)) return
    confirmed.set(channel, event.wsKey)
    if (confirmed.size === CHANNELS.length) link('up')
  })
  client.on('exception', (raw: unknown) => refuse(raw as PrivateEvent))
  const down = (raw: unknown) => {
    const wsKey = (raw as PrivateEvent | undefined)?.wsKey
    for (const [channel, key] of confirmed) if (wsKey === undefined || key === wsKey) confirmed.delete(channel)
    link('down')
  }
  client.on('close', down)
  client.on('reconnect', down)
  // 代理换了：已经连着的连接是走旧代理建的，断开让 okx-api 重连（重连时现问当前设置，登录与订阅它自己重做）。
  const unwatch = !options.wsUrl ? options.network?.onChange(() => reconnectAll(client)) : undefined

  return {
    start(handler) {
      if (on || closed) return
      on = handler
      for (const channel of CHANNELS) {
        // okx-api 的类型按通道名收窄（几百种），这里收一道类型。account 与 balance_and_position 不带 instType；positions、orders 要 instType：ANY。
        const arg = (
          channel === 'account' || channel === 'balance_and_position' ? { channel } : { channel, instType: 'ANY' }
        ) as Parameters<WebsocketClient['subscribe']>[0]
        for (const pending of client.subscribe(arg))
          Promise.resolve(pending).catch((error: unknown) => refuse(error as PrivateEvent))
      }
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
      on = null
      linkListeners.clear()
      client.closeAll(true)
    },
  }
}

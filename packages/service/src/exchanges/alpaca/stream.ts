// SPDX-License-Identifier: AGPL-3.0-only
// Alpaca 行情 WebSocket 的连接：整个连接器只有这一条连接（Alpaca 多数套餐同一个端点只许一条，第二条回 406，endpoints.ts 的出处），
// 多个订阅者共用（refcount）：按「频道 + 符号」订阅，消息路由给各自的监听者；订阅变了就用 subscribe / unsubscribe 在线改，最后一个监听者走了就关连接。
// 握手：连上收到 {"T":"success","msg":"connected"} 以后发 auth，回 authenticated 以后把现有订阅一次订上，回的 subscription 消息列着服务器实际订上的
// （超出符号数上限的订阅会被拒：405，只回错误；一批被拒就拆成一个一个重订，订不上的监听者收到 down，原因里写套餐的上限）。
// 406（同账号已在别处连着）、404、407 之后服务器会关连接，原因留着当关闭时的说明，用户看到的是「已在别处连着」而不只是「断开」。
// 密钥只在 auth 消息里发一次（auth 的内容不进日志）；鉴权失败（402）不再重连：密钥不对，重连只会刷屏，报给上层（manager 把连接标成被拒）。
// 断了按退避重连（reconnecting-socket.ts），重连上以后重新订，并告诉监听者「这是重连」，它们据此去 REST 补断开期间错过的数据。

import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import type { Network } from '../../network/network.ts'
import type { BackoffOptions } from '../backoff.ts'
import { createReconnectingSocket, type CloseInfo, type ReconnectingSocket } from '../reconnecting-socket.ts'
import type { CredentialSource } from './credentials.ts'
import type { AlpacaEndpoints } from './endpoints.ts'

export type Channel = 'trades' | 'quotes' | 'bars' | 'dailyBars'
const CHANNELS: readonly Channel[] = ['trades', 'quotes', 'bars', 'dailyBars']
/** 消息类型 T → 频道（updatedBars 的 u 这一版不订）。 */
const CHANNEL_OF_TYPE: Readonly<Record<string, Channel>> = { t: 'trades', q: 'quotes', b: 'bars', d: 'dailyBars' }

export type StreamListener = {
  /** 这个频道、这个符号来了一条消息；receivedAt 是收到的时刻（毫秒）。 */
  message(data: Record<string, unknown>, receivedAt: number): void
  /** 订上了。reconnected 为 true：连接是断了又重连上的，断开期间的数据要补。 */
  up(reconnected: boolean): void
  /** 连接断了、没连上、订阅被拒；reason 是给人看的原因。 */
  down(reason: Text): void
}

export type HubOptions = {
  endpoints: Pick<AlpacaEndpoints, 'stream'>
  credentials: CredentialSource
  backoff: BackoffOptions
  idleMs: number
  stableMs: number
  /** 在线改订阅的合并间隔，毫秒。 */
  syncMs?: number
  /** 连接断了又重连上：断开期间的行情要回补（仓库的回补，决策记录 0045）。 */
  onReconnected?: () => void
  /** 链路现状：鉴权通过（live）、断开（down，带原因）；订阅者的上线下线另走监听者。 */
  onLink?: (state: 'live' | 'down', reason?: Text) => void
  /** 鉴权失败（402）：密钥不对。 */
  onRejected?: (reason: Message) => void
  log?: (message: string, error?: unknown) => void
  network?: Network
  now?: () => number
}

export type StreamHub = {
  subscribe(channel: Channel, symbol: string, listener: StreamListener): () => void
  /** 现在连着并鉴权通过。 */
  live(): boolean
  /** 断开并忘掉所有连接状态（密钥换了、断开连接）；订阅者留着，下一次 subscribe 或 restart 再连。 */
  restart(): void
  close(): void
}

const keyOf = (channel: Channel, symbol: string) => `${channel}:${symbol}`
const splitKey = (key: string): [Channel, string] => {
  const at = key.indexOf(':')
  return [key.slice(0, at) as Channel, key.slice(at + 1)]
}

function describeClose(info: CloseInfo, override?: Message): Message {
  const why: Message = override
    ? override
    : info.status
      ? /*i18n*/ {
          id: 'service.alpaca.connectRefused',
          message: 'Alpaca 拒绝了行情连接（HTTP {status}）',
          values: { status: info.status },
        }
      : info.error
        ? /*i18n*/ {
            id: 'service.alpaca.cannotConnect',
            message: '连不上 Alpaca 行情（{error}）',
            values: { error: info.error },
          }
        : /*i18n*/ {
            id: 'service.alpaca.streamClosed',
            message: 'Alpaca 行情连接断开（{code}）',
            values: { code: info.code },
          }
  if (info.retryInMs === null) return why
  return /*i18n*/ {
    id: 'service.alpaca.retryIn',
    message: '{why}，{seconds} 秒后重连',
    values: { why, seconds: Math.max(1, Math.round(info.retryInMs / 1000)) },
  }
}

export function createStreamHub(options: HubOptions): StreamHub {
  const now = options.now ?? Date.now
  const syncMs = options.syncMs ?? 100
  const listeners = new Map<string, Set<StreamListener>>()
  /** 服务器那头确认订着的。 */
  const confirmed = new Set<string>()
  let phase: 'idle' | 'connecting' | 'authenticating' | 'live' = 'idle'
  let rejected = false
  let syncTimer: ReturnType<typeof setTimeout> | undefined
  let reconnectedFlag = false
  let socket: ReconnectingSocket
  /** 已经发出、还没收到 subscription 回执的请求数：回执按顺序到，最后一个到了才算同步完。 */
  let pending = 0
  /** 已发出、还没回话的请求（按发出的次序）：订阅回执与 405 都是按顺序回的，靠它知道回的是哪一批。 */
  let inflight: { subscribe: boolean; keys: string[] }[] = []
  /** 服务器在关连接之前说明的原因（406、404、407）：随后到的关闭帧只有关闭码，用它当说明。 */
  let closeReason: Message | null = null

  const each = (key: string, run: (listener: StreamListener) => void) => {
    for (const listener of Array.from(listeners.get(key) ?? [])) run(listener)
  }
  const sendJson = (value: unknown) => socket.send(JSON.stringify(value))

  const wanted = () => new Set(listeners.keys())

  const lists = (keys: Iterable<string>): Record<string, string[]> => {
    const out: Record<string, string[]> = {}
    for (const key of keys) {
      const [channel, symbol] = splitKey(key)
      ;(out[channel] ??= []).push(symbol)
    }
    return out
  }

  function request(subscribe: boolean, keys: string[]) {
    pending += 1
    inflight.push({ subscribe, keys })
    sendJson({ action: subscribe ? 'subscribe' : 'unsubscribe', ...lists(keys) })
  }

  function sync() {
    syncTimer = undefined
    if (phase !== 'live') return
    const want = wanted()
    const add = [...want].filter((key) => !confirmed.has(key))
    const remove = [...confirmed].filter((key) => !want.has(key))
    if (add.length > 0) request(true, add)
    if (remove.length > 0) request(false, remove)
  }
  const scheduleSync = () => {
    if (syncTimer !== undefined || phase !== 'live') return
    syncTimer = setTimeout(sync, syncMs)
    syncTimer.unref()
  }

  /** subscription 回执：列着现在服务器那头订着的全部。 */
  function onSubscription(message: Record<string, unknown>) {
    pending = Math.max(0, pending - 1)
    inflight.shift()
    const now = new Set<string>()
    for (const channel of CHANNELS) {
      const symbols = message[channel]
      if (Array.isArray(symbols))
        for (const symbol of symbols) if (typeof symbol === 'string') now.add(keyOf(channel, symbol))
    }
    const before = new Set(confirmed)
    confirmed.clear()
    for (const key of now) confirmed.add(key)
    for (const key of wanted()) {
      if (confirmed.has(key)) {
        if (!before.has(key)) each(key, (listener) => listener.up(reconnectedFlag))
      } else if (pending === 0 && !before.has(key)) {
        const [channel, symbol] = splitKey(key)
        each(key, (listener) =>
          listener.down(
            /*i18n*/ {
              id: 'service.alpaca.subscribeRefused',
              message: 'Alpaca 拒绝订阅 {symbol}（{channel}）：多半是超过了套餐的符号数上限',
              values: { symbol, channel },
            },
          ),
        )
      }
    }
  }

  function onControl(item: Record<string, unknown>): void {
    switch (item.T) {
      case 'success':
        if (item.msg === 'connected' && phase === 'connecting') {
          const credentials = options.credentials.current()
          if (!credentials) return socket.restart()
          phase = 'authenticating'
          sendJson({ action: 'auth', key: credentials.key, secret: credentials.secret })
        } else if (item.msg === 'authenticated' && phase === 'authenticating') {
          phase = 'live'
          confirmed.clear()
          pending = 0
          inflight = []
          options.onLink?.('live')
          sync()
        }
        return
      case 'subscription':
        return onSubscription(item)
      case 'error': {
        const code = typeof item.code === 'number' ? item.code : 0
        const text = typeof item.msg === 'string' ? item.msg.slice(0, 100) : ''
        options.log?.(`Alpaca 行情流报错 ${code} ${text}`)
        if (code === 402 || code === 409) {
          // 402 鉴权失败、409 套餐没有这个数据源（SIP）：重连没有用，停下来报给上层。
          rejected = true
          const reason: Message =
            code === 402
              ? /*i18n*/ { id: 'service.alpaca.authFailed', message: 'Alpaca 不认这对密钥（行情流鉴权失败）' }
              : /*i18n*/ {
                  id: 'service.alpaca.insufficientSubscription',
                  message: 'Alpaca 账户的套餐没有这个行情源（没订阅 SIP 时只能用 IEX）',
                }
          socket.stop()
          phase = 'idle'
          confirmed.clear()
          for (const key of Array.from(listeners.keys())) each(key, (listener) => listener.down(reason))
          options.onRejected?.(reason)
          return
        }
        if (code === 405) {
          // 符号数超限：服务器只回这条错误、不回 subscription，订阅没成的监听者不能悬空。
          // 一批里有好几个符号时不知道是哪几个超了：拆成一个一个重订，能订上的订上，订不上的单独告诉它们原因。
          pending = Math.max(0, pending - 1)
          const at = inflight.findIndex((item) => item.subscribe)
          const failed = at < 0 ? [] : inflight.splice(at, 1)[0].keys
          if (failed.length > 1) {
            for (const key of failed) if (listeners.has(key)) request(true, [key])
            return
          }
          const held = new Set([...confirmed].map((key) => splitKey(key)[1])).size
          const reason: Message = /*i18n*/ {
            id: 'service.alpaca.symbolLimit',
            message: 'Alpaca 实时流最多订 30 个品种（免费档），已订 {held} 个，这一个订不上',
            values: { held },
          }
          for (const key of failed.length > 0 ? failed : wanted())
            if (!confirmed.has(key)) each(key, (listener) => listener.down(reason))
          return
        }
        // 406 同一个账号已经在别处连着行情流、404 鉴权超时、407 慢客户端：服务器随后关连接，走正常的重连；原因留给关闭时当说明。
        if (code === 406)
          closeReason = /*i18n*/ {
            id: 'service.alpaca.alreadyConnected',
            message: '这个 Alpaca 账号已经在别处连着行情流了（每个账号只许一条）',
          }
        else if (code === 404 || code === 407)
          closeReason = /*i18n*/ {
            id: 'service.alpaca.streamError',
            message: 'Alpaca 行情流报错 {code}',
            values: { code },
          }
        return
      }
    }
  }

  const onMessage = (text: string) => {
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      return options.log?.('Alpaca 发来的不是 JSON')
    }
    if (!Array.isArray(value)) return
    const receivedAt = now()
    for (const item of value) {
      if (typeof item !== 'object' || item === null) continue
      const record = item as Record<string, unknown>
      const type = record.T
      if (typeof type !== 'string') continue
      const channel = CHANNEL_OF_TYPE[type]
      if (channel) {
        const symbol = record.S
        if (typeof symbol === 'string') each(keyOf(channel, symbol), (listener) => listener.message(record, receivedAt))
      } else onControl(record)
    }
  }

  socket = createReconnectingSocket(
    {
      url() {
        if (listeners.size === 0 || rejected) return null
        const credentials = options.credentials.current()
        if (!credentials) return null
        return `${options.endpoints.stream}/v2/${credentials.feed}`
      },
      backoff: options.backoff,
      idleMs: options.idleMs,
      stableMs: options.stableMs,
      ...(options.network ? { agent: options.network.agent } : {}),
    },
    {
      open(reconnected) {
        phase = 'connecting'
        closeReason = null
        reconnectedFlag = reconnected
        if (reconnected) options.onReconnected?.()
        confirmed.clear()
        pending = 0
        inflight = []
      },
      message: onMessage,
      close(info) {
        phase = 'idle'
        confirmed.clear()
        pending = 0
        inflight = []
        clearTimeout(syncTimer)
        syncTimer = undefined
        const reason = describeClose(info, closeReason ?? undefined)
        closeReason = null
        options.log?.(textOf(reason))
        if (!rejected) options.onLink?.('down', reason)
        for (const key of Array.from(listeners.keys())) each(key, (listener) => listener.down(reason))
      },
    },
  )

  options.network?.onChange(() => {
    if (socket.isOpen()) socket.restart()
  })

  return {
    subscribe(channel, symbol, listener) {
      const key = keyOf(channel, symbol)
      let set = listeners.get(key)
      if (!set) listeners.set(key, (set = new Set()))
      set.add(listener)
      if (confirmed.has(key)) queueMicrotask(() => listeners.get(key)?.has(listener) && listener.up(reconnectedFlag))
      if (socket.isOpen()) scheduleSync()
      else socket.start()
      return () => {
        const current = listeners.get(key)
        if (!current?.delete(listener)) return
        if (current.size > 0) return
        listeners.delete(key)
        if (listeners.size === 0) {
          socket.stop()
          phase = 'idle'
          confirmed.clear()
          clearTimeout(syncTimer)
          syncTimer = undefined
        } else scheduleSync()
      }
    },
    live: () => phase === 'live',
    restart() {
      rejected = false
      phase = 'idle'
      confirmed.clear()
      if (listeners.size === 0) return socket.stop()
      socket.stop()
      socket.start()
    },
    close() {
      clearTimeout(syncTimer)
      socket.stop()
      listeners.clear()
    },
  }
}

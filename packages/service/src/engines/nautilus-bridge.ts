// SPDX-License-Identifier: AGPL-3.0-only
// 外部引擎（Nautilus）的桥的客户端（#409，docs/architecture/trading/engines.md「桥：只读 + 停止」）：
// 引擎进程（k-atana 的 engine_node）自己在本机开 WebSocket，服务去连它；连不上就按退避一直试，引擎什么时候起来都能接上。
// 服务不拉起引擎：引擎闭源、面板开源，两边只认线上的帧（形状与校验在 @katanaview/market/wire 的 engine.ts）。
// 只读：桥推来的快照原样（校验、换成驼峰后）转给界面；唯一能发的是 stop，回执带回界面，桥不在或超时就是失败、写明原因。

import {
  ENGINE_BRIDGE_URL,
  engineAckSchema,
  engineSnapshotSchema,
  type EngineHost,
  type EngineStopResult,
  type EngineView,
} from '@katanaview/market/wire'
import { createReconnectingSocket, type ReconnectingSocket } from '../exchanges/reconnecting-socket.ts'

export type EngineBridgeOptions = {
  /** 桥的地址；只认本机（127.0.0.1 / localhost / [::1]）。 */
  url?: string
  /** 等停止回执最多多久，毫秒。 */
  stopTimeoutMs?: number
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export type EngineBridge = EngineHost & {
  close(): void
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** 环境变量 KATANA_ENGINE_URL 给桥的地址；off 关掉（这个服务不连引擎）。 */
export function engineUrlFromEnv(env: Record<string, string | undefined>): string | null {
  const raw = env.KATANA_ENGINE_URL?.trim()
  if (raw === 'off') return null
  return raw || ENGINE_BRIDGE_URL
}

/** 按环境变量造桥的客户端（正式与开发入口共用）；关掉时返回空对象。 */
export function engineFromEnv(
  env: Record<string, string | undefined>,
  log?: EngineBridgeOptions['log'],
): { engine?: EngineBridge } {
  const url = engineUrlFromEnv(env)
  return url ? { engine: createEngineBridge({ url, log }) } : {}
}

export function createEngineBridge(options: EngineBridgeOptions = {}): EngineBridge {
  const url = options.url ?? ENGINE_BRIDGE_URL
  const parsed = new URL(url)
  if (parsed.protocol !== 'ws:' || !LOCAL_HOSTS.has(parsed.hostname))
    throw new Error(`引擎桥只连本机的 ws:// 地址：${url}`)
  const now = options.now ?? Date.now
  const stopTimeoutMs = options.stopTimeoutMs ?? 5000
  const listeners = new Set<(view: EngineView) => void>()
  let view: EngineView = { link: 'connecting', url, snapshot: null, receivedAt: null }
  let waiting: ((result: EngineStopResult) => void)[] = []

  const publish = (next: EngineView) => {
    view = next
    for (const listener of listeners) listener(view)
  }
  const settleStops = (result: EngineStopResult) => {
    const pending = waiting
    waiting = []
    for (const resolve of pending) resolve(result)
  }

  const socket: ReconnectingSocket = createReconnectingSocket(
    {
      url: () => url,
      // 本机进程：起来很快，退避上限短一些，引擎一启动面板就能看到。
      backoff: { baseMs: 500, maxMs: 5000 },
      // 桥每 0.5 秒推一帧；10 秒没动静就是半开的连接。
      idleMs: 10_000,
      stableMs: 5_000,
      now,
    },
    {
      open: () => publish({ ...view, link: 'connected', message: undefined }),
      message: (text) => {
        let frame: unknown
        try {
          frame = JSON.parse(text)
        } catch {
          return publish({ ...view, message: '引擎桥发来的不是 JSON' })
        }
        const type = (frame as { type?: unknown } | null)?.type
        if (type === 'ack') {
          const ack = engineAckSchema.safeParse(frame)
          if (ack.success)
            settleStops(ack.data.ok ? { ok: true } : { ok: false, message: ack.data.message ?? '引擎没说原因' })
          return
        }
        if (type === 'error') return options.log?.(`引擎桥回了错误：${text.slice(0, 200)}`)
        const snapshot = engineSnapshotSchema.safeParse(frame)
        if (!snapshot.success) {
          options.log?.('引擎桥的快照形状不对', snapshot.error)
          return publish({ ...view, message: '引擎桥的快照形状不对（协议版本对不上？）' })
        }
        publish({ link: 'connected', url, snapshot: snapshot.data, receivedAt: now() })
      },
      close: (info) => {
        settleStops({ ok: false, message: '和引擎的连接断了，没收到停止回执' })
        publish({
          ...view,
          link: 'connecting',
          message: info.error ? `连不上引擎：${info.error}` : '引擎没有在运行（或桥断了），正在重连',
        })
      },
    },
  )
  socket.start()

  return {
    watch(push) {
      listeners.add(push)
      push(view)
      return () => listeners.delete(push)
    },
    stop() {
      if (!socket.isOpen() || !socket.send(JSON.stringify({ type: 'stop' })))
        return Promise.resolve({ ok: false, message: '引擎没有连上，停止指令没有发出去' })
      return new Promise<EngineStopResult>((resolve) => {
        const timer = setTimeout(() => {
          waiting = waiting.filter((item) => item !== done)
          resolve({ ok: false, message: `${Math.round(stopTimeoutMs / 1000)} 秒内没收到引擎的停止回执` })
        }, stopTimeoutMs)
        const done = (result: EngineStopResult) => {
          clearTimeout(timer)
          resolve(result)
        }
        waiting.push(done)
      })
    },
    close() {
      socket.stop()
      settleStops({ ok: false, message: '本机服务关了' })
      listeners.clear()
    },
  }
}

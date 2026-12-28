// SPDX-License-Identifier: AGPL-3.0-only
// 一条 WebSocket 连接上的事（#324）：把 ws 接到市场包 wire 里的通道多路（ChannelServer），加上传输层该管的几样——
// 出站背压（outbound.ts）、心跳超时、只收文本帧、帧大小上限（ws 的 maxPayload，超了它自己按 1009 关）、协议错误按 1002 关、
// 出站堵死按 1013 关、服务关闭按 1001 关。通道的开关、能力判断、续传都在 wire 里（前端与服务共用，一致性测试守着）。
// 关闭码的选法照 OpenChart 的 Hose（common/hose/README.md，2026-10-16 读）：1002 协议错误、1009 帧太大、1013 过载。

import type { CompressKind } from '@katanaview/market/wire/compress'
import { createChannelServer, type ChannelLimits, type HistoryCacheControl } from '@katanaview/market/wire/serve'
import { type Role } from '@katanaview/market/wire/trading'
import type { RawData, WebSocket } from 'ws'
import { createWriter, type WriterOptions } from './outbound.ts'
import type { SourceScope } from './sources.ts'

/** 太久没收到客户端任何帧就当它卡死了。客户端每 10 秒发一个 ping，三次没有才算。 */
export const IDLE_TIMEOUT_MS = 30_000
/** 自定义关闭码：心跳超时（4000 段留给应用）。 */
export const CLOSE_IDLE = 4408

export type ConnectionOptions = {
  version: string
  scope: SourceScope
  /** 这条连接的角色（按凭据定，连接建起时就固定）。 */
  role?: Role
  idleTimeoutMs?: number
  /** 关连接时等对方回 close 多久，到点硬断；默认 1 秒。 */
  closeGraceMs?: number
  writer?: Partial<WriterOptions>
  /** 分时、日 K 的帧压不压（每帧发出前现问，设置改了下一帧就变）；不给两类都压。浏览器没谈成 permessage-deflate 时压不了，照常发。 */
  compress?: (kind: CompressKind) => boolean
  channels?: Partial<ChannelLimits>
  historyCache?: HistoryCacheControl
  /** 强平常驻订阅（derivatives.watch，#1995）。 */
  watchDerivatives?(symbols: readonly string[]): { watching: number; requested: number }
  log?: (message: string, error?: unknown) => void
}

export type Connection = {
  /** 服务要关了：按 1001 关。 */
  shutdown(): void
  /** 排队的和在跑的都做完了（测试车道设时间以后等「该推的已经在路上」）。 */
  settled(): Promise<void>
}

const textOf = (data: RawData): string =>
  Array.isArray(data) ? Buffer.concat(data).toString('utf8') : Buffer.from(data as Buffer).toString('utf8')

export function serveConnection(ws: WebSocket, options: ConnectionOptions): Connection {
  const idleTimeoutMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS
  const writer = createWriter(
    {
      send: (text, callback, kind) =>
        ws.send(text, { compress: kind !== undefined && (options.compress?.(kind) ?? true) }, callback),
      get bufferedAmount() {
        return ws.bufferedAmount
      },
    },
    options.writer,
  )
  const server = createChannelServer({
    version: options.version,
    clock: options.scope.clock,
    replays: options.scope.replays,
    sources: options.scope.sources,
    resolve: options.scope.resolve,
    role: options.role,
    trading: options.scope.trading?.host,
    engine: options.scope.engine,
    engineOff: options.scope.engineOff,
    historyCache: options.historyCache,
    watchDerivatives: options.watchDerivatives,
    send: (text, channel, kind) => writer.push(text, channel, kind),
    congested: () => writer.congested(),
    limits: options.channels,
    protocolError: (code, reason) => closeWith(code, reason),
    log: options.log,
  })
  let idle: ReturnType<typeof setTimeout> | undefined
  let finished = false

  const finish = () => {
    if (finished) return
    finished = true
    clearTimeout(idle)
    server.close()
    writer.close()
    options.scope.disconnected?.(connection)
  }
  /** 关连接：先让已经排在 ws 里的发完（close 帧排在它们后面），一秒内对方不回应就硬断。 */
  const closeWith = (code: number, reason: string) => {
    if (ws.readyState === ws.CLOSING || ws.readyState === ws.CLOSED) return
    finish()
    ws.close(code, reason)
    const hard = setTimeout(() => ws.terminate(), options.closeGraceMs ?? 1000)
    hard.unref()
    ws.once('close', () => clearTimeout(hard))
  }
  const armIdle = () => {
    clearTimeout(idle)
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- WebSocket 的关闭原因，随关闭帧发出，界面不展示
    idle = setTimeout(() => closeWith(CLOSE_IDLE, '心跳超时'), idleTimeoutMs)
    idle.unref()
  }

  writer.onRelief(() => server.drain())
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- WebSocket 的关闭原因，随关闭帧发出，界面不展示
  writer.onOverflow(() => closeWith(1013, '出站队列超限'))

  ws.on('message', (data, isBinary) => {
    armIdle()
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- WebSocket 的关闭原因，随关闭帧发出，界面不展示
    if (isBinary) return closeWith(1003, '只收文本帧')
    server.receive(textOf(data))
  })
  ws.on('close', finish)
  ws.on('error', (error) => {
    options.log?.('WebSocket 出错', error)
    finish()
  })

  const connection: Connection = {
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- WebSocket 的关闭原因，随关闭帧发出，界面不展示
    shutdown: () => closeWith(1001, '服务关闭'),
    async settled() {
      // 请求没跑完时等；跑完以后排队的写出去；写出去又可能触发新的帧，所以到都静下来为止。
      for (let round = 0; round < 50; round += 1) {
        await writer.settled()
        if (server.pending() === 0) {
          await new Promise<void>((resolve) => setImmediate(resolve))
          if (server.pending() === 0 && writer.queued() === 0) return
        } else await new Promise<void>((resolve) => setTimeout(resolve, 1))
      }
    },
  }
  armIdle()
  server.start()
  options.scope.connected?.(connection)
  return connection
}

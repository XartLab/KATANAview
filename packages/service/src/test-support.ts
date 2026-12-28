// SPDX-License-Identifier: AGPL-3.0-only
// 服务测试共用的小工具：进程关闭、HTTP 请求与 WebSocket（fetch 不让随便改 Host，这里用 node:http）。
import type { ChildProcess } from 'node:child_process'
import { request } from 'node:http'
import { loadAgentDatasetsGolden } from '@katanaview/market/agent-datasets-golden'
import { createLinkCore, type LinkCore } from '@katanaview/market/wire/link'
import type { ServedSource } from '@katanaview/market/wire/source'
import { WebSocket } from 'ws'
import { createManualClock } from './dev/manual-clock.ts'
import { createScope, type SourceAdapter } from './sources.ts'
import type { DatasetSourcesSnapshot } from './tasks/service-tools.ts'

export type Reply = { status: number; headers: Record<string, string | string[] | undefined>; body: string }

/** Windows 的 kill('SIGTERM') 是强杀；私有 IPC 才能让服务执行收尾。POSIX 仍验证真实信号。 */
export function requestShutdown(child: ChildProcess): void {
  if (process.platform === 'win32') child.send({ type: 'shutdown' })
  else child.kill('SIGTERM')
}

export function send(options: {
  port: number
  /** 连哪个地址，默认 127.0.0.1。 */
  address?: string
  path?: string
  method?: string
  headers?: Record<string, string>
  body?: string
}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      {
        host: options.address ?? '127.0.0.1',
        port: options.port,
        path: options.path ?? '/health',
        method: options.method ?? 'GET',
        headers: options.headers,
        agent: false,
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        )
      },
    )
    outgoing.on('error', reject)
    outgoing.end(options.body)
  })
}

/** 一个本来该放行的请求头；Host 要显式给（node:http 默认的 Host 带 127.0.0.1:端口，但这里让每个用例看得见）。 */
export const goodHeaders = (port: number, origin: string, token: string): Record<string, string> => ({
  host: `127.0.0.1:${port}`,
  origin,
  authorization: `Bearer ${token}`,
})

// ---- WebSocket ----

export type Upgrade =
  | ({ opened: true; ws: WebSocket; protocol: string } & Frames)
  | { opened: false; status: number | null }

/** 发一个升级请求：成功给 ws，被拒给握手阶段的 HTTP 状态（连不上给 null）。Host、Origin、子协议都可以由用例指定。 */
export function upgrade(options: {
  port: number
  path?: string
  origin?: string | null
  host?: string
  protocols?: string[]
}): Promise<Upgrade> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {}
    if (options.origin !== null) headers.Origin = options.origin ?? 'katana://app'
    if (options.host !== undefined) headers.Host = options.host
    const ws = new WebSocket(`ws://127.0.0.1:${options.port}${options.path ?? '/ws'}`, options.protocols ?? [], {
      headers,
      handshakeTimeout: 5000,
    })
    // 收帧的处理在连接建立之前就挂上：服务一建立连接就发 hello，晚挂会漏。
    const frames = collectFrames(ws)
    ws.once('open', () => resolve({ opened: true, ws, protocol: ws.protocol, ...frames }))
    ws.once('unexpected-response', (_request, response) => {
      response.resume()
      resolve({ opened: false, status: response.statusCode ?? null })
    })
    ws.once('error', () => resolve({ opened: false, status: null }))
  })
}

/** 用 Bearer 换一张票据。 */
export async function getTicket(port: number, origin: string, token: string): Promise<string> {
  const reply = await send({ port, path: '/ticket', method: 'POST', headers: goodHeaders(port, origin, token) })
  if (reply.status !== 200) throw new Error(`换票据失败：${reply.status} ${reply.body}`)
  return (JSON.parse(reply.body) as { ticket: string }).ticket
}

export type Frames = {
  frames: Record<string, unknown>[]
  until(found: () => boolean, timeoutMs?: number): Promise<void>
}

/** 收集一条连接上收到的文本帧；until 等到条件成立。 */
export function collectFrames(ws: WebSocket): Frames {
  const frames: Record<string, unknown>[] = []
  const waiting: (() => void)[] = []
  ws.on('message', (data) => {
    frames.push(JSON.parse((data as Buffer).toString('utf8')) as Record<string, unknown>)
    for (const wake of waiting.splice(0)) wake()
  })
  const until = async (found: () => boolean, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs
    while (!found()) {
      if (Date.now() > deadline) throw new Error(`等不到：已收到 ${JSON.stringify(frames).slice(0, 300)}`)
      await new Promise<void>((resolve) => {
        waiting.push(resolve)
        setTimeout(resolve, 20)
      })
    }
  }
  return { frames, until }
}

/** 连接什么时候、以什么关闭码结束。 */
export const closedWith = (ws: WebSocket) =>
  new Promise<{ code: number; reason: string }>((resolve) => {
    if (ws.readyState === ws.CLOSED) return resolve({ code: 0, reason: '' })
    ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() }))
  })

/** 换票据、连上，并把这条 ws 接成前端一侧的链路（和以后浏览器里的 service-link 同一个核心）。received 是除数据帧以外收到的帧。 */
export async function connectLink(port: number, origin: string, token: string) {
  const ticket = await getTicket(port, origin, token)
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, ['katana.v6', `ticket.${ticket}`], {
    headers: { Origin: origin },
  })
  const core: LinkCore = createLinkCore((text) => ws.send(text))
  const received: Record<string, unknown>[] = []
  ws.on('message', (data) => {
    const text = (data as Buffer).toString('utf8')
    // 大块的数据帧不解析进记录，只记别的帧。
    if (!text.startsWith('{"type":"data"')) received.push(JSON.parse(text) as Record<string, unknown>)
    core.receive(text)
  })
  ws.on('close', () => core.down())
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => {
      core.up()
      resolve()
    })
    ws.once('error', reject)
  })
  return { ws, core, received }
}

/** 数据集工具的金样例（@katanaview/market/agent-datasets-golden，决策记录 0064）。 */
export const datasetsGolden = loadAgentDatasetsGolden()

/** 金样例的数据源装进一个服务范围：每个数据源一个适配器，query 按（数据源，数据集）给表。 */
export function goldenScope(now = datasetsGolden.now) {
  const adapters: SourceAdapter[] = datasetsGolden.infos.map((info) => ({
    info: () => info,
    open: () => ({ query: datasetsGolden.query(`service:${info.id}`) }) as unknown as ServedSource,
  }))
  return createScope(adapters, createManualClock(now))
}

/** 页面同步过来的样子：金样例里页面那边开着的连接、选择、可信度、组件、时区、连接名。 */
export const goldenSnapshot = (patch: Partial<DatasetSourcesSnapshot> = {}): DatasetSourcesSnapshot => ({
  open: datasetsGolden.open,
  gated: [],
  choices: datasetsGolden.choices,
  zone: datasetsGolden.zone,
  trust: datasetsGolden.trust,
  views: datasetsGolden.views,
  names: datasetsGolden.names,
  denied: [],
  ...patch,
})

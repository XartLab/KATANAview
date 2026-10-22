// SPDX-License-Identifier: AGPL-3.0-only
// 假的币安（HTTP + WebSocket，本地起）：给币安连接器的测试和浏览器测试用，回放录下的消息，不连真币安。
// 只在 dev/ 里（依赖规则 no-sim-in-product：正式入口摸不到这里）。它只模仿连接器用到的那一小部分：
// - REST：按「产品 + 路径」登记响应（状态、头、体），记录收到的每个请求；
// - WebSocket：组合流地址 /stream?streams=…（现货一条，U 本位 /market 与 /public 各一条），支持 SUBSCRIBE / UNSUBSCRIBE，
//   测试里能往某条连接的某个流推消息、断开连接、拒绝握手（返回指定 HTTP 状态）。
// 地址形状照真币安，只是基址换成本机（见 endpoints 字段）。

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import type { BinanceEndpoints } from '../exchanges/binance/endpoints.ts'

export type Route = 'spot' | 'market' | 'public'
export type Product = 'spot' | 'perp'

export type Reply = { status?: number; headers?: Record<string, string>; body?: unknown }
export type RestRequest = { product: Product; path: string; query: Record<string, string>; at: number }
export type Handler = (request: RestRequest, count: number) => Reply | Promise<Reply>

export type FakeSocket = {
  route: Route
  /** 连接时 URL 里的流 + 之后 SUBSCRIBE 的 − UNSUBSCRIBE 的。 */
  streams: ReadonlySet<string>
  /** 收到的 JSON 控制消息（SUBSCRIBE 等）。 */
  controls: Record<string, unknown>[]
  /** 往一个流推一条消息（包成组合流的 {stream, data}）。 */
  push(stream: string, data: unknown): void
  /** 原样发一段文本。 */
  raw(text: string): void
  /** 服务器这头断开。 */
  drop(code?: number): void
  readonly open: boolean
}

export type FakeBinance = {
  endpoints: BinanceEndpoints
  /** 登记一条 REST 响应：同一个键再登记就覆盖。path 是币安的路径，如 /api/v3/klines。 */
  on(product: Product, path: string, handler: Handler | Reply): void
  requests: RestRequest[]
  /** 某条路径被请求了几次。 */
  count(product: Product, path: string): number
  /** 这条路由上现在连着的 WebSocket。 */
  sockets(route: Route): FakeSocket[]
  /** 所有连接过的（包括已断开的），按连接先后。 */
  history(route: Route): FakeSocket[]
  /** 之后的握手一律拒绝，返回这个 HTTP 状态；null 恢复。 */
  refuseUpgrades(status: number | null, headers?: Record<string, string>): void
  /** 之后的 SUBSCRIBE 一律回错误（币安的 {code, msg, id} 形状）；null 恢复。 */
  rejectSubscribe(msg: string | null): void
  /** 之后 SUBSCRIBE / UNSUBSCRIBE 的确认延迟这么多毫秒再回（改动本身马上生效）；0 恢复。 */
  delayAcks(ms: number): void
  /** 所有现存的 WebSocket 断开。 */
  dropAll(code?: number): void
  close(): Promise<void>
}

/** ws 的消息数据（Buffer、拆开的 Buffer 或 ArrayBuffer）转文本。 */
const rawText = (data: Buffer | ArrayBuffer | Buffer[]): string =>
  Array.isArray(data) ? Buffer.concat(data).toString('utf8') : Buffer.from(data as ArrayBuffer).toString('utf8')

const PREFIX = { spot: '/spot', perp: '/perp' } as const
const WS_PREFIX: Record<Route, string> = { spot: '/ws-spot', market: '/ws-perp/market', public: '/ws-perp/public' }

export async function createFakeBinance(port = 0): Promise<FakeBinance> {
  const handlers = new Map<string, Handler>()
  const counts = new Map<string, number>()
  const requests: RestRequest[] = []
  const live = new Set<Internal>()
  const all: Internal[] = []
  let refusal: { status: number; headers: Record<string, string> } | null = null
  let rejection: string | null = null
  let ackDelay = 0

  type Internal = FakeSocket & { ws: WebSocket; wanted: Set<string> }

  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const product: Product | null = url.pathname.startsWith(`${PREFIX.spot}/`)
      ? 'spot'
      : url.pathname.startsWith(`${PREFIX.perp}/`)
        ? 'perp'
        : null
    if (!product) {
      response.writeHead(404).end()
      return
    }
    const path = url.pathname.slice(PREFIX[product].length)
    const key = `${product} ${path}`
    const entry: RestRequest = { product, path, query: Object.fromEntries(url.searchParams), at: Date.now() }
    requests.push(entry)
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    const handler = handlers.get(key)
    void (async () => {
      let reply: Reply
      try {
        reply = handler
          ? await handler(entry, count)
          : { status: 404, body: { code: -1, msg: `fake: no handler for ${key}` } }
      } catch (error) {
        // 测试里的处理函数抛错：回 500 把原因带出来，不让请求挂着。
        reply = { status: 500, body: { code: -1, msg: error instanceof Error ? error.message : 'fake handler failed' } }
      }
      response.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers })
      response.end(JSON.stringify(reply.body ?? {}))
    })()
  })

  const sockets = new WebSocketServer({ noServer: true })
  server.on('upgrade', (request: IncomingMessage, socket: Socket, head: Buffer) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const route = (Object.keys(WS_PREFIX) as Route[]).find((name) => url.pathname === `${WS_PREFIX[name]}/stream`)
    if (!route || refusal) {
      const status = route ? (refusal?.status ?? 400) : 404
      const extra = Object.entries(refusal?.headers ?? {})
        .map(([name, value]) => `${name}: ${value}\r\n`)
        .join('')
      socket.end(`HTTP/1.1 ${status} X\r\nConnection: close\r\n${extra}Content-Length: 0\r\n\r\n`)
      return
    }
    const initial = (url.searchParams.get('streams') ?? '').split('/').filter(Boolean)
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const wanted = new Set(initial)
      const controls: Record<string, unknown>[] = []
      const self: Internal = {
        route,
        ws,
        wanted,
        streams: wanted,
        controls,
        push(stream, data) {
          // 只推订着的流（真交易所也是）；测试里推没订的流多半是写错了，直接丢掉。
          if (wanted.has(stream) && ws.readyState === ws.OPEN) ws.send(JSON.stringify({ stream, data }))
        },
        raw: (text) => ws.send(text),
        drop: (code) => (code === undefined ? ws.terminate() : ws.close(code)),
        get open() {
          return ws.readyState === ws.OPEN
        },
      }
      live.add(self)
      all.push(self)
      ws.on('message', (data) => {
        const message = JSON.parse(rawText(data)) as { method?: string; params?: string[]; id?: number }
        controls.push(message as Record<string, unknown>)
        if (rejection !== null && message.method === 'SUBSCRIBE')
          return ws.send(JSON.stringify({ code: 2, msg: rejection, id: message.id }))
        if (message.method === 'SUBSCRIBE') for (const stream of message.params ?? []) wanted.add(stream)
        if (message.method === 'UNSUBSCRIBE') for (const stream of message.params ?? []) wanted.delete(stream)
        const ack = JSON.stringify({ result: null, id: message.id })
        if (ackDelay <= 0) return ws.send(ack)
        setTimeout(() => ws.readyState === ws.OPEN && ws.send(ack), ackDelay)
      })
      ws.on('close', () => live.delete(self))
    })
  })

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const base = `127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    endpoints: {
      spot: { rest: `http://${base}${PREFIX.spot}`, ws: `ws://${base}${WS_PREFIX.spot}` },
      perp: {
        rest: `http://${base}${PREFIX.perp}`,
        wsMarket: `ws://${base}${WS_PREFIX.market}`,
        wsPublic: `ws://${base}${WS_PREFIX.public}`,
      },
    },
    on(product, path, handler) {
      handlers.set(`${product} ${path}`, typeof handler === 'function' ? handler : () => handler)
    },
    requests,
    count: (product, path) => counts.get(`${product} ${path}`) ?? 0,
    sockets: (route) => [...live].filter((item) => item.route === route),
    history: (route) => all.filter((item) => item.route === route),
    refuseUpgrades(status, headers = {}) {
      refusal = status === null ? null : { status, headers }
    },
    rejectSubscribe(msg) {
      rejection = msg
    },
    delayAcks(ms) {
      ackDelay = ms
    },
    dropAll(code) {
      for (const item of Array.from(live)) item.drop(code)
    },
    async close() {
      for (const item of Array.from(live)) item.ws.terminate()
      sockets.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

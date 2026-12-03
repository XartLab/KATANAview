// 本机服务的 HTTP 服务器（决策记录 0020）：只听 127.0.0.1，端口由系统挑（每次启动不同），每个请求先过 access.ts 的三关，
// 过了才路由：GET /health 健康检查、POST /ticket 换 WebSocket 的一次性票据、/credentials/<名字> 交易所密钥的配置（credential-admin.ts，
// 密钥只走这一条 HTTP，不走 WebSocket）。KiT 状态和控制走主客户端认证的 /kit HTTP；
// 行情、账户等数据走 GET /ws 升级出来的 WebSocket（消息约定在市场包 wire）。下单后续开票接上。
// 用 node:http 加 ws（noServer：升级请求由这里先过 Host、Origin 两关再验票据，不过的在握手阶段就拒绝，不建立连接）。
// 路由就几条，不值得引路由库；以后要加再选。

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { MAX_CLIENT_FRAME_BYTES, SUBPROTOCOL, TICKET_SUBPROTOCOL_PREFIX } from '@katanaview/market/wire'
import { WebSocketServer } from 'ws'
import {
  createAccess,
  createTicketStore,
  MAIN_PRINCIPAL,
  type Access,
  type Principal,
  type Rejection,
  type TicketStore,
} from './access.ts'
import { serveConnection, type Connection, type ConnectionOptions } from './connection.ts'
import { routeCredentials, type CredentialAdmin } from './credential-admin.ts'
import type { KitMonitor } from './kit/monitor.ts'
import { HEALTH_PATH, PROTOCOL_VERSION, SERVICE_NAME, TICKET_PATH, WS_PATH, type HealthResponse } from './protocol.ts'
import { createMainHub, type SourceHub } from './sources.ts'

/** 只绑回环地址，不开放配置：本机服务不给局域网用。 */
export const LISTEN_HOST = '127.0.0.1'

/** 同时最多多少条 WebSocket 连接：主线程、两个 Worker，加上开发热更新留下的；起步值。 */
export const MAX_CONNECTIONS = 16

/** 开发 / 测试入口才有的东西（测试车道，dev/lanes.ts）；正式入口不传，依赖图里也没有它们（依赖规则 no-sim-in-product）。 */
export type DevExtension = {
  /** 车道的 token 对应哪条车道；不认识返回 null。 */
  resolveToken(token: string): Principal | null
  /** 处理 /__test/ 下的请求（自己验管理 token）；返回 true 表示处理了。 */
  route(request: IncomingMessage, response: ServerResponse, port: number): Promise<boolean>
  /** 服务要关了。 */
  closing?(): void
}

export type ServiceOptions = {
  token: string
  allowedOrigins: readonly string[]
  version: string
  /** 谁能看到哪些数据源；不给就是没有任何数据源的正式运行范围（sources.watch 回空清单）。 */
  hub?: SourceHub
  /** 交易所密钥的配置接口（#405）：每个一个名字，挂在 /credentials/<名字>；不给就没有这一族路由。 */
  credentials?: readonly CredentialAdmin[]
  kit?: KitMonitor
  dev?: DevExtension
  /** 可调项（测试里压小）。 */
  tuning?: {
    now?: () => number
    ticketTtlMs?: number
    maxConnections?: number
    connection?: Pick<ConnectionOptions, 'idleTimeoutMs' | 'closeGraceMs' | 'writer' | 'channels'>
  }
}

export type Service = {
  /** 开始监听，回实际端口。port 不给由系统挑（正式入口都这样）；开发 / 测试入口可以指定固定端口。 */
  listen(port?: number): Promise<number>
  /** 关掉监听与所有连接。 */
  close(): Promise<void>
  /** 监听之后才有。 */
  port(): number | null
}

const CORS_METHODS = 'GET, POST, PUT, DELETE, OPTIONS'
const CORS_HEADERS = 'Authorization, Content-Type'

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

const REJECTION_BODY: Record<Rejection['reason'], string> = {
  host: 'forbidden',
  origin: 'forbidden',
  token: 'unauthorized',
  ticket: 'unauthorized',
}

const STATUS_TEXT: Record<number, string> = {
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  503: 'Service Unavailable',
}

/** 升级请求被拒：直接回一个 HTTP 状态并断开，不进 WebSocket。浏览器只会看到连接失败（读不到状态），所以不带 CORS 头。 */
function rejectUpgrade(socket: Socket, status: number) {
  socket.end(`HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? 'Error'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.destroy()
}

/** Sec-WebSocket-Protocol：必须有 katana.vN 和恰好一个 ticket.<票据>，别的不认。 */
function parseSubprotocols(header: string | undefined): { ticket: string } | null {
  const offered = (header ?? '').split(',').map((item) => item.trim())
  if (!offered.includes(SUBPROTOCOL)) return null
  const tickets = offered.filter((item) => item.startsWith(TICKET_SUBPROTOCOL_PREFIX))
  if (tickets.length !== 1) return null
  const ticket = tickets[0].slice(TICKET_SUBPROTOCOL_PREFIX.length)
  return ticket === '' ? null : { ticket }
}

export function createService(options: ServiceOptions): Service {
  const hub = options.hub ?? createMainHub()
  const tuning = options.tuning ?? {}
  const access: Access = createAccess({ ...options, resolveToken: options.dev?.resolveToken })
  const tickets: TicketStore = createTicketStore({ now: tuning.now, ttlMs: tuning.ticketTtlMs })
  const connections = new Set<Connection>()
  const maxConnections = tuning.maxConnections ?? MAX_CONNECTIONS
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_FRAME_BYTES,
    perMessageDeflate: false,
    // 服务回的子协议只有 katana.vN，不回票据。
    handleProtocols: () => SUBPROTOCOL,
  })
  const health: HealthResponse = {
    ok: true,
    service: SERVICE_NAME,
    protocol: PROTOCOL_VERSION,
    version: options.version,
  }
  let listening: Server | null = null

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const port = (listening?.address() as AddressInfo | null)?.port ?? 0
    const origin = request.headers.origin
    // 测试车道的控制接口：只在开发 / 测试入口里有，自己验管理 token（浏览器的页面够不到：它要的是 Host 对、没有 Origin）。
    if (options.dev && (request.url ?? '').startsWith('/__test/') && (await options.dev.route(request, response, port)))
      return
    const decision = access.check(
      { method: request.method, host: request.headers.host, origin, authorization: request.headers.authorization },
      port,
    )
    // Host 或 Origin 不对：不带任何 CORS 头，浏览器里的网页读不到响应。
    if (!decision.ok && decision.reason !== 'token')
      return send(response, decision.status, { error: REJECTION_BODY[decision.reason] })
    // 到这里 Host 与 Origin 都对了，回 CORS 头：只给这一个来源，让界面读得到 401（token 过期时要重新找服务）。
    const cors = {
      'access-control-allow-origin': origin ?? '',
      'access-control-allow-methods': CORS_METHODS,
      'access-control-allow-headers': CORS_HEADERS,
      'access-control-max-age': '600',
      vary: 'Origin',
    }
    if (!decision.ok) return send(response, decision.status, { error: REJECTION_BODY[decision.reason] }, cors)
    if (decision.preflight) {
      response.writeHead(204, { ...cors, 'cache-control': 'no-store' })
      return response.end()
    }
    const { pathname } = new URL(request.url ?? '/', `http://${LISTEN_HOST}`)
    if (pathname === '/kit/status' || pathname === '/kit/start' || pathname === '/kit/stop') {
      if (decision.principal !== MAIN_PRINCIPAL) return send(response, 403, { error: 'forbidden' }, cors)
      if (!options.kit) return send(response, 404, { error: 'not_found' }, cors)
      const method = pathname === '/kit/status' ? 'GET' : 'POST'
      if (request.method !== method)
        return send(response, 405, { error: 'method_not_allowed' }, { ...cors, allow: `${method}, OPTIONS` })
      if (pathname === '/kit/start') {
        void options.kit.start()
        return send(response, 202, options.kit.snapshot(), cors)
      }
      if (pathname === '/kit/stop') options.kit.close()
      return send(response, 200, options.kit.snapshot(), cors)
    }
    if (pathname === TICKET_PATH) {
      if (request.method !== 'POST')
        return send(response, 405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST, OPTIONS' })
      return send(response, 200, tickets.issue(origin ?? '', decision.principal), cors)
    }
    const credentials = await routeCredentials(options.credentials ?? [], request, pathname)
    if (credentials) return send(response, credentials.status, credentials.body, cors)
    if (request.method !== 'GET')
      return send(response, 405, { error: 'method_not_allowed' }, { ...cors, allow: CORS_METHODS })
    if (pathname === HEALTH_PATH) return send(response, 200, health, cors)
    return send(response, 404, { error: 'not_found' }, cors)
  }

  const upgrade = (request: IncomingMessage, socket: Socket, head: Buffer) => {
    const port = (listening?.address() as AddressInfo | null)?.port ?? 0
    const { pathname } = new URL(request.url ?? '/', `http://${LISTEN_HOST}`)
    if (pathname !== WS_PATH) return rejectUpgrade(socket, 404)
    // 先 Host、Origin 两关，再连接数，最后票据：票据一出示就作废，所以前面的关不过时不去碰它。
    const gate = access.checkUpgrade({ host: request.headers.host, origin: request.headers.origin }, port)
    if (!gate.ok) return rejectUpgrade(socket, gate.status)
    if (connections.size >= maxConnections) return rejectUpgrade(socket, 503)
    const offered = parseSubprotocols(request.headers['sec-websocket-protocol'])
    const principal = offered ? tickets.redeem(offered.ticket, request.headers.origin) : null
    if (principal === null) return rejectUpgrade(socket, 401)
    const scope = hub.scope(principal)
    if (!scope) return rejectUpgrade(socket, 401)
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const connection = serveConnection(ws, {
        version: options.version,
        scope,
        ...tuning.connection,
        log: (message, error) => console.error(message, error instanceof Error ? error.message : ''),
      })
      connections.add(connection)
      ws.once('close', () => {
        connections.delete(connection)
      })
    })
  }

  return {
    port: () => (listening?.address() as AddressInfo | null)?.port ?? null,
    async listen(port = 0) {
      if (listening) throw new Error('已经在监听了')
      const server = createServer((request, response) => {
        handle(request, response).catch(() => {
          if (!response.headersSent) send(response, 500, { error: 'internal' })
          else response.end()
        })
      })
      server.on('upgrade', upgrade)
      listening = server
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject)
          // 端口 0：让系统挑一个空闲的，每次启动不同。
          server.listen(port, LISTEN_HOST, () => {
            server.off('error', reject)
            resolve()
          })
        })
      } catch (error) {
        listening = null
        throw error
      }
      return (server.address() as AddressInfo).port
    },
    async close() {
      const server = listening
      if (!server) return
      listening = null
      options.kit?.close()
      options.dev?.closing?.()
      // WebSocket 先按 1001 关（对方收得到「服务关闭」，不是一声不响的断开），给一秒让 close 握手走完。
      for (const connection of connections) connection.shutdown()
      const deadline = Date.now() + 1000
      while (connections.size > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
      for (const client of sockets.clients) client.terminate()
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        // 保持连接的客户端不会自己走：关掉空闲连接，其余连接也不再等。
        server.closeAllConnections()
      })
    },
  }
}

// 本机服务的 HTTP 服务器（决策记录 0020）：只听 127.0.0.1，端口由系统挑（每次启动不同），每个请求先过 access.ts 的三关，
// 过了才路由。现在只有健康检查；数据源、行情推送、Key、下单后续各开票接上，WebSocket 的鉴权方式到时候一并定。
// 用 node:http：现在就两个路由，不值得引路由库；以后要加再选。

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createAccess, type Access, type Rejection } from './access.ts'
import { HEALTH_PATH, PROTOCOL_VERSION, SERVICE_NAME, type HealthResponse } from './protocol.ts'

/** 只绑回环地址，不开放配置：本机服务不给局域网用。 */
export const LISTEN_HOST = '127.0.0.1'

export type ServiceOptions = {
  token: string
  allowedOrigins: readonly string[]
  version: string
}

export type Service = {
  /** 开始监听，回实际端口。 */
  listen(): Promise<number>
  /** 关掉监听与所有连接。 */
  close(): Promise<void>
  /** 监听之后才有。 */
  port(): number | null
}

const CORS_METHODS = 'GET, OPTIONS'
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
}

export function createService(options: ServiceOptions): Service {
  const access: Access = createAccess(options)
  const health: HealthResponse = {
    ok: true,
    service: SERVICE_NAME,
    protocol: PROTOCOL_VERSION,
    version: options.version,
  }
  let listening: Server | null = null

  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const port = (listening?.address() as AddressInfo | null)?.port ?? 0
    const origin = request.headers.origin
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
    if (request.method !== 'GET')
      return send(response, 405, { error: 'method_not_allowed' }, { ...cors, allow: CORS_METHODS })
    if (pathname === HEALTH_PATH) return send(response, 200, health, cors)
    return send(response, 404, { error: 'not_found' }, cors)
  }

  return {
    port: () => (listening?.address() as AddressInfo | null)?.port ?? null,
    async listen() {
      if (listening) throw new Error('已经在监听了')
      const server = createServer(handle)
      listening = server
      try {
        await new Promise<void>((resolve, reject) => {
          server.once('error', reject)
          // 端口 0：让系统挑一个空闲的，每次启动不同。
          server.listen(0, LISTEN_HOST, () => {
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
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        // 保持连接的客户端不会自己走：关掉空闲连接，其余连接也不再等。
        server.closeAllConnections()
      })
    },
  }
}

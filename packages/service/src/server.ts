// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务的 HTTP 服务器（决策记录 0020）：只听 127.0.0.1，端口由系统挑（每次启动不同），每个请求先过 access.ts 的三关，
// 过了才路由：GET /health 健康检查、/monitor 监控与告警（monitor/route.ts）、/watch/cn/rules A 股异动规则（watch/cn-watch-route.ts，#3038）、POST /ticket 换 WebSocket 的一次性票据、/data-sources 按配置接的数据源（#450）、/connections 交易所连接与密钥、/network/proxy 出网代理的设置（#1609，network/admin.ts）、/refresh/settings 行情刷新的设置（#2926，refresh/admin.ts）、/credentials/<名字> 数据源 token 的配置（credential-admin.ts，
// 过了才路由：GET /health 健康检查、POST /ticket 换 WebSocket 的一次性票据、/data-sources 按配置接的数据源（#450）、/ashare/routing A 股能力路由（#1614）、/connections 交易所连接与密钥、/credentials/<名字> 数据源 token 的配置（credential-admin.ts，
// 密钥只走这一条 HTTP，不走 WebSocket）。行情、账户等一切数据走 GET /ws 升级出来的那一条 WebSocket
// （消息约定在市场包 wire，连接上的事在 connection.ts）。下单后续开票接上。
// 用 node:http 加 ws（noServer：升级请求由这里先过 Host、Origin 两关再验票据，不过的在握手阶段就拒绝，不建立连接）。
// 路由就几条，不值得引路由库；以后要加再选。

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { MAX_CLIENT_FRAME_BYTES, SUBPROTOCOL, TICKET_SUBPROTOCOL_PREFIX } from '@katanaview/market/wire/protocol'
import type { CompressKind } from '@katanaview/market/wire/compress'
import { type HistoryCacheControl } from '@katanaview/market/wire/serve'
import { WebSocketServer } from 'ws'
import {
  createAccess,
  MAIN_PRINCIPAL,
  createTicketStore,
  type Access,
  type Credential,
  type Rejection,
  type TicketStore,
} from './access.ts'
import { serveConnection, type Connection, type ConnectionOptions } from './connection.ts'
import { WIDGETS_PATH, type WidgetsService } from './widgets/route.ts'
import { routeConnectionList, type ConnectionListAdmin } from './connection-list.ts'
import { routeConnections, routeCredentials, type ConnectionAdmin, type CredentialAdmin } from './credential-admin.ts'
import type { AshareRoutingAdmin } from './exchanges/ashare/routing-admin.ts'
import type { DataSourceAdmin } from './exchanges/custom/admin.ts'
import { routeNetwork, type NetworkAdmin } from './network/admin.ts'
import { routeRefresh } from './refresh/admin.ts'
import type { RefreshStore } from './refresh/settings.ts'
import { routeChat, type ChatService } from './chat/route.ts'
import { routeDataStatus, type DataStatusService } from './data-status/route.ts'
import { routeDataHealth } from './data-status/health-route.ts'
import { routeInbox, type InboxService } from './inbox/route.ts'
import { routeCnWatch, type CnWatchHub } from './watch/cn-watch-route.ts'
import { routeMonitor, type MonitorAdmin } from './monitor/route.ts'
import { routeResearch } from './research/route.ts'
import { routeClosePipeline } from './close-pipeline/route.ts'
import { createClosePipelineService, type ClosePipelineService } from './close-pipeline/service.ts'
import { createScriptRunner, type ScriptRunner } from './research/script-runner.ts'
import { routeTasks, type TasksService } from './tasks/route.ts'
import { handleMcp, MCP_PATH, routeMcpAdmin } from './mcp/route.ts'
import type { McpService } from './mcp/service.ts'
import { routePageCalls } from './page-calls/route.ts'
import type { PageCallsService } from './page-calls/queue.ts'
import { routePacks, type PacksAdmin } from './packs/route.ts'
import { routeBackup, type BackupAdmin } from './backup/route.ts'
import { captureUndoReply, createUndoLog, isUndoRoute, parseUndoKey, type UndoReply } from './backup/undo-log.ts'
import { createDerivativesWatch } from './derivatives-watch.ts'
import { HEALTH_PATH, PROTOCOL_VERSION, SERVICE_NAME, TICKET_PATH, WS_PATH, type HealthResponse } from './protocol.ts'
import { LAUNCH_PATH, type Site } from './site.ts'
import { createMainHub, type SourceHub } from './sources.ts'

import { listenHttp, LISTEN_HOST } from './listen-http.ts'
export { LISTEN_HOST }

/** 同时最多多少条 WebSocket 连接：主线程、两个 Worker，加上开发热更新留下的；起步值。 */
export const MAX_CONNECTIONS = 16

/** 开发 / 测试入口才有的东西（测试车道，dev/lanes.ts）；正式入口不传，依赖图里也没有它们（依赖规则 no-sim-in-product）。 */
export type DevExtension = {
  /** 车道的 token 对应哪条车道；不认识返回 null。 */
  resolveToken(token: string): Credential | null
  sourceManagementOf?(
    principal: Credential['principal'],
  ): Required<Pick<ServiceOptions, 'dataSources' | 'credentials'>> | undefined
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
  credentials?: readonly CredentialAdmin[] | (() => readonly CredentialAdmin[])
  /** 交易所连接的管理接口（#1456），挂在 /connections；不给就没有这一族路由。 */
  connections?: ConnectionAdmin
  /** 连接列表（#1688），挂在 /connection-list；不给就没有这一族路由。 */
  connectionList?: ConnectionListAdmin
  /** 出网代理的设置接口（#1609），挂在 /network/proxy；不给就没有这一族路由。 */
  network?: NetworkAdmin
  /** 行情刷新的设置（#2926），挂在 /refresh/settings；也定分时、日 K 的帧压不压。不给就没有这一族路由，压缩按默认（都压）。 */
  refresh?: RefreshStore
  /** 自带对话（#1915），挂在 /chat；不给就没有这一族路由。 */
  chat?: ChatService
  /** 收件箱（#1915 第四刀），挂在 /inbox；不给就没有这一族路由。 */
  inbox?: InboxService
  /** A 股异动规则（#3038），挂在 /watch/cn/rules；不给就没有这一族路由。 */
  cnWatch?: CnWatchHub
  /** 数据状态（#2377）：本地仓库的覆盖、缺口、最近取数与「重新取」，挂在 /data-status；不给就没有这一族路由。 */
  dataStatus?: DataStatusService
  /** 无人值守任务（#1915 第五刀），挂在 /tasks；不给就没有这一族路由。 */
  tasks?: TasksService
  /** 页面待执行队列（#451，决策记录 0060），挂在 /page-calls；不给就没有这一族路由。任务与 MCP 的工具调用都停在这里等页面执行。 */
  pageCalls?: PageCallsService
  /** 本机服务的 MCP（#451，决策记录 0060）：POST /mcp 是 Agent 的入口（自己的三关，Origin 规则与别的接口相反），/mcp/tokens 与 /mcp/tools 给界面；不给就没有这一族路由。 */
  mcp?: McpService
  /** 扩展的代码部件（#2061）：GET /widgets 列表，加部件子域上的页面与入口脚本；不给就没有。 */
  widgets?: WidgetsService
  /** 监控与告警（#1991 M1），挂在 /monitor；不给就没有这一族路由。 */
  monitor?: MonitorAdmin
  /** 扩展包（#2058，决策记录 0055），挂在 /packs；不给就没有这一族路由。 */
  packs?: PacksAdmin
  /** 备份里的密钥（#2925），挂在 /backup/secrets；不给就没有这一族路由。 */
  backup?: BackupAdmin
  /** 数据目录：给时把备份撤回的幂等完成记录落盘（#3477）；不给只在内存里。 */
  dataDir?: string
  /**
   * 盘后管道（#2998），挂在 /close-pipeline：不给就按 hub 造一个只在内存里的（第一次有人看时那个范围才起调度）；正式入口给落盘的那个并让主范围开机就起。
   * 给 false 没有这一族路由。
   */
  closePipeline?: ClosePipelineService | false
  /** 研究工作流（脚本回测与扫描，#1993），挂在 /research：不给就用一个自己的脚本线程（第一次用到才起）；给 false 没有这一族路由。 */
  research?: ScriptRunner | false
  /** 按配置接的数据源的管理接口（#450）：挂在 /data-sources 下；不给就没有这一族路由。 */
  dataSources?: DataSourceAdmin
  /** A 股能力路由的管理接口（#1614）：挂在 /ashare/routing 下；不给就没有这一族路由。 */
  ashareRouting?: AshareRoutingAdmin
  /** 回放历史块缓存的管理（设置里的上限、清空，决策记录 0033）；不给就回 unavailable。 */
  historyCache?: HistoryCacheControl
  dev?: DevExtension
  /** 网页版（web.ts）：服务自己托管界面，接 GET / HEAD 的非接口路径（site.ts）。给了它，同源页面不带 Origin 的 GET 也按这个来源算。 */
  site?: Site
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
const CORS_HEADERS = 'Authorization, Content-Type, Idempotency-Key'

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
  // 脚本线程第一次用到才起（script-runner.ts），不用研究工作流的服务不多一个线程。
  const research = options.research === false ? undefined : (options.research ?? createScriptRunner())
  const closePipeline =
    options.closePipeline === false ? undefined : (options.closePipeline ?? createClosePipelineService({ hub }))
  const tuning = options.tuning ?? {}
  const access: Access = createAccess({ ...options, resolveToken: options.dev?.resolveToken })
  const tickets: TicketStore = createTicketStore({ now: tuning.now, ttlMs: tuning.ticketTtlMs })
  const connections = new Set<Connection>()
  // 强平的常驻订阅（#1995）：跟服务同寿，界面断开了也留着，服务关了才放。
  const derivativesWatch = createDerivativesWatch((message, error) =>
    console.error(message, error instanceof Error ? error.message : ''),
  )
  const maxConnections = tuning.maxConnections ?? MAX_CONNECTIONS
  const { refresh } = options
  const undoLog = createUndoLog(options.dataDir)
  const undoInflight = new Map<string, Promise<UndoReply | null>>()
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_FRAME_BYTES,
    // 谈成了 permessage-deflate 也只压分时与日 K 的帧（connection.ts 逐帧按设置定），别的帧照旧不压；
    // 两头都不带上下文（每帧各压各的），一条连接不留压缩窗口。门槛 1 KiB：ws 的默认值，更小的帧压了不划算。
    perMessageDeflate: {
      serverNoContextTakeover: true,
      clientNoContextTakeover: true,
      threshold: 1024,
    },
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
    const { pathname } = new URL(request.url ?? '/', `http://${LISTEN_HOST}`)
    // 部件子域（w-<随机>.localhost）：不过主接口的 token、Origin 关，也到不了主接口的任何路由；只出部件页与入口脚本。
    if (options.widgets?.claims(request, port)) return options.widgets.serve(request, response)
    // /mcp 先于下面所有的关：它的 Origin 规则与别的接口相反（不许有），自己过 Host、Origin、MCP 令牌三关，不看运行 token。
    if (options.mcp && pathname === MCP_PATH) return handleMcp(options.mcp, request, response, port, options.version)
    if (options.site?.claims(request, pathname)) return options.site.route(request, response, port)
    // 同源的 GET 浏览器不带 Origin（只有跨源请求和 POST 等才带）：网页版里界面与服务同源，凭 Sec-Fetch-Site 认出来，按本来源算；
    // 不是浏览器发的请求（没有 Sec-Fetch-Site）照旧算没有 Origin、被拒。
    const origin =
      request.headers.origin ??
      (options.site && request.headers['sec-fetch-site'] === 'same-origin'
        ? `http://${LISTEN_HOST}:${port}`
        : undefined)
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
    if (pathname === TICKET_PATH) {
      if (request.method !== 'POST')
        return send(response, 405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST, OPTIONS' })
      return send(
        response,
        200,
        tickets.issue(origin ?? '', { principal: decision.principal, role: decision.role }),
        cors,
      )
    }
    if (options.site && pathname === LAUNCH_PATH) {
      if (request.method !== 'POST')
        return send(response, 405, { error: 'method_not_allowed' }, { ...cors, allow: 'POST, OPTIONS' })
      return send(response, 200, { url: options.site.launchUrl(port) }, cors)
    }
    const replyRaw = (cached: UndoReply) => {
      response.writeHead(cached.status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...cors,
      })
      response.end(cached.body)
    }
    const undoKey =
      decision.role === 'ui' && isUndoRoute(request.method, pathname)
        ? parseUndoKey(request.headers['idempotency-key'])
        : null
    const undoScoped = undoKey ? `${decision.principal}|${request.method}|${pathname}|${undoKey}` : null
    if (undoScoped) {
      const hit = undoLog.get(undoScoped)
      if (hit) return replyRaw(hit)
      const pending = undoInflight.get(undoScoped)
      if (pending) {
        const settled = await pending
        if (settled) return replyRaw(settled)
      }
    }
    let finishUndo: ((reply: UndoReply | null) => void) | null = null
    if (undoScoped) {
      let resolveInflight!: (reply: UndoReply | null) => void
      const inflight = new Promise<UndoReply | null>((resolve) => {
        resolveInflight = resolve
      })
      undoInflight.set(undoScoped, inflight)
      finishUndo = (reply) => {
        if (!finishUndo) return
        finishUndo = null
        if (reply) undoLog.set(undoScoped, reply, decision.principal === MAIN_PRINCIPAL)
        resolveInflight(reply)
      }
      captureUndoReply(response, finishUndo)
    }
    try {
      const management =
        decision.principal === MAIN_PRINCIPAL ? options : options.dev?.sourceManagementOf?.(decision.principal)
      const dataSources = await management?.dataSources?.(request, pathname, decision.role)
      if (dataSources) return send(response, dataSources.status, dataSources.body, cors)
      const listReply = await routeConnectionList(
        options.connectionList,
        request,
        pathname,
        decision.role,
        decision.principal,
      )
      if (listReply) return send(response, listReply.status, listReply.body, cors)
      const ashareRouting = await options.ashareRouting?.(request, pathname, decision.role)
      if (ashareRouting) return send(response, ashareRouting.status, ashareRouting.body, cors)
      const connectionsReply = await routeConnections(options.connections, request, pathname, decision.role)
      if (connectionsReply) return send(response, connectionsReply.status, connectionsReply.body, cors)
      const networkReply = await routeNetwork(options.network, request, pathname, decision.role)
      if (networkReply) return send(response, networkReply.status, networkReply.body, cors)
      const refreshReply = await routeRefresh(options.refresh, request, pathname, decision.role)
      if (refreshReply) return send(response, refreshReply.status, refreshReply.body, cors)
      if (await routeChat(options.chat, request, response, pathname, decision.role, cors)) return
      if (await routeInbox(options.inbox, request, response, pathname, decision.role, decision.principal, cors)) return
      if (await routeCnWatch(options.cnWatch, request, response, pathname, decision.role, decision.principal, cors))
        return
      // 体检（#2787）在 /data-status 下面，要排在 routeDataStatus 之前（它认整族路径）
      if (
        await routeDataHealth(options.dataStatus, request, response, pathname, decision.role, decision.principal, cors)
      )
        return
      if (
        await routeDataStatus(options.dataStatus, request, response, pathname, decision.role, decision.principal, cors)
      )
        return
      if (await routeMonitor(options.monitor, request, response, pathname, decision.role, decision.principal, cors))
        return
      if (await routePacks(options.packs, request, response, pathname, decision.role, decision.principal, cors)) return
      if (await routeBackup(options.backup, request, response, pathname, decision.role, decision.principal, cors))
        return
      if (await routeTasks(options.tasks, request, response, pathname, decision.role, decision.principal, cors)) return
      if (await routePageCalls(options.pageCalls, request, response, pathname, decision.role, decision.principal, cors))
        return
      if (await routeMcpAdmin(options.mcp, request, response, pathname, decision.role, decision.principal, port, cors))
        return
      if (await routeResearch(research, hub, request, response, pathname, decision.role, decision.principal, cors))
        return
      if (await routeClosePipeline(closePipeline, request, response, pathname, decision.role, decision.principal, cors))
        return
      const credentials = await routeCredentials(management?.credentials ?? [], request, pathname, decision.role)
      if (credentials) return send(response, credentials.status, credentials.body, cors)
    } finally {
      if (undoScoped) {
        finishUndo?.(null)
        undoInflight.delete(undoScoped)
      }
    }
    if (request.method !== 'GET')
      return send(response, 405, { error: 'method_not_allowed' }, { ...cors, allow: CORS_METHODS })
    if (options.widgets && pathname === WIDGETS_PATH) return send(response, 200, options.widgets.list(), cors)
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
    const credential = offered ? tickets.redeem(offered.ticket, request.headers.origin) : null
    if (credential === null) return rejectUpgrade(socket, 401)
    const scope = hub.scope(credential.principal)
    if (!scope) return rejectUpgrade(socket, 401)
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const connection = serveConnection(ws, {
        version: options.version,
        scope,
        role: credential.role,
        ...(options.historyCache ? { historyCache: options.historyCache } : {}),
        // 常驻订阅是服务全局的，只认 main 范围的界面：别的范围（别的主体）发来的列表不许换掉 main 的订阅。
        ...(credential.principal === MAIN_PRINCIPAL
          ? { watchDerivatives: (symbols: readonly string[]) => derivativesWatch.set(symbols, scope) }
          : {}),
        ...(refresh ? { compress: (kind: CompressKind) => refresh.get().compress[kind] } : {}),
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
        return await listenHttp(server, port)
      } catch (error) {
        listening = null
        throw error
      }
    },
    async close() {
      const server = listening
      if (!server) return
      listening = null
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
      derivativesWatch.close()
      options.mcp?.close()
      // 连接都关了再关交易模块的库（释放独占锁），免得关库时还有命令在跑
      await closePipeline?.close()
      hub.close?.()
      await research?.close()
    },
  }
}

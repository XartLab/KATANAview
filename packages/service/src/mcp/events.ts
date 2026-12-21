// SPDX-License-Identifier: AGPL-3.0-only
// MCP 的对外事件流（#2778，TSP 对齐表 O04）：
//   POST /mcp/events/ticket        过 /mcp 的三关与限流（agentGate）→ {ticket, expiresIn, stream}：一次性、60 秒有效的票据
//   GET  /mcp/events?ticket=<票据>  标准 SSE（text/event-stream）：id: 是续传编号，Last-Event-ID（请求头，或查询串 lastEventId）续传；每 15 秒一行注释心跳
// 口径照 TSP（MIT，提交 ef7a9c9，2026-12-07 读）backend/app/services/event_tickets.py 与 backend/app/api/events.py：
// EventSource 带不了 Authorization 头，所以先用令牌换一次性短期票据（TTL_S = 60），再凭查询串里的票据开流；心跳是注释行（_HEARTBEAT_S = 15）。只照口径重写，没有拷代码。
// 跟它不一样的：票据存摘要、出示一次就作废（同 access.ts 的 WebSocket 票据，同一份 TicketStore）；开流时再查一次令牌还在不在（作废了的令牌换来的票据不给开）；
// 作废令牌时它开着的流一并断开；可续传（journal.ts），它没有。
// Host 要对、Origin 必须没有（同 /mcp：浏览器里的网页开不了，决策记录 0060 第 4 节）。只监听本机（server.ts 的 LISTEN_HOST），不做 WebSocket（#2300 第 1 项另做）。
// 事件来自已有的两处，不另起事件总线：监控的事件流（monitor/events.ts 的 EventLog.subscribe：alert.price 是告警触发、alert.health 是监控规则触发）
// 与无人值守任务的运行结束（tasks/runs.ts 的 onFinish）；接线在 production.ts、dev/run.ts。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import type { MonitorEvent } from '../monitor/events.ts'
import type { Run } from '../tasks/runs.ts'
import type { Stream } from './feed.ts'
import { EVENTS_PATH, MAX_PENDING_BYTES } from './timing.ts'
import { since, type EventInput, type McpEvent } from './journal.ts'
import { agentGate } from './route.ts'
import type { McpService } from './service.ts'

/** 监控事件流里的两类：alert.price（价格告警触发，编号是触发记录 id）、alert.health（监控规则触发，编号是事件 id）；别的不出。 */
export function fromMonitorEvent(event: MonitorEvent): EventInput | null {
  // 价格告警的 detail 本来就以品种开头（alerts/webhook.ts 的 noticeText）：已经写了对象的不再重复一遍。
  const summary = event.detail.includes(event.subject) ? event.detail : `${event.subject} ${event.detail}`
  if (event.code === 'alert.price') return { kind: 'alert', ref: event.ref ?? event.id, summary, at: event.at }
  if (event.code === 'alert.health') return { kind: 'rule', ref: event.id, summary, at: event.at }
  return null
}

/** 无人值守任务的一次运行结束了（跑完、被停、失败都算，摘要里写是哪种）；编号是运行 id。 */
export function fromRun(run: Run): EventInput | null {
  if (run.status === 'running') return null
  const reason = run.stop ? ` (${run.stop.code})` : ''
  return {
    kind: 'task',
    ref: run.id,
    summary: `${run.taskName}: ${run.status}${reason}`,
    at: run.endedAt ?? run.startedAt,
  }
}

/** 接线（production.ts、dev/run.ts）：监控事件流里的两类转进 main 范围的事件流；返回取消订阅。 */
export function relayMonitorEvents(
  mcp: Pick<McpService, 'publish'>,
  log: { subscribe(listener: (event: MonitorEvent) => void): () => void },
): () => void {
  return log.subscribe((event) => {
    const input = fromMonitorEvent(event)
    if (input) mcp.publish(MAIN_PRINCIPAL, input)
  })
}

/** 接线：任务服务的 onRunFinished。 */
export const relayRun =
  (mcp: Pick<McpService, 'publish'>) =>
  (principal: Principal, run: Run): void => {
    const input = fromRun(run)
    if (input) mcp.publish(principal, input)
  }

/** 一条事件的 SSE 帧：id 行是续传编号，event 行是类，data 是一行 JSON。 */
export const sseFrame = (event: McpEvent): string =>
  `id: ${event.id}\nevent: ${event.kind}\ndata: ${JSON.stringify(event)}\n\n`
/** 缺口：先于补推的事件发，不带 id（不改 Agent 手里的 Last-Event-ID）。 */
export const gapFrame = (reason: string): string => `event: gap\ndata: ${JSON.stringify({ reason })}\n\n`
export const HEARTBEAT_FRAME = ': ping\n\n'

function plain(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

/** POST /mcp/events/ticket。 */
export function handleEventsTicket(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
): void {
  const who = agentGate(service, request, response, port, 'POST')
  if (!who) return
  // 票据不绑来源（Agent 不带 Origin，开流也不许带），出示时同样按空来源对。
  const issued = service.tickets.issue('', { principal: who.principal, name: who.name, version: who.version })
  // 请求体用不上；没读的体由 node 丢掉。
  request.resume()
  plain(response, 200, {
    ticket: issued.ticket,
    expiresIn: issued.expiresIn,
    stream: `${EVENTS_PATH}?ticket=${encodeURIComponent(issued.ticket)}`,
  })
}

/** GET /mcp/events?ticket=。 */
export function handleEventsStream(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
): void {
  if (request.headers.host !== `127.0.0.1:${port}`) return plain(response, 403, { error: 'forbidden' })
  if (request.headers.origin !== undefined) return plain(response, 403, { error: 'forbidden' })
  if (request.method !== 'GET') return plain(response, 405, { error: 'method_not_allowed' }, { allow: 'GET' })
  const query = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams
  const presented = query.get('ticket') ?? ''
  const ticket = presented === '' ? null : service.tickets.redeem(presented, '')
  const scope = ticket ? service.of(ticket.principal) : null
  const current = ticket && scope ? scope.tokens.current(ticket.name) : null
  // 令牌没了（作废）或换过新（版本对不上）：换新前拿到的票据作废。
  const kinds = current && current.version === ticket?.version ? current.events : null
  if (!ticket || !scope || !kinds) return plain(response, 401, { error: 'invalid_ticket' })
  const header = request.headers['last-event-id']
  const lastEventId = (Array.isArray(header) ? header[0] : header) ?? query.get('lastEventId')
  let closed = false
  let timer: ReturnType<typeof setInterval> | null = null
  let detach: (() => void) | null = null
  const stop = () => {
    if (closed) return
    closed = true
    if (timer) clearInterval(timer)
    detach?.()
  }
  // 连着却不读的客户端：写缓冲在涨，到顶就直接断（end 会等缓冲发完，留着那份内存）。
  const write = (frame: string) => {
    if (closed) return
    response.write(frame)
    if (response.writableLength <= MAX_PENDING_BYTES) return
    stop()
    response.destroy()
  }
  const stream: Stream = {
    name: ticket.name,
    kinds,
    push: (event) => write(sseFrame(event)),
    close: () => {
      stop()
      response.end()
    },
  }
  detach = scope.feed.attach(stream)
  if (!detach) return plain(response, 503, { error: 'too_many_streams' })
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  })
  // 先写一行注释：头和这一行马上出去，Agent 知道流开了（不用等第一个事件或心跳）。
  response.write(': katana mcp events\n\n')
  // 续传与挂流之间没有 await：这段同步跑完才会有新事件进来，补推和实时之间不重不漏。
  const resume = since(scope.feed.journal(), lastEventId, kinds)
  if (resume.gap) response.write(gapFrame(resume.gap))
  for (const event of resume.events) response.write(sseFrame(event))
  timer = setInterval(() => write(HEARTBEAT_FRAME), service.heartbeatMs)
  timer.unref()
  response.once('close', stop)
}

// SPDX-License-Identifier: AGPL-3.0-only
import { request, type IncomingMessage } from 'node:http'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken, MAIN_PRINCIPAL } from '../access.ts'
import { createEventLog } from '../monitor/events.ts'
import { createPageCallsService } from '../page-calls/queue.ts'
import { createService, type Service } from '../server.ts'
import type { Run } from '../tasks/runs.ts'
import { goodHeaders, send } from '../test-support.ts'
import { fromRun, relayMonitorEvents, relayRun } from './events.ts'
import { createMcpService, type McpTuning } from './service.ts'

// MCP 的对外事件流（#2778，TSP O04）：起真服务，用原始 HTTP 读 SSE。
// 换票据（令牌 + 限流）→ 开流（一次性、60 秒）→ 收事件（id: 是续传编号）→ 断开后带 Last-Event-ID 续上不丢 → 按令牌的事件范围过滤 → 心跳 → 作废令牌断流。

const ORIGIN = 'http://127.0.0.1:5173'
const running: Service[] = []
const sockets: IncomingMessage[] = []
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy()
  await Promise.all(running.splice(0).map((service) => service.close()))
})

async function boot(tuning: McpTuning = {}) {
  const token = generateToken()
  const mcp = createMcpService({ pageCalls: createPageCallsService(), tuning: { epoch: 'e1', ...tuning } })
  const service = createService({ token, allowedOrigins: [ORIGIN], version: '9.9.9', mcp })
  running.push(service)
  const port = await service.listen(0)
  const ui = async (method: string, path: string, body?: unknown) => {
    const reply = await send({
      port,
      path,
      method,
      headers: {
        ...goodHeaders(port, ORIGIN, token),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: reply.status, body: JSON.parse(reply.body || 'null') as Record<string, any> }
  }
  const issue = async (name: string, events?: string[]) =>
    (await ui('POST', '/mcp/tokens', { name, ...(events ? { events } : {}) })).body.token as string
  const ticket = async (mcpToken: string, headers: Record<string, string> = {}) => {
    const reply = await send({
      port,
      path: '/mcp/events/ticket',
      method: 'POST',
      headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${mcpToken}`, ...headers },
    })
    return {
      status: reply.status,
      headers: reply.headers,
      body: JSON.parse(reply.body || 'null') as Record<string, any>,
    }
  }
  /** 开流：收到的字节一直累积在 text 里；until 等到某段文字出现。 */
  const open = (path: string, headers: Record<string, string> = {}) =>
    new Promise<{
      status: number
      headers: IncomingMessage['headers']
      text: () => string
      until: (needle: string | RegExp) => Promise<void>
      ended: () => Promise<void>
    }>((resolve, reject) => {
      const req = request({
        host: '127.0.0.1',
        port,
        path,
        method: 'GET',
        headers: { host: `127.0.0.1:${port}`, ...headers },
      })
      req.on('error', reject)
      req.on('response', (response) => {
        sockets.push(response)
        let text = ''
        let ended = false
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => (text += chunk))
        response.on('end', () => (ended = true))
        const poll = async (done: () => boolean) => {
          for (let waited = 0; !done(); waited += 5) {
            if (waited > 3000) throw new Error(`等不到：${text}`)
            await new Promise((wait) => setTimeout(wait, 5))
          }
        }
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          text: () => text,
          until: (needle) => poll(() => (typeof needle === 'string' ? text.includes(needle) : needle.test(text))),
          ended: () => poll(() => ended),
        })
      })
      req.end()
    })
  const ids = (text: string) => [...text.matchAll(/^id: (.+)$/gm)].map((match) => match[1])
  return { port, mcp, ui, issue, ticket, open, ids }
}

const alert = (ref: string) => ({ kind: 'alert' as const, ref, summary: `600519.SH 上穿 ${ref}`, at: 1 })

describe('MCP 事件流（#2778）', () => {
  it('令牌换票据 → 开 SSE → 收事件：id 是续传编号，data 是编号与摘要', async () => {
    const { issue, ticket, open, mcp } = await boot()
    const issued = await ticket(await issue('claude-code'))
    expect(issued.status).toBe(200)
    expect(issued.body).toMatchObject({ ticket: expect.any(String), expiresIn: 60 })
    expect(issued.body.stream).toBe(`/mcp/events?ticket=${encodeURIComponent(issued.body.ticket)}`)
    const stream = await open(issued.body.stream)
    expect(stream.status).toBe(200)
    expect(stream.headers['content-type']).toBe('text/event-stream; charset=utf-8')
    await stream.until(': katana mcp events')
    mcp.publish(MAIN_PRINCIPAL, alert('t-1'))
    await stream.until('t-1')
    expect(stream.text()).toContain(
      `id: e1-1\nevent: alert\ndata: ${JSON.stringify({ kind: 'alert', ref: 't-1', summary: '600519.SH 上穿 t-1', at: 1, id: 'e1-1' })}\n\n`,
    )
  })

  it('票据只能用一次；过了 60 秒作废；错的票据 401', async () => {
    let now = Date.parse('2026-12-07T01:00:00Z')
    const { issue, ticket, open } = await boot({ now: () => now })
    const mcpToken = await issue('claude-code')
    const once = await ticket(mcpToken)
    expect((await open(once.body.stream)).status).toBe(200)
    expect((await open(once.body.stream)).status).toBe(401)
    const late = await ticket(mcpToken)
    now += 60_000
    const expired = await open(late.body.stream)
    expect(expired.status).toBe(401)
    expect((await open('/mcp/events?ticket=nope')).status).toBe(401)
    expect((await open('/mcp/events')).status).toBe(401)
    // 刚好差一毫秒还算数
    const edge = await ticket(mcpToken)
    now += 59_999
    expect((await open(edge.body.stream)).status).toBe(200)
  })

  it('断开后带 Last-Event-ID 续上：断开期间的事件一条不丢，已收过的不重发（请求头与查询串都认）', async () => {
    const { issue, ticket, open, mcp, ids } = await boot()
    const mcpToken = await issue('claude-code')
    const first = await open((await ticket(mcpToken)).body.stream)
    await first.until(': katana')
    mcp.publish(MAIN_PRINCIPAL, alert('a'))
    mcp.publish(MAIN_PRINCIPAL, alert('b'))
    await first.until('e1-2')
    expect(ids(first.text())).toEqual(['e1-1', 'e1-2'])
    sockets.pop()!.destroy()
    // 断开期间来了两条
    mcp.publish(MAIN_PRINCIPAL, alert('c'))
    mcp.publish(MAIN_PRINCIPAL, alert('d'))
    const resumed = await open((await ticket(mcpToken)).body.stream, { 'last-event-id': 'e1-2' })
    await resumed.until('e1-4')
    mcp.publish(MAIN_PRINCIPAL, alert('e'))
    await resumed.until('e1-5')
    expect(ids(resumed.text())).toEqual(['e1-3', 'e1-4', 'e1-5'])
    expect(resumed.text()).not.toContain('event: gap')
    // EventSource 自己带不了请求头时用查询串
    const byQuery = await open(`${(await ticket(mcpToken)).body.stream}&lastEventId=e1-4`)
    await byQuery.until('e1-5')
    expect(ids(byQuery.text())).toEqual(['e1-5'])
    // 服务重启过（别的启动编号）：先报缺口，再补缓冲里的全部
    const restarted = await open((await ticket(mcpToken)).body.stream, { 'last-event-id': 'zz-9' })
    await restarted.until('e1-5')
    expect(restarted.text()).toContain('event: gap\ndata: {"reason":"restarted"}')
    expect(ids(restarted.text())).toEqual(['e1-1', 'e1-2', 'e1-3', 'e1-4', 'e1-5'])
  })

  it('按令牌的事件范围过滤：只收任务的令牌收不到告警；事件范围有认不得的类 400', async () => {
    const { issue, ticket, open, mcp, ids, ui } = await boot()
    expect((await ui('POST', '/mcp/tokens', { name: 'bad', events: ['orders'] })).status).toBe(400)
    const stream = await open((await ticket(await issue('reporter', ['task']))).body.stream)
    await stream.until(': katana')
    mcp.publish(MAIN_PRINCIPAL, alert('hidden'))
    mcp.publish(MAIN_PRINCIPAL, { kind: 'task', ref: 'run-1', summary: '盘前简报: done', at: 2 })
    await stream.until('run-1')
    expect(stream.text()).not.toContain('hidden')
    expect(ids(stream.text())).toEqual(['e1-2'])
    const listed = (await ui('GET', '/mcp/tokens')).body.tokens as { name: string; events: string[] }[]
    expect(listed.find((row) => row.name === 'reporter')!.events).toEqual(['task'])
  })

  it('心跳是注释行；作废令牌：它开着的流断开，换来没用的票据也开不了', async () => {
    const { issue, ticket, open, ui } = await boot({ heartbeatMs: 20 })
    const mcpToken = await issue('claude-code')
    const stream = await open((await ticket(mcpToken)).body.stream)
    await stream.until(': ping\n\n')
    const spare = await ticket(mcpToken)
    expect((await ui('DELETE', '/mcp/tokens/claude-code')).status).toBe(200)
    await stream.ended()
    expect((await open(spare.body.stream)).status).toBe(401)
  })

  it('连着却不读的客户端：积压到顶就断开，重连后照续传账补', async () => {
    const { issue, ticket, open, mcp, ids } = await boot()
    const mcpToken = await issue('claude-code')
    const stuck = await open((await ticket(mcpToken)).body.stream)
    await stuck.until(': katana')
    const socket = sockets.at(-1)!
    socket.pause()
    const dropped = new Promise<void>((resolve) => socket.once('close', resolve))
    socket.on('error', () => undefined)
    // 每条 64 KB，共 25 MB：远超两端的内核缓冲加上限。
    const big = 'x'.repeat(64 * 1024)
    for (let i = 0; i < 400; i += 1) {
      mcp.publish(MAIN_PRINCIPAL, alert(`${i}-${big}`))
      if (i % 20 === 0) await new Promise((wait) => setTimeout(wait, 1))
    }
    socket.resume()
    await dropped
    expect(ids(stuck.text()).length).toBeLessThan(400)
    const resumed = await open((await ticket(mcpToken)).body.stream, { 'last-event-id': 'e1-399' })
    await resumed.until('id: e1-400')
    expect(ids(resumed.text())).toEqual(['e1-400'])
  })

  it('同名换新（含收窄事件范围）：旧令牌开着的流断开；换新前拿到的票据作废（PR #2782 审查）', async () => {
    const { issue, ticket, open, mcp, ui } = await boot()
    const old = await issue('claude-code')
    const stream = await open((await ticket(old)).body.stream)
    await stream.until(': katana')
    const spare = await ticket(old)
    // 换新并把事件范围收窄到只收任务：旧客户端不该再收到告警
    expect((await ui('POST', '/mcp/tokens', { name: 'claude-code', events: ['task'] })).status).toBe(200)
    mcp.publish(MAIN_PRINCIPAL, alert('after-reissue'))
    await stream.ended()
    expect(stream.text()).not.toContain('after-reissue')
    expect((await open(spare.body.stream)).status).toBe(401)
  })

  it('同名换新但事件范围不变：换新前的票据照样作废（票据绑令牌的这一版，不只绑名字）', async () => {
    const { issue, ticket, open } = await boot()
    const old = await issue('claude-code')
    const spare = await ticket(old)
    const fresh = await issue('claude-code')
    expect((await open(spare.body.stream)).status).toBe(401)
    expect((await open((await ticket(fresh)).body.stream)).status).toBe(200)
  })

  it('同 /mcp 的关：带 Origin、Host 不对 403；换票据要 MCP 令牌，超了限流 429', async () => {
    const { issue, ticket, open, port } = await boot({ rate: { perMinute: 60, burst: 1 } })
    const mcpToken = await issue('claude-code')
    expect((await ticket(mcpToken, { origin: ORIGIN })).status).toBe(403)
    expect((await ticket('nope')).status).toBe(401)
    const good = await ticket(mcpToken)
    expect(good.status).toBe(200)
    const limited = await ticket(mcpToken)
    expect(limited.status).toBe(429)
    expect(limited.headers['retry-after']).toBe('1')
    expect((await open(good.body.stream, { origin: ORIGIN })).status).toBe(403)
    expect((await open(good.body.stream, { host: `evil.example:${port}` })).status).toBe(403)
  })

  it('事件从哪来：监控事件流里的告警触发与监控规则触发转进 main，别的不转；任务运行结束转进它的范围', () => {
    const mcp = createMcpService({ pageCalls: createPageCallsService(), tuning: { epoch: 'e1' } })
    const log = createEventLog(
      () => 5,
      () => 'evt-1',
    )
    relayMonitorEvents(mcp, log)
    log.append({ tier: 'action', code: 'alert.price', subject: '600519.SH', detail: '上穿 1500', ref: 'trig-1' })
    log.append({ tier: 'notice', code: 'link.down', subject: 'okx', detail: '断线' })
    // 价格告警的正文已经以品种开头（noticeText）：摘要里不重复
    log.append({
      tier: 'action',
      code: 'alert.price',
      subject: 'BTC.OKX',
      detail: 'BTC.OKX 价格告警触发',
      ref: 'trig-2',
    })
    log.append({ tier: 'notice', code: 'alert.health', subject: 'OKX', detail: '延迟 p95 900 >= 800' })
    const run = {
      id: 'run-1',
      taskName: '盘前简报',
      status: 'failed',
      stop: { code: 'maxSteps' },
      startedAt: 1,
      endedAt: 9,
    }
    relayRun(mcp)('lane-1', run as Run)
    expect(mcp.of(MAIN_PRINCIPAL).feed.journal().events).toEqual([
      { id: 'e1-1', kind: 'alert', ref: 'trig-1', summary: '600519.SH 上穿 1500', at: 5 },
      { id: 'e1-2', kind: 'alert', ref: 'trig-2', summary: 'BTC.OKX 价格告警触发', at: 5 },
      { id: 'e1-3', kind: 'rule', ref: 'evt-1', summary: 'OKX 延迟 p95 900 >= 800', at: 5 },
    ])
    expect(mcp.of('lane-1').feed.journal().events).toEqual([
      { id: 'e1-1', kind: 'task', ref: 'run-1', summary: '盘前简报: failed (maxSteps)', at: 9 },
    ])
    expect(fromRun({ ...run, status: 'running' } as Run)).toBeNull()
  })
})

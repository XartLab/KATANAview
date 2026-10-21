// SPDX-License-Identifier: AGPL-3.0-only
// 测试车道（#324，只在开发 / 测试入口里有）：一个服务进程跑完整个浏览器测试，用例并行互不干扰——每个用例一条车道，
// 有自己的 token、自己手动拨的时钟、自己的回放登记；用车道的 token 换的票据、开的连接，数据源都用这条车道的时钟。
// 控制接口只有一个管理 token 的人够得着（由 playwright.config.ts 随机生成，经环境变量交给服务与测试进程），不是运行的 token：
//   POST   /__test/lanes              {now?}   新建车道，回 { lane, token }
//   POST   /__test/lanes/<lane>/clock {now}    设车道时间；等这条车道上所有连接的出站帧都写出去才回
//   DELETE /__test/lanes/<lane>                清理：关掉这条车道上的连接
// 管理接口要求 Host 是 127.0.0.1:端口、没有 Origin（页面里的脚本带着 Origin，够不着），再验管理 token。

import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { generateToken, MAIN_PRINCIPAL, type Principal } from '../access.ts'
import type { DevExtension } from '../server.ts'
import { createScope, type SourceAdapter, type SourceHub, type SourceScope } from '../sources.ts'
import { createManualClock, type ManualClock } from './manual-clock.ts'

type TrackedConnection = { settled(): Promise<void>; shutdown(): void }

type Lane = { id: string; token: string; clock: ManualClock; scope: SourceScope; connections: Set<TrackedConnection> }

export type Lanes = DevExtension & SourceHub & { count(): number }

const digest = (value: string) => createHash('sha256').update(value).digest()
const MAX_BODY = 1024

async function readJson(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) return null
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function reply(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(body))
}

export function createLanes({
  adapters,
  main,
  adminToken,
}: {
  adapters: readonly SourceAdapter[]
  /** 不带车道的 token（运行的 token）看到的范围：开发时手动用服务，用墙钟。 */
  main: SourceScope
  adminToken: string
}): Lanes {
  if (adminToken.length < 32) throw new Error('管理 token 太短（至少 32 个字符）')
  const admin = digest(adminToken)
  const lanes = new Map<string, Lane>()
  const byToken = new Map<string, Lane>()
  let counter = 0

  function create(now: number): Lane {
    const id = `lane-${++counter}`
    const clock = createManualClock(now)
    const connections = new Set<TrackedConnection>()
    const scope: SourceScope = {
      ...createScope(adapters, clock),
      connected: (connection) => void connections.add(connection),
      disconnected: (connection) => void connections.delete(connection),
    }
    const lane: Lane = { id, token: generateToken(), clock, scope, connections }
    lanes.set(id, lane)
    byToken.set(digest(lane.token).toString('base64url'), lane)
    return lane
  }

  function remove(lane: Lane) {
    lanes.delete(lane.id)
    byToken.delete(digest(lane.token).toString('base64url'))
    for (const connection of lane.connections) connection.shutdown()
  }

  return {
    count: () => lanes.size,
    scope: (principal: Principal) => (principal === MAIN_PRINCIPAL ? main : (lanes.get(principal)?.scope ?? null)),
    resolveToken: (token) => byToken.get(digest(token).toString('base64url'))?.id ?? null,
    closing() {
      for (const lane of lanes.values()) remove(lane)
    },
    async route(request, response, port) {
      if (request.headers.host !== `127.0.0.1:${port}` || request.headers.origin !== undefined) {
        reply(response, 403, { error: 'forbidden' })
        return true
      }
      const bearer = request.headers.authorization
      const presented = bearer?.startsWith('Bearer ') ? bearer.slice('Bearer '.length) : ''
      if (presented === '' || !timingSafeEqual(digest(presented), admin)) {
        reply(response, 401, { error: 'unauthorized' })
        return true
      }
      const parts = new URL(request.url ?? '/', 'http://127.0.0.1').pathname.split('/').filter(Boolean)
      // ['__test', 'lanes', <lane>?, 'clock'?]
      const lane = parts[2] === undefined ? undefined : lanes.get(parts[2])
      if (request.method === 'POST' && parts.length === 2 && parts[1] === 'lanes') {
        const body = await readJson(request)
        const now = body?.now
        if (body === null || (now !== undefined && (typeof now !== 'number' || !Number.isFinite(now)))) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        const created = create(typeof now === 'number' ? now : Date.now())
        reply(response, 200, { lane: created.id, token: created.token })
        return true
      }
      if (parts[1] === 'lanes' && parts.length >= 3 && !lane) {
        reply(response, 404, { error: 'not_found' })
        return true
      }
      if (lane && request.method === 'POST' && parts.length === 4 && parts[3] === 'clock') {
        const body = await readJson(request)
        const now = body?.now
        if (typeof now !== 'number' || !Number.isFinite(now)) {
          reply(response, 400, { error: 'invalid_request' })
          return true
        }
        lane.clock.set(now)
        // 该推的数据已经在路上才回：等这条车道上每个连接排队的、在跑的都写出去。
        await Promise.all([...lane.connections].map((connection) => connection.settled()))
        reply(response, 200, { now })
        return true
      }
      if (lane && request.method === 'DELETE' && parts.length === 3) {
        remove(lane)
        reply(response, 200, { ok: true })
        return true
      }
      reply(response, 404, { error: 'not_found' })
      return true
    },
  }
}

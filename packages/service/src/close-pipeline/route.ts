// SPDX-License-Identifier: AGPL-3.0-only
// 盘后管道的 HTTP 接口（#2998），只给 ui 角色（agent 角色 403：管道是界面的事，同 /tasks）：
//   GET  /close-pipeline                       {source, running, lastSuccess, waiting, checking, runs: [...新的在前]}（每条带各阶段的状态、进度、计数、说明）；等这一轮检查看完再回
//   POST /close-pipeline/run  {date?}          手动跑一次 → {run}；有在跑的 409 busy；日子不对（不是交易日、还没到 15:35、超出 30 天）400 invalid_date
//   GET  /close-pipeline/enriched?date=&symbol= 那天增强表里这只票的一行 → {date, source, columns, row}；没跑过 404 not_found，没有这只 404 no_symbol
// 范围没了（车道删了）404。过的关同别的接口：Host、Origin、Bearer token。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { ClosePipelineService } from './service.ts'

export const CLOSE_PIPELINE_PATH = '/close-pipeline'
const MAX_REQUEST = 1024
const DATE = /^\d{4}-\d{2}-\d{2}$/
const SYMBOL = /^[A-Za-z0-9.]{1,32}$/

export async function routeClosePipeline(
  service: ClosePipelineService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: Role,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== CLOSE_PIPELINE_PATH && !pathname.startsWith(`${CLOSE_PIPELINE_PATH}/`)) return false
  const reply = (status: number, body: unknown) => {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...cors,
    })
    response.end(JSON.stringify(body))
    return true
  }
  if (role !== 'ui') return reply(403, { error: 'forbidden' })
  const scope = service?.of(principal)
  if (!scope) return reply(404, { error: 'not_found' })
  const method = request.method
  try {
    if (pathname === CLOSE_PIPELINE_PATH) {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      // 等这一轮检查看完再回：第一次打开（范围刚起）时，补跑这时已经起来了，界面一读就看得到。
      await scope.ready()
      return reply(200, scope.state())
    }
    if (pathname === `${CLOSE_PIPELINE_PATH}/run`) {
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_REQUEST)
      const date = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).date : undefined
      if (date !== undefined && (typeof date !== 'string' || !DATE.test(date)))
        return reply(400, { error: 'invalid', field: 'date' })
      const started = scope.start(date)
      if (started.ok) return reply(200, { run: started.run })
      return reply(started.error === 'busy' ? 409 : started.error === 'closed' ? 404 : 400, { error: started.error })
    }
    if (pathname === `${CLOSE_PIPELINE_PATH}/enriched`) {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const params = new URL(request.url ?? '/', 'http://localhost').searchParams
      const date = params.get('date') ?? ''
      const symbol = params.get('symbol') ?? ''
      if (!DATE.test(date)) return reply(400, { error: 'invalid', field: 'date' })
      if (!SYMBOL.test(symbol)) return reply(400, { error: 'invalid', field: 'symbol' })
      const file = scope.enriched(date)
      if (!file) return reply(404, { error: 'not_found' })
      const row = file.rows.find((item) => item[0] === symbol)
      if (!row) return reply(404, { error: 'no_symbol' })
      return reply(200, { date: file.date, source: file.source, columns: file.columns, row })
    }
    return reply(404, { error: 'not_found' })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// A 股数据体检的 HTTP 接口（#2787），同数据状态（route.ts）一样只给 ui 角色、过同样的关（Host、Origin、Bearer token）：
//   GET  /data-status/health?instrument=&from=&to=   → {warehouse, at, today, profile, series, skipped, groups}（health.ts）；只读
//   GET  /data-status/health/coverage?instrument=      → 停更、滞后、财务缺期、每日存档的覆盖（health-coverage.ts，#2859）；只读。
//                                                     滞后与财务要问来源，只在给了 instrument 时查
//   POST /data-status/health/refetch                 {kind, instrument, date} → {value}：按来源重取那一天（health-refetch.ts），
//                                                     一条一个请求，界面逐条发、逐条画结果
// 路径在 /data-status 下面，所以服务里要排在 routeDataStatus 之前（它认整族路径，不认的回 404）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import { readCoverageHealth, type HealthScope } from './health-coverage.ts'
import { readDataHealth, type HealthFilter } from './health.ts'
import { parseHealthRefetch, refetchHealthIssue } from './health-refetch.ts'
import { DATA_STATUS_PATH, type DataStatusService } from './route.ts'

export const DATA_HEALTH_PATH = `${DATA_STATUS_PATH}/health`

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** 查询参数：都可选；给了不合格式的回 null（400），不在服务里偷偷忽略。 */
export function parseHealthQuery(params: URLSearchParams): HealthFilter | null {
  const filter: HealthFilter = {}
  const instrument = params.get('instrument')
  const from = params.get('from')
  const to = params.get('to')
  if (instrument !== null) {
    if (instrument === '' || instrument.length > 128) return null
    filter.instrument = instrument
  }
  if (from !== null) {
    if (!DATE.test(from)) return null
    filter.from = from
  }
  if (to !== null) {
    if (!DATE.test(to)) return null
    filter.to = to
  }
  if (filter.from && filter.to && filter.from > filter.to) return null
  return filter
}

export async function routeDataHealth(
  service: DataStatusService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: string,
  principal: Principal,
  cors: Record<string, string>,
  log?: (message: string, error?: unknown) => void,
): Promise<boolean> {
  const coveragePath = `${DATA_HEALTH_PATH}/coverage`
  if (pathname !== DATA_HEALTH_PATH && pathname !== `${DATA_HEALTH_PATH}/refetch` && pathname !== coveragePath)
    return false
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
  if (!service) return reply(404, { error: 'not_found' })
  try {
    const scope = await service.of(principal)
    if (pathname === DATA_HEALTH_PATH) {
      if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const filter = parseHealthQuery(new URL(request.url ?? '/', 'http://localhost').searchParams)
      if (!filter) return reply(400, { error: 'invalid' })
      if (!scope?.warehouse) return reply(200, { warehouse: 'none', at: (scope?.now ?? Date.now)() })
      const health = await readDataHealth(scope.warehouse, scope.now, filter)
      return reply(200, { warehouse: scope.warehouse.readOnly ? 'read-only' : 'ready', ...health })
    }
    if (pathname === coveragePath) {
      if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const filter = parseHealthQuery(new URL(request.url ?? '/', 'http://localhost').searchParams)
      if (!filter) return reply(400, { error: 'invalid' })
      if (!scope?.warehouse) return reply(200, { warehouse: 'none', at: (scope?.now ?? Date.now)() })
      const controller = new AbortController()
      response.on('close', () => {
        if (!response.writableEnded) controller.abort()
      })
      const coverage = await readCoverageHealth(
        { ...(scope as HealthScope), warehouse: scope.warehouse },
        filter.instrument === undefined ? {} : { instrument: filter.instrument },
        controller.signal,
      )
      return reply(200, { warehouse: scope.warehouse.readOnly ? 'read-only' : 'ready', ...coverage })
    }
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    // 请求体上限 1024 字节：三个字段远用不到（同 route.ts 的重新取，起步值，待定，#2388）
    const input = parseHealthRefetch(await readJson(request, 1024))
    if (!input) return reply(400, { error: 'invalid' })
    if (!scope?.warehouse) return reply(409, { error: 'no_warehouse' })
    const controller = new AbortController()
    response.on('close', () => {
      if (!response.writableEnded) controller.abort()
    })
    const done = await refetchHealthIssue({ ...scope, warehouse: scope.warehouse }, input, controller.signal, log)
    return done.ok ? reply(200, { value: done.value }) : reply(done.status, { error: done.error })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

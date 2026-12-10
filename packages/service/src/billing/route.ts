// SPDX-License-Identifier: AGPL-3.0-only
// AI 用量的 HTTP 接口（#2820，决策记录 0062），只给 ui 角色（agent 角色一律 403：预算是人设的，Agent 不能给自己加钱）：
//   GET    /billing                {available, persistent, budgets: [{caller, period, limit, settled, inFlight}], inFlight, models: [{key, source, price, priced, inUse}], statement: [...], callers}
//                                  金额都是整数微美元；价是每百万 token 的微美元；callers 是能设预算的调用方（ui 与每个 MCP 令牌的 cli:<名字>）
//   PUT    /billing/budgets        {budgets: [{caller: '*' | 'ui' | 'cli:<名字>', period: 'day' | 'month', limit}]} → 同 GET；形状不对 400 {error: 'invalid'}
//   PUT    /billing/prices/<键>    {input, output, cacheRead, cacheWrite, cacheWrite1h, maxOutput}（单价可以是 null）→ 同 GET；键是 <供应商>/<模型>
//   DELETE /billing/prices/<键>    改过的价删掉，回到内置的（或没定价）→ 同 GET
// 过的关同别的接口：Host、Origin、Bearer token。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import { BodyError, readJson } from '../credential-admin.ts'
import { parseBudgets, parsePrice, type BillingView, type Meter } from './meter.ts'

export const BILLING_PATH = '/billing'
/** 请求体上限：最多 32 条预算或一个价，16 KiB 绰绰有余（起步值，待定）。 */
const MAX_BODY = 16 * 1024
/** 价目表的键：供应商 id（小写）/ 模型名（用户填的，可见字符，最长 128，同凭据的 MAX_MODEL）。 */
const PRICE_KEY = /^[a-z][a-z0-9-]{0,31}\/[\x21-\x7e]{1,128}$/

export type BillingService = {
  meter: Meter
  /** 现在配着的模型（环境变量那条与凭据库里的），设置里标「在用」，没定价的也列出来。 */
  inUse(): { provider: string; model: string }[]
  /** 能设预算的调用方：ui 与每个 MCP 令牌。 */
  callers(): string[]
}

export type BillingReply = BillingView & { callers: string[] }

export async function routeBilling(
  service: BillingService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: Role,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== BILLING_PATH && !pathname.startsWith(`${BILLING_PATH}/`)) return false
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
  const view = (): BillingReply => ({ ...service.meter.view(service.inUse()), callers: service.callers() })
  const method = request.method
  try {
    if (pathname === BILLING_PATH)
      return method === 'GET' ? reply(200, view()) : reply(405, { error: 'method_not_allowed' })
    if (pathname === `${BILLING_PATH}/budgets`) {
      if (method !== 'PUT') return reply(405, { error: 'method_not_allowed' })
      const body = (await readJson(request, MAX_BODY)) as { budgets?: unknown } | null
      const budgets = parseBudgets(body?.budgets)
      if (!budgets) return reply(400, { error: 'invalid' })
      service.meter.setBudgets(budgets)
      return reply(200, view())
    }
    if (pathname.startsWith(`${BILLING_PATH}/prices/`)) {
      const key = decodeURIComponent(pathname.slice(`${BILLING_PATH}/prices/`.length))
      if (!PRICE_KEY.test(key)) return reply(400, { error: 'invalid' })
      if (method === 'DELETE') {
        service.meter.setPrice(key, null)
        return reply(200, view())
      }
      if (method !== 'PUT') return reply(405, { error: 'method_not_allowed' })
      const price = parsePrice(await readJson(request, MAX_BODY))
      if (!price) return reply(400, { error: 'invalid' })
      service.meter.setPrice(key, price)
      return reply(200, view())
    }
    return reply(404, { error: 'not_found' })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

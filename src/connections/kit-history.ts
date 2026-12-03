// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { validateEndpoint, type ServiceEndpoint } from './local-service'

const strategy = z.enum(['weekly_top10', 'buffered_top10', 'risk_adjusted', 'downside', 'balanced'])
const money = z.string().regex(/^-?\d+(?:\.\d+)?$/)
const symbol = z.string().regex(/^\d{6}\.(?:SH|SZ)$/)
const side = z.enum(['buy', 'sell'])
const run = z.object({
  strategy,
  signals: z.array(z.object({ anchor: z.string(), execute: z.string(), targets: z.array(symbol).max(10) })),
  orders: z
    .array(z.object({ at: z.string(), symbol, side, qty: money, state: z.string(), reason: z.string().optional() }))
    .max(10000),
  fills: z.array(z.object({ at: z.string(), symbol, side, qty: money, price: money, fees: money })).max(10000),
  positions: z.array(z.object({ symbol, qty: money, close: money, value: money })).max(100),
  cash: money,
  equity: money,
})
const schema = z
  .object({
    status: z.enum(['idle', 'running', 'ready', 'error']),
    message: z.string().optional(),
    result: z
      .object({
        start: z.string(),
        end: z.string(),
        universe: z.number().int().positive(),
        excludedActions: z.array(symbol),
        assumptions: z
          .array(
            z.union([
              z.string(),
              z.object({
                id: z.string(),
                message: z.string(),
                values: z.record(z.union([z.string(), z.number()])).optional(),
              }),
            ]),
          )
          .min(1),
        runs: z
          .array(run)
          .length(5)
          .refine((runs) => new Set(runs.map((item) => item.strategy)).size === 5),
      })
      .optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.status === 'ready') !== (value.result !== undefined) || (value.status === 'error' && !value.message))
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'invalid history status' })
  })
export type KitHistorySnapshot = z.infer<typeof schema>
export type KitHistoryResult = NonNullable<KitHistorySnapshot['result']>
export type KitHistoryRun = z.infer<typeof run>
export type KitHistoryStrategy = z.infer<typeof strategy>

export async function requestKitHistory(
  endpoint: ServiceEndpoint,
  action: 'start' | 'status',
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<KitHistorySnapshot> {
  const safe = validateEndpoint(endpoint)
  if (!safe) throw new Error('本机服务地址不合法')
  const response = await fetchImpl(`${safe.url}/kit/history/${action}`, {
    method: action === 'start' ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${safe.token}` },
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw new Error(`本机历史模拟服务返回 ${response.status}`)
  const result = schema.safeParse(await response.json())
  if (!result.success) throw new Error('本机历史模拟服务返回了不合法的数据')
  return result.data
}

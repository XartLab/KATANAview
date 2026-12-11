// SPDX-License-Identifier: AGPL-3.0-only
import { parseBilling, type Billing, type Period, type Price } from './billing'
import { sharedEndpoint } from './builtin-chat'
import type { ServiceEndpoint } from './local-service'

// AI 用量的设置与账单怎么跟本机服务说（#2820）：GET /billing、PUT /billing/budgets、PUT /billing/limits、PUT / DELETE /billing/prices/<键>、POST /billing/recover（packages/service/src/billing/route.ts）。

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createBillingClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const raw = async (path: string, init: RequestInit = {}): Promise<unknown> => {
    const at = await endpoint()
    if (!at) return null
    try {
      const res = await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
      return res.ok ? await res.json().catch(() => null) : null
    } catch {
      return null
    }
  }
  const call = async (path: string, init: RequestInit = {}): Promise<Billing | null> => {
    const body = await raw(path, init)
    return body === null ? null : parseBilling(body)
  }
  return {
    /** 读不到（没连服务、服务不是这一版）是 null；写失败（形状不对）也是 null。 */
    get: () => call('/billing'),
    setBudgets: (budgets: readonly { caller: string; period: Period; limit: number }[]) =>
      call('/billing/budgets', { method: 'PUT', body: JSON.stringify({ budgets }) }),
    setChatMaxOutput: (chatMaxOutput: number) =>
      call('/billing/limits', { method: 'PUT', body: JSON.stringify({ chatMaxOutput }) }),
    /** 把读不回来的账本（与设置）改名保留后从头记：回新状态和挪走的文件；没有可挪的或失败是 null。 */
    recover: async (): Promise<{ billing: Billing; moved: string[] } | null> => {
      const body = await raw('/billing/recover', { method: 'POST' })
      const billing = body === null ? null : parseBilling(body)
      if (!billing) return null
      const moved = (body as { moved?: unknown }).moved
      return {
        billing,
        moved: Array.isArray(moved) ? moved.filter((file): file is string => typeof file === 'string') : [],
      }
    },
    setPrice: (key: string, price: Price) =>
      call(`/billing/prices/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify(price) }),
    resetPrice: (key: string) => call(`/billing/prices/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  }
}

export const billingClient = createBillingClient()

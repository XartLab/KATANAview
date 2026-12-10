// SPDX-License-Identifier: AGPL-3.0-only
import { parseBilling, type Billing, type Period, type Price } from './billing'
import { sharedEndpoint } from './builtin-chat'
import type { ServiceEndpoint } from './local-service'

// AI 用量的设置与账单怎么跟本机服务说（#2820）：GET /billing、PUT /billing/budgets、PUT / DELETE /billing/prices/<键>（packages/service/src/billing/route.ts）。

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createBillingClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Billing | null> => {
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
      return res.ok ? parseBilling(await res.json().catch(() => null)) : null
    } catch {
      return null
    }
  }
  return {
    /** 读不到（没连服务、服务不是这一版）是 null；写失败（形状不对）也是 null。 */
    get: () => call('/billing'),
    setBudgets: (budgets: readonly { caller: string; period: Period; limit: number }[]) =>
      call('/billing/budgets', { method: 'PUT', body: JSON.stringify({ budgets }) }),
    setPrice: (key: string, price: Price) =>
      call(`/billing/prices/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify(price) }),
    resetPrice: (key: string) => call(`/billing/prices/${encodeURIComponent(key)}`, { method: 'DELETE' }),
  }
}

export const billingClient = createBillingClient()

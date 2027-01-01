// SPDX-License-Identifier: AGPL-3.0-only
import type { CnRuleCheck, CnRuleProblem, CnWatchRule, CnWatchRuleDraft } from '@katanaview/market/cn-watch-rules'
import { sharedEndpoint } from '../agent/builtin-chat'
import type { PushChannel } from '../sources/tasks'
import type { ServiceEndpoint } from './local-service'

// A 股异动规则的客户端（#3038）：本机服务的 /watch/cn/rules（packages/service/src/watch/cn-watch-route.ts）。规则存在服务里、判定也在服务里，
// 页面关着照判；这里只读规则与每条规则最近一次的结论，增删改。校验跟服务是同一份（市场包 parseRuleDraft），服务回的错照字段标出来。

export type CnRuleStatus = {
  check: CnRuleCheck | null
  last: { at: number; name: string; symbol?: string } | null
  today: number
}

export type CnWatchView = {
  at: number
  rules: readonly CnWatchRule[]
  status: Readonly<Record<string, CnRuleStatus>>
  /** 可选的通知渠道（不含地址）；没有通知路由（测试车道）是 null。 */
  channels: readonly PushChannel[] | null
  /** 规则文件哪里读不懂。 */
  problem: { kind: 'unreadable' } | { kind: 'bad_rules'; names: readonly string[] } | null
  /** 今天本机服务停着没判的一段。 */
  gap: { from: number | null; to: number } | null
}

export type CnSaveResult =
  | { ok: true; rule: CnWatchRule }
  | { ok: false; problem: CnRuleProblem | { reason: 'offline' | 'not_found' | 'write_failed' | 'builtin' } }

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 服务回的一份：形状对不上（服务不是这一版）就当读不到，不猜。 */
export function parseView(value: unknown): CnWatchView | null {
  if (!isRecord(value) || !Array.isArray(value.rules) || !isRecord(value.status) || typeof value.at !== 'number')
    return null
  return {
    at: value.at,
    rules: value.rules as CnWatchRule[],
    status: value.status as Record<string, CnRuleStatus>,
    channels: Array.isArray(value.channels) ? (value.channels as PushChannel[]) : null,
    problem: isRecord(value.problem) ? (value.problem as CnWatchView['problem']) : null,
    gap: isRecord(value.gap) ? (value.gap as CnWatchView['gap']) : null,
  }
}

export function createCnWatchClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Response | null> => {
    const at = await endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch {
      return null
    }
  }
  const save = async (path: string, method: 'POST' | 'PUT', draft: CnWatchRuleDraft): Promise<CnSaveResult> => {
    const res = await call(path, { method, body: JSON.stringify(draft) })
    if (!res) return { ok: false, problem: { reason: 'offline' } }
    const body: unknown = await res.json().catch(() => null)
    if (res.ok && isRecord(body) && isRecord(body.rule)) return { ok: true, rule: body.rule as CnWatchRule }
    if (isRecord(body) && body.error === 'invalid' && typeof body.field === 'string')
      return { ok: false, problem: { field: body.field, reason: body.reason as CnRuleProblem['reason'] } }
    return { ok: false, problem: { reason: res.status === 404 ? 'not_found' : 'write_failed' } }
  }
  return {
    /** 读不到（没连服务、服务不是这一版）是 null。 */
    async view(): Promise<CnWatchView | null> {
      const res = await call('/watch/cn/rules')
      return res?.ok ? parseView(await res.json().catch(() => null)) : null
    },
    add: (draft: CnWatchRuleDraft) => save('/watch/cn/rules', 'POST', draft),
    update: (id: string, draft: CnWatchRuleDraft) => save(`/watch/cn/rules/${encodeURIComponent(id)}`, 'PUT', draft),
    async remove(id: string): Promise<CnSaveResult | { ok: true }> {
      const res = await call(`/watch/cn/rules/${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (!res) return { ok: false, problem: { reason: 'offline' } }
      if (res.ok) return { ok: true }
      return {
        ok: false,
        problem: { reason: res.status === 409 ? 'builtin' : res.status === 404 ? 'not_found' : 'write_failed' },
      }
    },
  }
}

export const cnWatchClient = createCnWatchClient()

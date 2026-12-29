// SPDX-License-Identifier: AGPL-3.0-only
import { now } from '../clock'

// 数据源上真实请求的结果（#1457）：服务报「能力可用」不等于请求能成，比如币安在被限制的地区每个请求都回 451，能力声明却是好的。
// 请求成功清掉该源的失败；实时行情恢复只说明网络已通，不能证明权限、限频等问题已解决。
// 之前的做法：品种目录取失败只记进品种搜索窗自己的 failures，连接卡片仍写「已连接」。
// 不碰 React 与 DOM，每个线程一份（只有主线程报）。

export const FAILURE_CATEGORIES = ['region', 'auth', 'rate_limit', 'network', 'other'] as const
/** region 地区限制 / 防火墙（HTTP 451，或带 WAF / CloudFront 字样的 403）；auth 密钥或权限不对（其余的 403 也归这里）；rate_limit 限频或被封；network 连不上；other 其他。 */
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number]

export type SourceFailure = {
  category: FailureCategory
  /** 服务或交易所给的原因，原样给人看。 */
  text: string
}

// 403 不都是地区限制：OKX 权限不够、本机服务拒绝 agent 角色也回 403。只有 451、写了防火墙 / WAF / CloudFront 的 403 才算地区，其余 403 归认证。
const REGION = /\b451\b|地区|防火墙/
const WAF_403 = (text: string) => /\b403\b/.test(text) && /\b(waf|cloudfront)\b/i.test(text)
const RATE = /\b(429|418)\b|限频|封了/
const AUTH = /\b(401|403)\b|密钥|签名|权限|api.?key|unauthori[sz]ed/i
const NETWORK = /连不上|超时|断开|timeout|disconnected|network|ECONN\w*|ENOTFOUND|ETIMEDOUT|fetch failed/i

/** 地区、限频和权限错误优先；网络错误还要看链路的 code 和服务的 reason.code。 */
export function classifyFailure(error: unknown): SourceFailure {
  const text = error instanceof Error ? error.message : String(error)
  const wire = error as { code?: string; reason?: { code?: string } } | null
  const reason = wire?.reason?.code
  const category: FailureCategory =
    REGION.test(text) || WAF_403(text)
      ? 'region'
      : RATE.test(text)
        ? 'rate_limit'
        : AUTH.test(text)
          ? 'auth'
          : wire?.code === 'disconnected' || reason === 'disconnected' || reason === 'timeout' || NETWORK.test(text)
            ? 'network'
            : 'other'
  return { category, text }
}

export type SourceHealth = {
  get(sourceId: string): SourceFailure | undefined
  fail(sourceId: string, error: unknown): void
  ok(sourceId: string, frameAt?: number): void
  subscribe(listener: () => void): () => void
}

export function createSourceHealth(clock: () => number = now): SourceHealth {
  const failures = new Map<string, { failure: SourceFailure; at: number }>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    get: (sourceId) => failures.get(sourceId)?.failure,
    fail(sourceId, error) {
      const next = classifyFailure(error)
      const before = failures.get(sourceId)?.failure
      failures.set(sourceId, { failure: next, at: clock() })
      if (before?.category !== next.category || before.text !== next.text) notify()
    },
    ok(sourceId, frameAt) {
      // Worker 的报告可能带着断网前的最后一帧（#2338）。
      if (frameAt !== undefined) {
        const record = failures.get(sourceId)
        if (record?.failure.category !== 'network' || frameAt < record.at) return
      }
      if (failures.delete(sourceId)) notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const sourceHealth = createSourceHealth()

/** 「测试」：对这个数据源发一次真实的目录请求，结果记进 health。返回是不是成功。 */
export async function testSource(
  sourceId: string,
  request: () => Promise<unknown>,
  health = sourceHealth,
): Promise<boolean> {
  try {
    await request()
    health.ok(sourceId)
    return true
  } catch (error) {
    health.fail(sourceId, error)
    return false
  }
}

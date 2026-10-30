// SPDX-License-Identifier: AGPL-3.0-only

// 数据源上真实请求的结果（#1457）：服务报「能力可用」不等于请求能成，比如币安在被限制的地区每个请求都回 451，能力声明却是好的。
// 请求失败时在这里记下原因，连接的行情灯据此变成「出错」；同一个源下一次请求成功就清掉。
// 之前的做法：品种目录取失败只记进品种搜索窗自己的 failures，连接卡片仍写「已连接」。
// 不碰 React 与 DOM，每个线程一份（只有主线程报）。

export const FAILURE_CATEGORIES = ['region', 'auth', 'rate_limit', 'network', 'other'] as const
/** region 地区限制 / 防火墙（HTTP 451、403）；auth 密钥或权限不对；rate_limit 限频或被封；network 连不上；other 其他。 */
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number]

export type SourceFailure = {
  category: FailureCategory
  /** 服务或交易所给的原因，原样给人看。 */
  text: string
}

const REGION = /\b(451|403)\b|地区|防火墙/
const RATE = /\b(429|418)\b|限频|封了/
const AUTH = /\b401\b|密钥|签名|权限|api.?key|unauthori[sz]ed/i
const NETWORK = /连不上|超时|断开|timeout|disconnected|network/i

/** 把一个请求错误归类。WireError 带 reason.code 时先看它；其余看文字（服务把交易所的 HTTP 状态写在文字里）。 */
export function classifyFailure(error: unknown): SourceFailure {
  const text = error instanceof Error ? error.message : String(error)
  const reason = (error as { reason?: { code?: string } } | null)?.reason
  const category: FailureCategory = REGION.test(text)
    ? 'region'
    : RATE.test(text)
      ? 'rate_limit'
      : AUTH.test(text)
        ? 'auth'
        : reason?.code === 'disconnected' || reason?.code === 'timeout' || NETWORK.test(text)
          ? 'network'
          : 'other'
  return { category, text }
}

export type SourceHealth = {
  get(sourceId: string): SourceFailure | undefined
  fail(sourceId: string, error: unknown): void
  ok(sourceId: string): void
  subscribe(listener: () => void): () => void
}

export function createSourceHealth(): SourceHealth {
  const failures = new Map<string, SourceFailure>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    get: (sourceId) => failures.get(sourceId),
    fail(sourceId, error) {
      const next = classifyFailure(error)
      const before = failures.get(sourceId)
      failures.set(sourceId, next)
      if (before?.category !== next.category || before.text !== next.text) notify()
    },
    ok(sourceId) {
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

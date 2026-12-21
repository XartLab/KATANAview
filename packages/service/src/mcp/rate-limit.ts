// SPDX-License-Identifier: AGPL-3.0-only
// MCP 令牌的限流（#2778，TSP 对齐表 O03）：每个令牌一只令牌桶，纯函数，时钟由调用方给（测试固定时钟）。
// 口径照 TSP（tick-stock-panel，MIT，提交 ef7a9c9，2026-12-07 读）backend/app/services/api_gateway.py：每 Token 每分钟默认 120 次
// （rate_limit_per_min，环境变量可配、范围 1～10000），超限回 429 加 Retry-After（秒）。只照口径重写，没有拷代码。
// 跟它不一样的：它是 60 秒滑动窗口（每个令牌一个时间戳队列，Retry-After 取整后再加 1）；这里是令牌桶，突发 20 个之后按每分钟 120 次匀速补，
// 一个 Agent 一口气发满一分钟的量不会把后面整分钟都锁死；Retry-After 是补够下一个所需的时间向上取整到秒（RFC 9110 第 10.2.3 节：delay-seconds 是非负整数）。
// 另外记近一分钟每秒放行与被拒的次数，给「连接 › MCP 令牌」每行的用量条（TSP 的界面上看不到用量）。
// 起步值 120 / 20 都是照 TSP 默认，待实测（#2779）。

export type RateConfig = {
  /** 每分钟补多少次（匀速）。 */
  perMinute: number
  /** 桶的容量：攒满时能一口气发多少次。 */
  burst: number
}

/** 照 TSP 默认的每分钟 120 次；突发 20 是起步值（TSP 是滑动窗口没有突发一说，取 10 秒的量），都待实测（#2779）。 */
export const DEFAULT_RATE: RateConfig = { perMinute: 120, burst: 20 }
/** 配置的范围照 TSP rate_limit_per_min 的 1～10000。 */
export const MAX_PER_MINUTE = 10_000

/** 用量窗口：近一分钟（同限流的口径「每分钟」）。 */
export const USAGE_WINDOW_SECONDS = 60

/** 一个令牌的桶。额度用整数记：每毫秒补 perMinute 份，一次调用花 60000 份（= 一分钟的毫秒数），全程没有小数，补的时间算得准。 */
export type Bucket = {
  credit: number
  /** 上一次补到的时刻（毫秒）。 */
  at: number
  /** 近一分钟每秒的放行与被拒次数，旧的在前；只留窗口内的。 */
  seconds: readonly { second: number; allowed: number; denied: number }[]
}

export type Take = { bucket: Bucket; allowed: true } | { bucket: Bucket; allowed: false; retryAfterSec: number }

export type Usage = {
  /** 近一分钟放行的次数。 */
  used: number
  /** 近一分钟被拒（429）的次数。 */
  denied: number
  perMinute: number
  burst: number
}

const COST = 60_000

const capacity = (config: RateConfig) => config.burst * COST

/** 读环境变量里的配置；不合规矩的一项回默认（同 TSP：不合法就用默认值，不让服务起不来）。 */
export function parseRate(env: { perMinute?: string; burst?: string }): RateConfig {
  const int = (value: string | undefined, max: number, fallback: number) => {
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed >= 1 && parsed <= max ? parsed : fallback
  }
  const perMinute = int(env.perMinute, MAX_PER_MINUTE, DEFAULT_RATE.perMinute)
  return { perMinute, burst: int(env.burst, perMinute, Math.min(DEFAULT_RATE.burst, perMinute)) }
}

function refill(bucket: Bucket | null, now: number, config: RateConfig): Bucket {
  if (!bucket) return { credit: capacity(config), at: now, seconds: [] }
  // 时钟往回走（测试拨表、系统改时间）：不补也不扣，从这一刻重新算。
  const elapsed = Math.max(0, now - bucket.at)
  return { ...bucket, credit: Math.min(capacity(config), bucket.credit + elapsed * config.perMinute), at: now }
}

function count(seconds: Bucket['seconds'], now: number, allowed: boolean): Bucket['seconds'] {
  const second = Math.floor(now / 1000)
  const kept = seconds.filter((item) => item.second > second - USAGE_WINDOW_SECONDS)
  const last = kept.at(-1)
  const bump = (item: { second: number; allowed: number; denied: number }) =>
    allowed ? { ...item, allowed: item.allowed + 1 } : { ...item, denied: item.denied + 1 }
  if (last?.second === second) return [...kept.slice(0, -1), bump(last)]
  return [...kept, bump({ second, allowed: 0, denied: 0 })]
}

/** 来了一次调用：桶里够一次就放行并扣掉；不够就拒，回补够一次要等几秒（向上取整，至少 1）。 */
export function take(bucket: Bucket | null, now: number, config: RateConfig): Take {
  const filled = refill(bucket, now, config)
  if (filled.credit >= COST)
    return {
      bucket: { ...filled, credit: filled.credit - COST, seconds: count(filled.seconds, now, true) },
      allowed: true,
    }
  const waitMs = Math.ceil((COST - filled.credit) / config.perMinute)
  return {
    bucket: { ...filled, seconds: count(filled.seconds, now, false) },
    allowed: false,
    retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)),
  }
}

/** 近一分钟的用量（界面的用量条）；没有桶（还没调用过）是零。 */
export function usage(bucket: Bucket | null, now: number, config: RateConfig): Usage {
  const second = Math.floor(now / 1000)
  let used = 0
  let denied = 0
  for (const item of bucket?.seconds ?? [])
    if (item.second > second - USAGE_WINDOW_SECONDS) {
      used += item.allowed
      denied += item.denied
    }
  return { used, denied, perMinute: config.perMinute, burst: config.burst }
}

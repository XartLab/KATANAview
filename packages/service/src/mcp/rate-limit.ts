// SPDX-License-Identifier: AGPL-3.0-only
// MCP 按令牌限流的令牌桶（#3049，对齐 TSP O03）。纯函数：不引 Node、不碰 DOM、不读时钟，时刻由调用方传进来，单测与性质测试直接喂数。
//
// 口径参考 tick-stock-panel（MIT）e86be45 的 backend/app/services/api_gateway.py（2026-12-24 读）：每 Token 每分钟 120 次、
// 超限 429 加 Retry-After，范围 1~10000。只取口径，按我们的架构重写，没有搬代码。TSP 用的是进程内 60 秒滑动窗口、全局一个上限；
// 我们换成令牌桶、每个令牌一个上限：
//   - 桶的容量 = 每分钟上限（允许把一分钟的额度一次用完，即突发上限 = 每分钟上限），每毫秒回 perMinute / 60000 个；
//   - 内部按「单位」记整数：1 次 = 60000 单位，每过 1 毫秒回 perMinute 单位，全程整数运算，不会因浮点漂移多放或少放一次。
// 上限 0 表示「不限」（UNLIMITED）：本机的批量脚本可能真需要不限；同时等着的调用另有 MAX_WAITING_CALLS 兜底（route.ts），
// 禁用一个 Agent 用「作废」或 0018 的权限，不靠把上限设成 0。

/** 默认每分钟上限：取 TSP 的默认值 120 次 / 分钟（api_gateway.py 的 rate_limit_per_min，e86be45）。 */
export const DEFAULT_PER_MINUTE = 120
/** 可设的最大值：取 TSP 的合法范围上界 10000（同上）；再大等于不限，用 0。 */
export const MAX_PER_MINUTE = 10_000
/** 上限 0 = 不限。 */
export const UNLIMITED = 0

const WINDOW_MS = 60_000
/** 一次调用花掉的单位数：一分钟的毫秒数（见文件头）。 */
const COST = WINDOW_MS

/** 桶的状态。units：桶里还有多少单位；at：上次结算的时刻（毫秒）；perMinute：结算时用的上限（用来察觉改了上限）。 */
export type BucketState = { readonly units: number; readonly at: number; readonly perMinute: number }

export type Verdict = {
  readonly allowed: boolean
  /** 放行后（或拒绝时）还剩几次，向下取整。不限时是 Infinity。 */
  readonly remaining: number
  /** 拒绝时要等几秒才有下一次（向上取整，至少 1）；放行时是 0。 */
  readonly retryAfterSec: number
  /** 桶回满的时刻（毫秒）；已经满的就是现在。不限时是现在。 */
  readonly fullAt: number
  readonly state: BucketState
}

/** 上限合不合法：0（不限）或 1 到 MAX_PER_MINUTE 的整数。 */
export const isPerMinute = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_PER_MINUTE

/** 新令牌的桶：满的。 */
export const fullBucket = (now: number, perMinute: number): BucketState => ({
  units: perMinute * COST,
  at: now,
  perMinute,
})

/**
 * 结算到 now：先按结算时用的旧上限把经过的时间回填（时间倒退不回填、也不把 at 往回挪），再换到新上限：保留「已用掉的」，余量跟着平移。
 * 改上限时要在改的那一刻调一次（retune），否则改之前那段时间会按新上限回填（#3050 审查）。
 */
function settle(state: BucketState, now: number, perMinute: number): BucketState {
  const elapsed = Math.max(0, now - state.at)
  const at = Math.max(state.at, now)
  if (state.perMinute === UNLIMITED) return fullBucket(at, perMinute)
  const oldCapacity = state.perMinute * COST
  const refilled = Math.min(oldCapacity, state.units + elapsed * state.perMinute)
  // 改上限立即生效：已用掉的（旧容量 - 旧余量）照旧，新余量 = 新容量 - 已用掉的，夹在 [0, 新容量]。
  // 所以调高马上多出额度（被限的 Agent 不用等满一分钟），调低马上收紧。
  const capacity = perMinute * COST
  return { units: Math.min(capacity, Math.max(0, capacity - (oldCapacity - refilled))), at, perMinute }
}

/** 改上限的那一刻结算桶：之前的时间按旧上限回填，之后按新上限。state 为 null（还没被计过数）原样回 null。 */
export const retune = (state: BucketState | null, now: number, perMinute: number): BucketState | null =>
  state === null ? null : settle(state, now, perMinute)

/**
 * 来了一次调用：放不放行。state 为 null 是这个令牌头一回被计数（桶是满的）。
 * now 应是整数毫秒（Date.now()）；非整数照样能算，只是失去「全程整数」的保证。
 */
export function take(state: BucketState | null, now: number, perMinute: number): Verdict {
  if (perMinute === UNLIMITED) {
    return { allowed: true, remaining: Infinity, retryAfterSec: 0, fullAt: now, state: fullBucket(now, UNLIMITED) }
  }
  const settled = settle(state ?? fullBucket(now, perMinute), now, perMinute)
  const capacity = perMinute * COST
  const allowed = settled.units >= COST
  const next: BucketState = allowed ? { ...settled, units: settled.units - COST } : settled
  // 还差多少单位才够下一次 / 才回满；每毫秒回 perMinute 单位，向上取整到毫秒。
  const msUntil = (target: number) => Math.ceil(Math.max(0, target - next.units) / perMinute)
  return {
    allowed,
    remaining: Math.floor(next.units / COST),
    retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil(msUntil(COST) / 1000)),
    fullAt: next.at + msUntil(capacity),
    state: next,
  }
}

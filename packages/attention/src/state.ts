// SPDX-License-Identifier: AGPL-3.0-only
// 路由的状态与更新：打断的观察、预算的对偶更新、处理概率的计数与一键反馈。状态是普通对象，更新都返回新的一份。
import { DEFAULT_PARAMS, NUDGE_PSEUDO_COUNT } from './params.ts'
import {
  ACTIVITIES,
  SESSIONS,
  type AttentionContext,
  type AttentionParams,
  type AttentionState,
  type Beta,
  type Bucket,
  type Tier,
} from './types.ts'

export const bucketOf = (ctx: Pick<AttentionContext, 'session' | 'activity'>): Bucket =>
  `${ctx.session}:${ctx.activity}`

const BUCKETS = SESSIONS.flatMap((session) =>
  ACTIVITIES.map((activity) => ({ bucket: bucketOf({ session, activity }), session })),
)

export function createState(params: AttentionParams): AttentionState {
  return {
    lambda: Object.fromEntries(BUCKETS.map(({ bucket }) => [bucket, params.initialLambda])),
    interrupts: [],
    stepAt: null,
    nudges: {},
    outcomes: {},
  }
}

/** 窗口内的打断数（含窗口的起点）；不给 bucket 就是全部桶，疲劳项用它。 */
export function countInterrupts(state: AttentionState, now: number, windowMs: number, bucket?: Bucket): number {
  return state.interrupts.filter((i) => i.at >= now - windowMs && i.at <= now && (!bucket || i.bucket === bucket))
    .length
}

/**
 * 记一次实际发出的打断。安全类的打断调用方不要记：它不受预算管（0057 第 2 节第 1 条），也不该把普通事件的门槛抬高。
 * 超出窗口（windowMs，跟 params.windowMs 一致）的旧记录同时丢掉，状态不会越长越大。
 */
export function observeInterrupt(
  state: AttentionState,
  ctx: AttentionContext,
  now: number,
  windowMs = DEFAULT_PARAMS.windowMs,
): AttentionState {
  const kept = state.interrupts.filter((i) => i.at >= now - windowMs)
  return { ...state, interrupts: [...kept, { at: now, bucket: bucketOf(ctx) }], stepAt: state.stepAt ?? now }
}

/**
 * 预算的对偶更新：λ ← max(0, λ + η(n − B))，n 是该桶过去一个窗口的实际打断数（拉格朗日对偶 / 在线预算分配）。
 * 按距上次更新过去的时间折算（最多一个窗口），所以什么时候、隔多久调一次都一致：打断多了门槛升高，安静下来门槛落回去。
 * 第一次调用只记下起点。
 */
export function stepBudget(state: AttentionState, params: AttentionParams, now: number): AttentionState {
  if (state.stepAt === null) return { ...state, stepAt: now }
  const elapsed = Math.min(Math.max(now - state.stepAt, 0), params.windowMs) / params.windowMs
  const lambda: Record<string, number> = { ...state.lambda }
  for (const { bucket, session } of BUCKETS) {
    const n = countInterrupts(state, now, params.windowMs, bucket)
    lambda[bucket] = Math.max(0, (lambda[bucket] ?? 0) + params.eta * (n - params.budgetPerHour[session]) * elapsed)
  }
  return { ...state, lambda, stepAt: now }
}

const sum = (x: Beta | undefined, y: Beta | undefined): Beta => ({
  a: (x?.a ?? 0) + (y?.a ?? 0),
  b: (x?.b ?? 0) + (y?.b ?? 0),
})

/** 处理概率的后验均值：事件三级的先验 + 一键反馈的伪计数 + 这个桶里记下的处理 / 没处理（Beta-Bernoulli）。 */
export function processProbability(
  state: AttentionState,
  code: string,
  bucket: Bucket,
  tier: Tier,
  params: AttentionParams,
): number {
  const { mean, strength } = params.prior[tier]
  const seen = sum(state.nudges[code], state.outcomes[code]?.[bucket])
  const a = mean * strength + seen.a
  const b = (1 - mean) * strength + seen.b
  return a / (a + b)
}

/** 隐式反馈：推出后他处理了（1）或没处理（0）。漏报（被压下又被他自己找去）记 1。 */
export function observeOutcome(state: AttentionState, code: string, bucket: Bucket, reward: 0 | 1): AttentionState {
  const byBucket = state.outcomes[code] ?? {}
  const next = sum(byBucket[bucket], reward === 1 ? { a: 1, b: 0 } : { a: 0, b: 1 })
  return { ...state, outcomes: { ...state.outcomes, [code]: { ...byBucket, [bucket]: next } } }
}

/** 一键「这类少推点 / 多推点」：直接改该事件码先验的伪计数，立刻生效。 */
export function nudge(
  state: AttentionState,
  code: string,
  direction: 'less' | 'more',
  pseudo = NUDGE_PSEUDO_COUNT,
): AttentionState {
  const next = sum(state.nudges[code], direction === 'more' ? { a: pseudo, b: 0 } : { a: 0, b: pseudo })
  return { ...state, nudges: { ...state.nudges, [code]: next } }
}

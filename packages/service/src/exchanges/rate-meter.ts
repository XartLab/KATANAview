// SPDX-License-Identifier: AGPL-3.0-only
// 限频器的纯计算（#3002，TSP X06）：令牌桶（补令牌、算要等多久）、最近一分钟的滑动计数、对外的只读快照。
// 不带 IO、不引 Node，时刻都由调用方给（毫秒），以后好整块搬去 Rust。请求口（http.ts）用它排队，也用它出快照，两边是同一份算术。
//
// 口径出处：
// - 令牌桶照 TSP 的 _Bucket.consume 与 Scheduler.acquire（shy3130/tick-stock-panel@2fcd397，MIT，backend/app/tickflow/scheduler.py，2026-12-23 读）：
//   按经过的时间匀速补（每分钟 perMinute 个），不超过容量；够就扣掉、回 0；不够回「还要等多久」，不预扣（等完了再来抢一次）。
//   TSP 的容量等于 rpm（一分钟的量可以一下子用完）。我们的请求口一直是「两次之间至少隔 gapMs」（腾讯 150 毫秒、东方财富 1.2 秒……），
//   等于容量 1、每分钟补 60000 / gapMs 个的桶；这一版不改它的放行行为（默认 rpm 与放行方式不在 #3002 的范围），只把它的算术落在这个桶上。
//   QuantDinger 的 RateLimiter（backend_api_python/app/data_sources/rate_limiter.py@3a8289f，Apache-2.0，同日读）对公开行情接口也是最小间隔加抖动，同我们。
// - 最近一分钟的计数照 TSP 的 api_gateway._allow（同一提交，backend/app/services/api_gateway.py）：60 秒滑动窗口，now - t >= 60 秒的出窗；
//   「额度还剩」= rpm - 窗口里发出的次数，同它回的 X-RateLimit-Remaining。
// 金样例：packages/service/scripts/rate_bucket_reference.py 照 _Bucket 的算术跑出 rate-bucket.vectors.json，rate-meter.test.ts 逐条对上。

/** 令牌桶。时刻是毫秒；tokens 是 at 那一刻桶里有几个（之后补的要 refill 才算进来）。 */
export type Bucket = { capacity: number; perMinute: number; tokens: number; at: number }

/** 满的桶（TSP 建桶时就是满的）。perMinute 是 Infinity 时不限。 */
export const fullBucket = (capacity: number, perMinute: number, at: number): Bucket => ({
  capacity,
  perMinute,
  tokens: capacity,
  at,
})

const perMs = (bucket: Bucket) => bucket.perMinute / 60_000

/** 补到 at：经过的时间 × 每毫秒补几个，不超过容量。时钟往回走（at 比上次早）不补也不扣。 */
export function refill(bucket: Bucket, at: number): Bucket {
  const elapsed = at - bucket.at
  // 不限的桶（perMinute 是 Infinity）经过 0 毫秒时 0 × Infinity 是 NaN：没经过就不补。
  const gained = elapsed > 0 ? elapsed * perMs(bucket) : 0
  return { ...bucket, tokens: Math.min(bucket.capacity, bucket.tokens + gained), at: Math.max(at, bucket.at) }
}

/** 拿 n 个：够就扣掉、回 0；不够回还要等几毫秒，桶里不扣（TSP 的不预扣）。 */
export function consume(bucket: Bucket, at: number, n = 1): { bucket: Bucket; waitMs: number } {
  const filled = refill(bucket, at)
  if (filled.tokens >= n) return { bucket: { ...filled, tokens: filled.tokens - n }, waitMs: 0 }
  return { bucket: filled, waitMs: (n - filled.tokens) / perMs(filled) }
}

/** 只看不拿：at 这一刻要 n 个还得等几毫秒（0 是不用等）。 */
export const waitFor = (bucket: Bucket, at: number, n = 1): number => consume(bucket, at, n).waitMs

/** 桶里够 n 个的时刻；现在就够是 -Infinity（够了多久说不上来：容量封顶，多补的丢了）。请求口按它加抖动排队。 */
export function readyAt(bucket: Bucket, n = 1): number {
  if (bucket.tokens >= n) return -Infinity
  return bucket.at + (n - bucket.tokens) / perMs(bucket)
}

/** 清空到 at：请求口的间隔从上一个请求回来那一刻算（http.ts 一直这样），回来时把桶清空、从那一刻重新补。 */
export const drain = (bucket: Bucket, at: number): Bucket => ({ ...bucket, tokens: 0, at })

/**
 * 照 TSP 的 acquire 一个接一个排：每个请求拿不到就等回的时间再拿一次。回最后一个拿到的时刻。
 * 浮点下补出来的可能差一丁点（0.9999999999999998 个），回的等待比时钟的精度还小，at + wait == at 会原地打转：
 * 真的时钟睡过以后总会往前走，这里也往前走一个最小的量（金样例的脚本同样处理）。
 */
export function acquireAll(bucket: Bucket, arrivals: readonly number[], options: { drainAfter?: boolean } = {}) {
  let current = bucket
  let clock = -Infinity
  const granted: { at: number; tries: number; tokens: number }[] = []
  for (const arrival of arrivals) {
    clock = Math.max(clock, arrival)
    let tries = 0
    for (;;) {
      tries += 1
      const step = consume(current, clock)
      current = step.bucket
      if (step.waitMs === 0) break
      const later = clock + step.waitMs
      clock = later > clock ? later : nextUp(clock)
    }
    granted.push({ at: clock, tries, tokens: current.tokens })
    if (options.drainAfter) current = drain(current, clock)
  }
  return { bucket: current, granted }
}

/** 比 x 大的下一个双精度数（x 是有限数）。 */
function nextUp(x: number): number {
  if (x === 0) return Number.MIN_VALUE
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, x)
  const bits = view.getBigInt64(0)
  view.setBigInt64(0, x > 0 ? bits + 1n : bits - 1n)
  return view.getFloat64(0)
}

/** 最近一分钟：照 TSP 的 _allow，60 秒滑动窗口。 */
export const WINDOW_MS = 60_000

/** 窗口里还在的时刻（at - t < 窗口长度），顺序不变。 */
export const inWindow = (times: readonly number[], at: number, windowMs = WINDOW_MS): number[] =>
  times.filter((time) => at - time < windowMs)

/** 冷却（连续出错停一会儿）的原因：上游回 429、上游拒绝（403，可能被风控）、超时、连不上、别的上游错误（回了别的状态码、格式不认得）。 */
export type CoolCause = 'rate_limited' | 'refused' | 'timeout' | 'network' | 'upstream'

/** 一个请求口的计数（请求口自己改，快照只读它）。 */
export type MeterState = {
  bucket: Bucket
  /** 对外说的每分钟几次（配置的 rpm，或由最小间隔推出：rpmOfGap 同口径，向下取整）；不限是 null。 */
  rpm: number | null
  /** 每次排队另加的随机抖动的上限（毫秒）；预计等待按它的一半（均值）算。 */
  jitterMs: number
  /** 排队中每个请求进队的时刻，先进先出。 */
  waiting: readonly number[]
  /** 队首正在等的话，它抽好抖动之后的放行时刻；没在等是 null。 */
  releaseAt: number | null
  /** 已经发出去、还没回来的个数（请求口是串行的，0 或 1）。 */
  inflight: number
  /** 最近发出、因限频等过、冷却中被直接拒掉的时刻（请求口按窗口剪）。 */
  sent: readonly number[]
  limited: readonly number[]
  rejected: readonly number[]
  cooling: { until: number; cause: CoolCause; reason: string; failures: number } | null
}

/** 只读快照：时长都是相对 at 的毫秒，前端不用对钟。 */
export type RateSnapshot = {
  rpm: number | null
  /** 桶的容量（一下子能连着发几个）：我们的请求口都是 1。 */
  burst: number
  /** at 这一刻桶里有几个（0 到 burst），保留三位小数。 */
  tokens: number
  queued: number
  inflight: number
  /** 排在最前面的那个已经等了多久；没有排队是 null。 */
  oldestWaitMs: number | null
  /** 排在最后的那个预计还要等多久才发出去；没有排队是 0。只算限频与抖动的均值，不含上游回应的时间（所以是下限，界面写「约」）。 */
  etaMs: number
  cooling: { remainingMs: number; cause: CoolCause; reason: string; failures: number } | null
  minute: { sent: number; limited: number; rejected: number; remaining: number | null }
}

/**
 * 排着的 queued 个预计多久全发出去：照 acquireAll 一个接一个排，每个回来立刻算（drain，不知道上游要多久，按 0 算），
 * 队首按抽好的放行时刻算，后面每次真要等时加抖动的均值。正在发的那个（inflight）也按现在回来算。
 */
export function etaOf(
  state: Pick<MeterState, 'bucket' | 'jitterMs' | 'inflight' | 'releaseAt'>,
  at: number,
  queued: number,
): number {
  if (queued === 0) return 0
  let bucket = state.inflight > 0 ? drain(state.bucket, at) : state.bucket
  let clock = at
  for (let index = 0; index < queued; index += 1) {
    const wait = waitFor(bucket, clock)
    // 队首的抖动已经抽过了：按它的放行时刻算，不用均值。
    if (index === 0 && state.releaseAt !== null) clock = Math.max(clock, state.releaseAt)
    else if (wait > 0) clock += wait + state.jitterMs / 2
    bucket = drain(consume(bucket, clock).bucket, clock)
  }
  return clock - at
}

/** at 这一刻的快照。等待与剩余时长向上取整到毫秒（还没到就不写 0）。 */
export function snapshotOf(state: MeterState, at: number): RateSnapshot {
  const filled = refill(state.bucket, at)
  const sent = inWindow(state.sent, at).length
  const cooling = state.cooling && state.cooling.until > at ? state.cooling : null
  return {
    rpm: state.rpm,
    burst: state.bucket.capacity,
    tokens: Math.round(filled.tokens * 1000) / 1000,
    queued: state.waiting.length,
    inflight: state.inflight,
    oldestWaitMs: state.waiting.length > 0 ? Math.max(0, Math.ceil(at - state.waiting[0])) : null,
    etaMs: Math.ceil(etaOf(state, at, state.waiting.length)),
    cooling: cooling && {
      remainingMs: Math.ceil(cooling.until - at),
      cause: cooling.cause,
      reason: cooling.reason,
      failures: cooling.failures,
    },
    minute: {
      sent,
      limited: inWindow(state.limited, at).length,
      rejected: inWindow(state.rejected, at).length,
      remaining: state.rpm === null ? null : Math.max(0, state.rpm - sent),
    },
  }
}

/** 由最小间隔推出的每分钟几次：同「重新检测」的 rpmOfGap（ashare/routing.ts），向下取整；间隔是 0 不限。 */
export const rpmOfGapMs = (gapMs: number): number | null => (gapMs > 0 ? Math.floor(60_000 / gapMs) : null)

/** 一个限频器对外的身份：属于哪个数据源、给人看的上游名字、哪些数据集（schema 或数据集 id）经它取。 */
export type LimiterIdentity = { id: string; source: string; upstream: string; datasets: readonly string[] }

export type LimiterSnapshot = LimiterIdentity & RateSnapshot

/** 能出快照的（请求口）。 */
export type Metered = { rate(): RateSnapshot }

/** 一组限频器：数据源各自登记自己的请求口，数据状态的接口读快照。 */
export type RateBoard = { snapshots(): LimiterSnapshot[] }

export const rateBoard = (entries: () => readonly (LimiterIdentity & { meter: Metered })[]): RateBoard => ({
  snapshots: () =>
    entries().map(({ meter, ...identity }) => ({ ...identity, datasets: [...identity.datasets], ...meter.rate() })),
})

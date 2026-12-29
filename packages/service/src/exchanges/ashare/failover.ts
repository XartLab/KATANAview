// SPDX-License-Identifier: AGPL-3.0-only
// A 股数据自动换源的核心（用户 2026-12-30 定，见 docs/decisions.md「A 股数据全自动」）：输入各来源的健康，输出现在用谁、为什么。
// 只有纯函数，不取数、不计时；两处用它：内置公开数据里腾讯与新浪、东方财富之间（quote-sources.ts、bars.ts），能力路由里各数据源之间（router.ts）。
// - 一次没取到：这一次马上问下一家，不等。
// - 连着 FAIL_LIMIT 次没取到：这一家停用一段（冷却），期间不问它；到点再试，取到了就换回，又没取到就停得更久（翻倍，封顶 COOL_MAX_MS）。
//   停得越来越久就是防来回跳：一家时好时坏，换来换去的次数按对数涨。它连着好够上一次停用的时长，才忘掉以前的账。
// - 全都停用时仍按原顺序问：再往下由请求口自己的熔断（http.ts）挡，不会多打。

/** 连着几次没取到就停用、第一次停多久：同请求口熔断的 failLimit、coolMs（http.ts），两处同一个节奏。 */
export const FAIL_LIMIT = 3
export const COOL_MS = 60_000
/** 停用封顶：同非交易时段的轮询间隔（quotes.ts 的 idleMs），再久就比一轮收盘后的轮询还慢。 */
export const COOL_MAX_MS = 300_000
/** 有备用时，一家最多等多久：同实时行情盘中一轮的间隔（5 秒）。 */
export const PATIENCE_MS = 5_000

export type SourceHealth = {
  /** 连着没取到的次数。 */
  readonly fails: number
  /** 停用了几次（没忘掉之前）。 */
  readonly trips: number
  /** 停用到什么时候；0 是没停用过。 */
  readonly downUntil: number
  /** 这一段连着好是从什么时候起的；现在不好是 null。 */
  readonly goodSince: number | null
  readonly lastOkAt: number | null
}

export const FRESH: SourceHealth = { fails: 0, trips: 0, downUntil: 0, goodSince: null, lastOkAt: null }

const coolOf = (trips: number) => Math.min(COOL_MS * 2 ** (trips - 1), COOL_MAX_MS)

export function afterOk(health: SourceHealth, now: number): SourceHealth {
  const goodSince = health.goodSince ?? now
  const forgiven = health.trips > 0 && now - goodSince >= coolOf(health.trips)
  return { fails: 0, trips: forgiven ? 0 : health.trips, downUntil: 0, goodSince, lastOkAt: now }
}

export function afterFail(health: SourceHealth, now: number): SourceHealth {
  const fails = health.fails + 1
  // 停用过的到点再试还是没取到：一次就再停，不再等满 FAIL_LIMIT 次。
  if (fails < FAIL_LIMIT && health.trips === 0) return { ...health, fails, goodSince: null }
  return tripped({ ...health, fails }, now)
}

/** 直接停用：已经证实它不行（价格时刻停住、别家在走），不用再等几次。 */
export function tripped(health: SourceHealth, now: number): SourceHealth {
  // 全断时停用着的也会被问到：还没到点的失败不算新的一次，否则一次断线就把停用时长翻到顶，恢复了也要等五分钟才换回。
  if (health.downUntil > now) return { ...health, goodSince: null }
  const trips = health.trips + 1
  return { ...health, trips, downUntil: now + coolOf(trips), goodSince: null }
}

export type HealthOf = (source: string) => SourceHealth

/** 哪些来源是离线数据（本机的文件、存档）：它们只在联网的全没取到时才问，也不参与「现在用谁」。 */
export type IsOffline = (source: string) => boolean
const none: IsOffline = () => false

/** 这一次按什么顺序问：联网的里没停用的按固定顺序，全停用了就是原顺序；离线的永远排在最后。 */
export function planOf(order: readonly string[], healthOf: HealthOf, now: number, offline = none): string[] {
  const online = order.filter((source) => !offline(source))
  const up = online.filter((source) => healthOf(source).downUntil <= now)
  return [...(up.length > 0 ? up : online), ...order.filter(offline)]
}

export type Choice = {
  /** 现在用谁；一家都没有是 null。 */
  source: string | null
  /** preferred 排第一的在用；switched 前面的停用了，换到这一家；all_down 全停用了；none 没有能用的来源。 */
  why: 'preferred' | 'switched' | 'all_down' | 'none'
  /** 排在它前面、停用着的里最早什么时候再试；没有是 null。 */
  retryAt: number | null
}

export function choose(all: readonly string[], healthOf: HealthOf, now: number, offline = none): Choice {
  const order = all.filter((source) => !offline(source))
  if (order.length === 0) return { source: null, why: 'none', retryAt: null }
  const source = order.find((item) => healthOf(item).downUntil <= now)
  const waiting = (source === undefined ? order : order.slice(0, order.indexOf(source))).map(
    (item) => healthOf(item).downUntil,
  )
  const retryAt = waiting.length > 0 ? Math.min(...waiting) : null
  if (source === undefined) return { source: order[0]!, why: 'all_down', retryAt }
  return { source, why: source === order[0] ? 'preferred' : 'switched', retryAt }
}

/** 记账本：核心是上面的纯函数，这里只存每家的健康，换源时喊一声（记日志用）。 */
export type HealthBook = {
  of: HealthOf
  ok(source: string, now: number): void
  fail(source: string, now: number): void
  trip(source: string, now: number): void
  plan(order: readonly string[], now: number, offline?: IsOffline): string[]
  choose(order: readonly string[], now: number, offline?: IsOffline): Choice
}

export function createHealthBook(onTrip?: (source: string, until: number) => void): HealthBook {
  const book = new Map<string, SourceHealth>()
  const of: HealthOf = (source) => book.get(source) ?? FRESH
  const put = (source: string, next: SourceHealth) => {
    const stopped = next.trips > of(source).trips
    book.set(source, next)
    if (stopped) onTrip?.(source, next.downUntil)
  }
  return {
    of,
    ok: (source, now) => put(source, afterOk(of(source), now)),
    fail: (source, now) => put(source, afterFail(of(source), now)),
    trip: (source, now) => put(source, tripped(of(source), now)),
    plan: (order, now, offline) => planOf(order, of, now, offline),
    choose: (order, now, offline) => choose(order, of, now, offline),
  }
}

// ---- 换源前的口径核对 ----

type PricePoint = { time: number; close: number; volume: number }

/**
 * 两家的价算不算同一个数：A 股最小变动价位是 0.001（ETF），差不到半个就是；指数两家的小数位不同（2026-12-30 创业板指昨收
 * 腾讯 2194.4、新浪 2194.403），所以再放宽到十万分之一。
 */
export const samePrice = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.0005, Math.abs(a) * 1e-5)

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

/**
 * 换一家来接同一段 K 线之前核对口径：图上已有的与新来的重叠的那些根里，收盘过半相等、量的比例在一半到两倍之间才算对得上。
 * 复权口径不同时每一根都差、单位不同（手与股）差一百倍；两家对个别分钟柱的归属会有出入，所以不要求根根相等。
 * 最新一根可能还在走，不比。重叠不够是 null：说不清，由调用方再取一段重叠的来比。
 */
export function sameBasis(
  shown: readonly PricePoint[],
  next: readonly PricePoint[],
  /** 至少重叠几根才下结论。 */
  least = 1,
): boolean | null {
  const newest = Math.max(shown.at(-1)?.time ?? 0, next.at(-1)?.time ?? 0)
  const known = new Map(shown.map((bar) => [bar.time, bar]))
  const pairs = next.flatMap((bar) => {
    const before = known.get(bar.time)
    return before && bar.time !== newest ? [[before, bar] as const] : []
  })
  if (pairs.length < least) return null
  const equal = pairs.filter(([a, b]) => samePrice(a.close, b.close)).length
  if (equal * 2 <= pairs.length) return false
  const ratios = pairs.filter(([a, b]) => a.volume > 0 && b.volume > 0).map(([a, b]) => b.volume / a.volume)
  if (ratios.length === 0) return true
  const ratio = median(ratios)
  return ratio > 0.5 && ratio < 2
}

/** 核对时每张图记最近给出去的这么多根、最多记这么多张图。 */
const SHOWN_BARS = 64
const SHOWN_CHARTS = 200
/** 重叠少于这么多根就再取一段来比：分钟柱的归属两家会有出入，一两根说明不了口径。 */
const ENOUGH = 3

/** same 对得上；different 对不上；unknown 没有重叠的可比。只有 same 才换。 */
export type Basis = 'same' | 'different' | 'unknown'

/** 一张图（品种 × 周期）最近给出去的柱、哪家给的；换一家来接之前拿它核对。 */
export type BasisLedger<B extends PricePoint> = {
  /** source 给的 bars 能不能接着用。overlap 按给的区间向同一家再取一段。图上至多一根（刚上市）时没有走完的柱可比，也就没有口径可错，算对得上。 */
  admits(
    chart: string,
    source: string,
    bars: readonly B[],
    overlap: (range: { start: number; end: number; limit: number }) => Promise<readonly B[]>,
  ): Promise<Basis>
  /** 图上最新一根是什么时候的；没给过是 null。 */
  latest(chart: string): number | null
  keep(chart: string, source: string, bars: readonly B[]): void
}

export function createBasisLedger<B extends PricePoint>(): BasisLedger<B> {
  const shown = new Map<string, { source: string; bars: readonly B[] }>()
  return {
    async admits(chart, source, bars, overlap) {
      const before = shown.get(chart)
      if (!before || before.source === source || bars.length === 0 || before.bars.length < 2) return 'same'
      const quick = sameBasis(before.bars, bars, ENOUGH)
      if (quick !== null) return quick ? 'same' : 'different'
      const range = { start: before.bars[0]!.time, end: before.bars.at(-1)!.time, limit: SHOWN_BARS }
      const slow = sameBasis(before.bars, await overlap(range))
      return slow === null ? 'unknown' : slow ? 'same' : 'different'
    },
    latest: (chart) => shown.get(chart)?.bars.at(-1)?.time ?? null,
    keep(chart, source, bars) {
      if (bars.length === 0) return
      const before = shown.get(chart)
      // 往回翻出来的旧柱不顶掉最近的：同一家的合起来，留最近的一段。
      const merged = new Map((before?.source === source ? before.bars : []).map((bar) => [bar.time, bar]))
      for (const bar of bars) merged.set(bar.time, bar)
      const kept = [...merged.values()].sort((a, b) => a.time - b.time).slice(-SHOWN_BARS)
      shown.delete(chart)
      shown.set(chart, { source, bars: kept })
      if (shown.size > SHOWN_CHARTS) shown.delete(shown.keys().next().value!)
    },
  }
}

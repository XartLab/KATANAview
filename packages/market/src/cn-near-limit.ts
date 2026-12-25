// SPDX-License-Identifier: AGPL-3.0-only
// 快要封板的票（cn.nearLimit，#2453 第 2 块「冲板监控」）：一只票一天里每分钟离涨停价还差多少。服务端与模拟源共用。
// 分钟的数法跟看板的当天带子一样：09:30 是 0，午休不占，15:00 是 240；11:30 与 13:00 都是 120。

/** 当天最高价离涨停价到过这么近（%）的票才算。待定，没有测过（#2453）：2026-12-25 这一天有 103 只。 */
export const NEAR_WINDOW = 3
/** 离得比这还远（%）的分钟不记数，只记「远」；只为少存一点，跑道最远画到 NEAR_WINDOW，这个数待定。 */
export const NEAR_FAR = 10
/** 量能看最近几分钟；待定，没有测过（#2453）。 */
export const NEAR_BURST = 3

/** 第几分钟、离涨停价还差百分之几（0 是在涨停价上，null 是还远）、到这一分钟的累计成交额（元；上游不给的是 null）。 */
export type NearPoint = readonly [minute: number, gap: number | null, amount: number | null]
export type NearPrice = { minute: number; price: number; amount: number | null }

/** 「HH:MM」→ 第几分钟；不在 09:30–11:30、13:00–15:00 里的是 null。 */
export function nearMinute(clock: string): number | null {
  const wall = Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))
  if (wall >= 570 && wall <= 690) return wall - 570
  if (wall >= 780 && wall <= 900) return wall - 660
  return null
}

/** 离涨停价还差百分之几，两位小数；没到涨停价的至少是 0.01，不会被四舍五入成已经到了。 */
export function nearGap(price: number, limit: number): number {
  if (price >= limit - 0.0005) return 0
  return Math.max(0.01, Math.round((limit / price - 1) * 10_000) / 100)
}

/**
 * 一天的分钟价 → 存的那一串。没写的分钟离涨停多远跟前一个点一样，成交额不知道。只有两种会省：
 * 前一分钟就在涨停价上、这一分钟还在；前一分钟就远、这一分钟还远。
 * 离开那一段之前的 NEAR_BURST 分钟照写：不然刚打开的票，封着时的成交全算进「近 3 分钟」（2026-12-25 秦川机床 10:08 算成 89.8 倍）。
 */
export function nearTrail(prices: readonly NearPrice[], limit: number): NearPoint[] {
  const trail: NearPoint[] = []
  let skipped: NearPoint[] = []
  for (const { minute, price, amount } of prices) {
    const exact = nearGap(price, limit)
    const gap = exact > NEAR_FAR ? null : exact
    const last = trail.at(-1)
    const point: NearPoint = [minute, gap, amount === null ? null : Math.round(amount)]
    if (last && last[1] === gap && (gap === 0 || gap === null)) {
      skipped = [...skipped, point].slice(-NEAR_BURST)
      continue
    }
    trail.push(...skipped, point)
    skipped = []
  }
  return trail
}

/** 存的文字 → 点；格式不对的当没有。 */
export function readNearTrail(text: unknown): NearPoint[] {
  if (typeof text !== 'string') return []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
  return raw.flatMap((item: unknown): NearPoint[] => {
    if (!Array.isArray(item) || !number(item[0])) return []
    return [[item[0], number(item[1]) ? item[1] : null, number(item[2]) ? item[2] : null]]
  })
}

/** 梯队里那张分时小图（cn.ladder 的 spark）：把存的那一串换回涨跌幅，每 step 分钟取一个点。离得远的分钟只知道「远」，画在 NEAR_FAR 那一档上；最后一点之后没变过，一直画到 end。 */
export function nearSpark(trail: readonly NearPoint[], limitPercent: number, end: number, step = 5): number[] {
  const first = trail[0]
  if (!first) return []
  const spark: number[] = []
  let index = 0
  for (let minute = first[0]; ; minute = Math.min(minute + step, end)) {
    while (index + 1 < trail.length && trail[index + 1]![0] <= minute) index++
    const gap = trail[index]![1] ?? NEAR_FAR
    spark.push(Math.round(((1 + limitPercent / 100) / (1 + gap / 100) - 1) * 10_000) / 100)
    if (minute >= end) return spark
  }
}

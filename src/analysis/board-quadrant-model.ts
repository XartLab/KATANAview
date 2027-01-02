// SPDX-License-Identifier: AGPL-3.0-only
import type { TableRow } from './table-rows'

// 内置工具「板块强弱图」（#3124）的纯计算：每个板块每天一个点，横着是近 N 天比全部板块的平均多涨多少，竖着是这个数比 3 天前多了多少。
// 画法搬自 XartLab/design-pipeline 的样例 examples/a-share-board（盘后 · 板块轮动），数用 cn.boardRankRotation 的每日涨幅。
// 并进来的能力：TSP 的轮动信号（主线、新晋、退潮……，数据集里已经算好）；复盘吧 Z60 / Z100 按日期往回看、点板块看里面的票。
// 每个象限还写「第二天平均比大盘多涨多少」：2026-12-25 用腾讯 124 个行业、655 个概念各 630 天的日线算过，近 200 天四个象限第二天
// 开盘买收盘卖都分不出高低（|t| < 1.5），所以这张图说的是现在，不是明天，数照实写在旁边。

/** 看几天的累计。 */
export const LOOKS = [5, 10] as const
export type Look = (typeof LOOKS)[number]
/** 竖轴跟几天前比。 */
export const TURN_DAYS = 3

export type QuadBoard = {
  name: string
  signals: readonly string[]
  /** 每天的涨跌幅（小数），从早到晚；没有是 null。 */
  days: readonly (number | null)[]
  /** 每天的名次；没上榜是 null。 */
  ranks: readonly (number | null)[]
}
export type QuadSpot = { x: number; y: number }

const list = (value: unknown): (number | null)[] => {
  try {
    const parsed: unknown = JSON.parse(typeof value === 'string' ? value : '[]')
    return Array.isArray(parsed)
      ? parsed.map((item: unknown) => (typeof item === 'number' && Number.isFinite(item) ? item : null))
      : []
  } catch {
    return []
  }
}

export const quadBoards = (rows: readonly TableRow[]): QuadBoard[] =>
  rows.flatMap((row) => {
    const days = list(row.pcts)
    if (typeof row.member !== 'string' || days.every((day) => day === null)) return []
    return [
      {
        name: row.member,
        signals: typeof row.signals === 'string' ? row.signals.split(/[^a-z_]+/).filter(Boolean) : [],
        days,
        ranks: list(row.ranks).map((rank) => (rank === null || rank >= 999 ? null : rank)),
      },
    ]
  })

export const lookOf = (value: unknown): Look => LOOKS.find((look) => look === Number(value)) ?? 10
/** 第几天起画得出来：要够 N 天的累计，还要有 3 天前的。 */
export const firstDay = (look: Look): number => look - 1 + TURN_DAYS

/** 每个板块每天比全部板块的平均多涨多少；那天没数的当 0（跟平均一样）。 */
export function excessOf(boards: readonly QuadBoard[], count: number): number[][] {
  const mean = Array.from({ length: count }, (_, day) => {
    const known = boards.flatMap((board) => board.days[day] ?? [])
    return known.length === 0 ? 0 : known.reduce((sum, value) => sum + value, 0) / known.length
  })
  return boards.map((board) => mean.map((average, day) => (board.days[day] ?? average) - average))
}

/** 每个板块每天的位置；还不够天数的是 null。 */
export function spotsOf(excess: readonly number[][], look: Look): (QuadSpot | null)[][] {
  return excess.map((days) => {
    const total = days.map((_, day) =>
      day < look - 1 ? null : days.slice(day - look + 1, day + 1).reduce((sum, value) => sum + value, 0),
    )
    return total.map((x, day) => {
      const before = total[day - TURN_DAYS]
      return x === null || before === null || before === undefined ? null : { x, y: x - before }
    })
  })
}

/** 领涨：强、还在变强；走弱：强、但在变弱；落后：弱、还在变弱；转强：弱、但在变强。 */
export const QUADS = ['lead', 'fade', 'lag', 'turn'] as const
export type Quad = (typeof QUADS)[number]
export const quadOf = ({ x, y }: QuadSpot): Quad => (x >= 0 ? (y >= 0 ? 'lead' : 'fade') : y >= 0 ? 'turn' : 'lag')

export type QuadTally = {
  count: number
  /** 窗口里每一天落在这个象限的板块，第二天平均比大盘多涨多少；没有第二天的不算。 */
  next: number | null
}

/** 某一天各象限有几个，以及窗口里它们第二天的平均。 */
export function tallyOf(
  spots: readonly (QuadSpot | null)[][],
  excess: readonly number[][],
  day: number,
): Record<Quad, QuadTally> {
  const sums: Record<Quad, { count: number; total: number; days: number }> = {
    lead: { count: 0, total: 0, days: 0 },
    fade: { count: 0, total: 0, days: 0 },
    lag: { count: 0, total: 0, days: 0 },
    turn: { count: 0, total: 0, days: 0 },
  }
  spots.forEach((row, index) => {
    row.forEach((spot, at) => {
      if (!spot) return
      const sum = sums[quadOf(spot)]
      if (at === day) sum.count++
      const next = excess[index]![at + 1]
      if (next === undefined) return
      sum.total += next
      sum.days++
    })
  })
  const of = ({ count, total, days }: { count: number; total: number; days: number }): QuadTally => ({
    count,
    next: days === 0 ? null : total / days,
  })
  return { lead: of(sums.lead), fade: of(sums.fade), lag: of(sums.lag), turn: of(sums.turn) }
}

/** 两个轴各画到多大：窗口里全部位置的绝对值排好取到 98%，拖日期时刻度不变；更远的几个贴着边放，不把别的挤成一团。 */
export function reachOf(spots: readonly (QuadSpot | null)[][]): QuadSpot {
  const known = spots.flatMap((row) => row.flatMap((spot) => spot ?? []))
  const far = (values: number[]) => {
    const sorted = values.map(Math.abs).sort((a, b) => a - b)
    return sorted[Math.ceil(sorted.length * 0.98) - 1] || 1
  }
  return { x: far(known.map((spot) => spot.x)), y: far(known.map((spot) => spot.y)) }
}

/** 中间稍微拉开：多数板块挤在中心附近（样例的写法）。 */
export const spread = (value: number, reach: number): number =>
  Math.sign(value) * Math.min(1, Math.abs(value) / reach) ** 0.72

export type QuadLabel = { index: number; left: number; top: number; width: number }
export const LABEL_H = 16

/**
 * 给点挂名字：排在前面的先挂，右、左、上、下四个位置哪个不碰到已经挂上的名字和这批点就放哪个，都碰到就不挂
 * （点还在，指上去有名字）。这样名字不叠在一起、不压着点，也不伸出边。
 */
export function placeLabels(
  dots: readonly { index: number; x: number; y: number; width: number }[],
  size: { width: number; height: number },
  /** 图上还有一个要让开的方块（拖柄）：中心和半边长。 */
  grip?: { x: number; y: number; half: number },
  /** 图上已经写了的字（四角的只数），一行高。 */
  taken: readonly Pick<QuadLabel, 'left' | 'top' | 'width'>[] = [],
  /** 图上全部的点：几个位置都能放时，放盖住的点最少的那个。 */
  crowd: readonly { x: number; y: number }[] = [],
): QuadLabel[] {
  const placed: QuadLabel[] = []
  const marks = [...dots.map(({ x, y }) => ({ x, y, half: 4 })), ...(grip ? [grip] : [])]
  for (const dot of dots) {
    const spots = [
      { left: dot.x + 7, top: dot.y - LABEL_H / 2 },
      { left: dot.x - 7 - dot.width, top: dot.y - LABEL_H / 2 },
      { left: dot.x - dot.width / 2, top: dot.y - 8 - LABEL_H },
      { left: dot.x - dot.width / 2, top: dot.y + 8 },
    ]
    const free = spots.filter(
      ({ left, top }) =>
        left >= 2 &&
        top >= 2 &&
        left + dot.width <= size.width - 2 &&
        top + LABEL_H <= size.height - 2 &&
        [...taken, ...placed].every(
          (other) =>
            left >= other.left + other.width + 4 ||
            left + dot.width + 4 <= other.left ||
            top >= other.top + LABEL_H ||
            top + LABEL_H <= other.top,
        ) &&
        marks.every(
          ({ x, y, half }) =>
            x + half <= left || x - half >= left + dot.width || y + half <= top || y - half >= top + LABEL_H,
        ),
    )
    const hidden = ({ left, top }: { left: number; top: number }) =>
      crowd.filter(({ x, y }) => x + 4 > left && x - 4 < left + dot.width && y + 4 > top && y - 4 < top + LABEL_H)
        .length
    const best = free.map((spot) => ({ spot, cost: hidden(spot) })).sort((a, b) => a.cost - b.cost)[0]
    if (best) placed.push({ index: dot.index, ...best.spot, width: dot.width })
  }
  return placed
}

export type ReadingBox = { left: number; top: number }

/**
 * 按从上到下、同行从左到右排布绝对定位的覆盖层控件，保证键盘 Tab 焦点顺序与视觉阅读顺序一致：
 * 每步在剩余项中取最上方一条带（top <= minTop + band）内最靠左的一项，相邻两项不会出现逆跳；
 * 默认带高比半行高多 1px，留出浏览器亚像素取整余量（水平互不重叠时次列不判逆跳）。
 */
export function orderReadingOrder<T extends ReadingBox>(items: readonly T[], band = LABEL_H / 2 + 1): T[] {
  const remaining = [...items]
  const ordered: T[] = []
  while (remaining.length > 0) {
    let minTop = remaining[0]!.top
    for (let i = 1; i < remaining.length; i++) {
      if (remaining[i]!.top < minTop) minTop = remaining[i]!.top
    }
    let best = -1
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i]!
      if (item.top > minTop + band) continue
      if (
        best < 0 ||
        item.left < remaining[best]!.left ||
        (item.left === remaining[best]!.left && item.top < remaining[best]!.top)
      ) {
        best = i
      }
    }
    ordered.push(remaining.splice(best, 1)[0]!)
  }
  return ordered
}

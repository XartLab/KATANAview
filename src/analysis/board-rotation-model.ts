// SPDX-License-Identifier: AGPL-3.0-only
import { SNAPSHOT_SLACK_MIN, tradingMinute } from '@katanaview/market/cn-board-intraday'
import type { TableRow } from './table-rows'

// 板块盘中轮动件（BoardRotation）的纯计算：把取到的表拆成一条条线、断开缺的分钟、配色、右端标签防重叠、榜单排序。
// 画法在 adapters/BoardRotationView.tsx。参照：复盘吧 Z103「盘中资金动向」（流入前 10 与流出前 10 共 20 条叠一张图、右端排行、12 秒重放，
// 2026-08-21 记的首页模板说明）与 TSP 的 SectorRotationCard.tsx（全天铺刻度、盘中右侧留白、末端常显名称、榜单与图双向高亮；MIT，2026-12-05 读）。
// 比两者多做的：右端标签让位不重叠、挤不下的合成「+N」；组内按名次排明度，组间按涨跌色相分；缺的分钟照实断开；对照窗口不满 60 分钟照实标。

export type Metric = 'change' | 'flow'
export type Side = 'all' | 'top' | 'bottom'
export type Group = 'top' | 'bottom' | 'pinned'

export type LinePoint = {
  /** 交易分钟（0–240，午休不计）。 */
  m: number
  time: number
  clock: string
  /** 涨跌幅（小数：query 已把 % 换成小数）。 */
  change: number | null
  flow: number | null
  rank: number | null
}

export type Line = { code: string; name: string; group: Group; pinned: boolean; points: LinePoint[] }

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const str = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''

/** 长表（一个板块一分钟一行）→ 一条条线，次序照表（服务已按组与名次排好）。 */
export function linesOf(rows: readonly TableRow[]): Line[] {
  const byCode = new Map<string, Line>()
  for (const row of rows) {
    const code = str(row.code)
    const time = num(row.time)
    if (!code || time === null) continue
    let line = byCode.get(code)
    if (!line) {
      const group = str(row.group)
      line = {
        code,
        name: str(row.name) || code,
        group: group === 'bottom' || group === 'pinned' ? group : 'top',
        pinned: row.pinned === true,
        points: [],
      }
      byCode.set(code, line)
    }
    line.points.push({
      m: tradingMinute(time),
      time,
      clock: str(row.clock),
      change: num(row.changePercent),
      flow: num(row.netInflow),
      rank: num(row.rank),
    })
  }
  for (const line of byCode.values()) line.points.sort((a, b) => a.time - b.time)
  return [...byCode.values()]
}

export const valueOf = (point: LinePoint, metric: Metric): number | null =>
  metric === 'flow' ? point.flow : point.change

/**
 * 断开：相邻两点隔得比快照的容许错位（SNAPSHOT_SLACK_MIN，交易分钟）远，就分成两段，不连线、不插值。
 * 午休（11:30 与 13:00 是同一个交易分钟）不算断。值取不到的点也断开。
 */
export function segmentsOf(points: readonly LinePoint[], metric: Metric): LinePoint[][] {
  const out: LinePoint[][] = []
  let current: LinePoint[] = []
  for (const point of points) {
    const previous = current.at(-1)
    if (valueOf(point, metric) === null) {
      if (current.length > 0) out.push(current)
      current = []
      continue
    }
    if (previous && point.m - previous.m > SNAPSHOT_SLACK_MIN) {
      out.push(current)
      current = []
    }
    current.push(point)
  }
  if (current.length > 0) out.push(current)
  return out
}

/** 某个交易分钟这条线的读数：那一分钟或之前最近的一点，隔得比容许错位远（断开了、还没开始）就没有。 */
export function pointAt(line: Line, m: number): LinePoint | null {
  let found: LinePoint | null = null
  for (const point of line.points) {
    if (point.m > m) break
    found = point
  }
  return found && m - found.m <= SNAPSHOT_SLACK_MIN ? found : null
}

/**
 * 线色：流入（领涨）组用涨色、流出（领跌）组用跌色（--pnl-up / --pnl-down，跟「红涨绿跌」设置走），组内按名次从实色往中性墨色混，
 * 名次越后越淡：一眼分得出哪组、组里谁更强，不用彩虹色。点名的板块用琥珀色。混合比例：第一名 100%，最后一名 35%（20 条线时相邻两条差约 7%，
 * 比 15% 的分辨下限小，所以相邻线还靠右端标签与悬停区分；推导：10 条一组时 (100 − 35) / 9 ≈ 7.2%）。
 */
export function lineColor(group: Group, index: number, count: number): string {
  if (group === 'pinned') return 'var(--signal-amber)'
  const base = group === 'top' ? 'var(--pnl-up)' : 'var(--pnl-down)'
  const share = count <= 1 ? 100 : Math.round(100 - (65 * index) / (count - 1))
  return share >= 100 ? base : `color-mix(in oklch, ${base} ${share}%, var(--ink-300))`
}

/** 按侧筛：all 全部，top 只要流入（领涨）组，bottom 只要流出（领跌）组；点名的板块总是留着。 */
export const bySide = (lines: readonly Line[], side: Side): Line[] =>
  lines.filter((line) => side === 'all' || line.group === side || line.group === 'pinned')

/** 纵轴范围：画出来的值加指数线，含 0，上下各留 6%；全是同一个数时撑开一点。 */
export function domainOf(values: readonly number[]): [number, number] {
  if (values.length === 0) return [-0.01, 0.01]
  let low = Math.min(0, ...values)
  let high = Math.max(0, ...values)
  if (high - low < 1e-12) {
    low -= 0.01
    high += 0.01
  }
  const pad = (high - low) * 0.06
  return [low - pad, high + pad]
}

/** 「好看」的刻度：1、2、5 × 10^k 的步长，大约 count 个。 */
export function niceTicks([low, high]: readonly [number, number], count: number): number[] {
  const raw = (high - low) / Math.max(1, count)
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((k) => k * power).find((k) => k >= raw) ?? raw
  const out: number[] = []
  for (let value = Math.ceil(low / step) * step; value <= high + step * 1e-9; value += step)
    out.push(Math.abs(value) < step * 1e-9 ? 0 : value)
  return out
}

export type LabelItem = { key: string; y: number; priority: number }
export type PlacedLabel = { key: string; y: number; target: number }

/**
 * 右端标签防重叠：先按想放的纵坐标排好，往下推开到至少隔 gap，再从底往上收回边界里。
 * 放不下（gap × 个数 > 高度）时按 priority 从低到高丢，丢掉的不画名字，交回 hidden 由调用方合成「+N」。照 d3-labeler 一类的一维松弛做法，自己写。
 */
export function layoutLabels(
  items: readonly LabelItem[],
  { gap, top, bottom }: { gap: number; top: number; bottom: number },
): { placed: PlacedLabel[]; hidden: string[] } {
  const room = Math.max(1, Math.floor((bottom - top) / gap) + 1)
  const ranked = [...items].sort((a, b) => b.priority - a.priority)
  const kept = ranked.slice(0, room)
  const hidden = ranked.slice(room).map((item) => item.key)
  const sorted = [...kept].sort((a, b) => a.y - b.y)
  const ys = sorted.map((item) => Math.min(bottom, Math.max(top, item.y)))
  for (let i = 1; i < ys.length; i += 1) ys[i] = Math.max(ys[i]!, ys[i - 1]! + gap)
  if (ys.length > 0) ys[ys.length - 1] = Math.min(ys.at(-1)!, bottom)
  for (let i = ys.length - 2; i >= 0; i -= 1) ys[i] = Math.min(ys[i]!, ys[i + 1]! - gap)
  if (ys.length > 0 && ys[0]! < top) {
    ys[0] = top
    for (let i = 1; i < ys.length; i += 1) ys[i] = Math.max(ys[i]!, ys[i - 1]! + gap)
  }
  return { placed: sorted.map((item, i) => ({ key: item.key, y: ys[i]!, target: item.y })), hidden }
}

/** 名字按字宽截短：中日韩字算 1、别的算 0.6，超出 max 截掉加「…」。 */
export function clip(name: string, max: number): string {
  let width = 0
  let out = ''
  for (const char of name) {
    const w = /[⺀-￿]/.test(char) ? 1 : 0.6
    if (width + w > max) return `${out}…`
    width += w
    out += char
  }
  return out
}

export type RankSort = 'activity' | 'score' | 'change' | 'rankChange' | 'flow'

const RANK_FIELD: Record<RankSort, string> = {
  activity: 'activity',
  score: 'score',
  change: 'changePercent',
  rankChange: 'rankChange',
  flow: 'netInflow',
}

/** 榜单排序：从大到小，取不到的排最后（同 TSP 的 _rank_for_mode）；同值按名次。 */
export function sortRank(rows: readonly TableRow[], sort: RankSort): TableRow[] {
  const field = RANK_FIELD[sort]
  return [...rows].sort((a, b) => {
    const x = num(a[field])
    const y = num(b[field])
    if (x !== null && y !== null && x !== y) return y - x
    if ((x === null) !== (y === null)) return x === null ? 1 : -1
    return (num(a.rank) ?? Infinity) - (num(b.rank) ?? Infinity)
  })
}

/** 横轴刻度（交易分钟与钟点）：09:30、10:30、11:30/13:00、14:00、15:00。 */
export const X_TICKS: readonly (readonly [number, string])[] = [
  [0, '09:30'],
  [60, '10:30'],
  [120, '11:30/13:00'],
  [180, '14:00'],
  [240, '15:00'],
]

/** 交易分钟 → 钟点（午休那一点写 11:30）。 */
export function clockOfMinute(m: number): string {
  const wall = m <= 120 ? 9 * 60 + 30 + m : 13 * 60 + (m - 120)
  return `${String(Math.floor(wall / 60)).padStart(2, '0')}:${String(Math.round(wall % 60)).padStart(2, '0')}`
}

/**
 * 一段线的 SVG polyline 点：一分钟一个点、点与点之间是直线段，不做样条、不加中间点（分钟数据只有这些点，曲线插值会画出数据里没有的鼓包与过冲，
 * #2677 评审）。值取不到的点不该进来（segmentsOf 已经断开）。
 */
export function polylinePoints(
  segment: readonly LinePoint[],
  metric: Metric,
  x: (m: number) => number,
  y: (value: number) => number,
): string {
  return segment
    .flatMap((point) => {
      const value = valueOf(point, metric)
      return value === null ? [] : [`${x(point.m)},${y(value)}`]
    })
    .join(' ')
}

/** 右端每组常显几个名字。依据：#2677 评审「标签只给每组前 5 和被悬停 / 选中的线」（主会话 2026-12-05）。 */
export const LABELS_PER_GROUP = 5

export type LabelCandidate = { key: string; group: Group; value: number; keep: boolean }

/**
 * 右端标签挑哪些：每组按离 0 远近取前 LABELS_PER_GROUP 个，加上悬停、选中、点名的（keep）；其余不标名，按组数个数，
 * 由调用方在那一组标签的末尾写「+N」。
 */
export function pickLabels(
  candidates: readonly LabelCandidate[],
  perGroup = LABELS_PER_GROUP,
): { shown: LabelCandidate[]; more: Partial<Record<Group, number>> } {
  const shown: LabelCandidate[] = []
  const more: Partial<Record<Group, number>> = {}
  for (const group of ['top', 'bottom', 'pinned'] as const) {
    const members = candidates
      .filter((item) => item.group === group)
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    members.forEach((item, index) => {
      if (index < perGroup || item.keep) shown.push(item)
      else more[group] = (more[group] ?? 0) + 1
    })
  }
  return { shown, more }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { tradingMinute } from '@katanaview/market/cn-board-intraday'
import type { SealRowView } from './seal-book-model'

// 封板盘口的「封得牢吗」画法（#3124）的纯计算：封单还剩几成、低于门槛的有几只、薄过之后开没开板。
// 画法与口径搬自 XartLab/design-pipeline 的样例 examples/a-share-board（盘中 · 封得牢吗，2026-12-24 用户点的样板格），数换成 cn.seals 的真实走势。
//
// 「剩几成」= 此刻的封单额 ÷ 当天到此刻为止最厚的那一刻。用今天自己的最厚当分母：封单额从几十万到几十亿都有，拿绝对数比不出谁在漏。
// 「一回」= 从封住到开板（或到此刻还封着）。取自服务记的事件（首封、回封起，开板止），不从分钟走势里猜：一分钟之内开了又封，走势那一格看不出来。
// 服务没开着的那几分钟没有走势，也就不知道有没有薄过、开过：照实断开，不补；往回拖到那里写「没取到」。
// 往回拖到某一分钟，看的是那一分钟结束时的样子（分钟走势记的就是每分钟最后一次）：这一分钟里开的板算已经开了。

/** 相邻两个走势点隔得比它远（交易分钟）就断开不连：走势一分钟一格，隔两格以上说明中间没取到。推导。 */
const GAP_MIN = 1.5

export type HoldPoint = {
  /** 交易分钟 0–240（午休不占）。 */
  m: number
  amount: number
  /** 剩几成，0–1。 */
  left: number
}

/** 封住的一回：几点到几点（还封着是 null）、这一回最薄时剩几成。 */
export type HoldSpell = { from: number; to: number | null; low: number }

export type HoldTrack = {
  row: SealRowView
  /** 封单额的分钟走势，按「剩几成」。没封死的那一分钟 amount 是 0。 */
  points: readonly HoldPoint[]
  spells: readonly HoldSpell[]
}

/** 不稳：封着但剩得少；稳：封着；开了：没封住；不知道：停牌、没取到盘口。 */
export type HoldGroup = 'shaky' | 'firm' | 'open' | 'unknown'

export type HoldRow = {
  track: HoldTrack
  group: HoldGroup
  amount: number | null
  left: number | null
  /** 到这一刻开过几次板。 */
  opens: number
  /** 到这一刻最后一次开板的交易分钟；没开过是 null。 */
  lastOpen: number | null
  /** 只在往回拖时有：这一刻封着的，后来开没开。看现在时是 null。 */
  later: boolean | null
}

type Mark = { time: number; amount: number }

/** 走势的一格记的是那一分钟最后一次读数，排在这一分钟里所有事情的后面。 */
const minuteEnd = (time: number) => time + 60_000 - 1

/** 一只票当天的记录 → 走势（剩几成）与每一回。先后一律按真实时刻排，午休两头不会混。 */
export function holdTrack(row: SealRowView): HoldTrack {
  // 最厚、最薄常常落在一分钟中间，所以事件里带的封单额也算：骤减带减之前与之后的，开板带开之前最后一次的。
  const marks: Mark[] = row.trail.map(([time, amount]) => ({ time: minuteEnd(time), amount }))
  for (const { time, before, amount } of row.events) {
    // 减之前的先放：同一时刻的按放进来的先后排。
    for (const value of [before, amount]) if (value !== null) marks.push({ time, amount: value })
  }
  const sealed = marks.filter((mark) => mark.amount > 0).sort((a, b) => a.time - b.time)
  /** 到这一刻为止最厚的封单额。问的时刻只会往后走，所以指针不回头。 */
  const peakUntil = () => {
    let next = 0
    let peak = 0
    return (time: number) => {
      while (next < sealed.length && sealed[next]!.time <= time) peak = Math.max(peak, sealed[next++]!.amount)
      return peak
    }
  }
  const pointPeak = peakUntil()
  const points = [...row.trail]
    .sort(([a], [b]) => a - b)
    .map(([time, amount]) => {
      const peak = pointPeak(minuteEnd(time))
      return { m: tradingMinute(time), amount, left: peak > 0 ? amount / peak : 0 }
    })
  const spellPeak = peakUntil()
  const spells: HoldSpell[] = []
  let from: number | null = null
  const close = (to: number | null) => {
    if (from === null) return
    const start = from
    let peak = spellPeak(start)
    let low = 1
    for (const mark of sealed) {
      if (mark.time < start) continue
      if (to !== null && mark.time > to) break
      peak = Math.max(peak, mark.amount)
      low = Math.min(low, mark.amount / peak)
    }
    spells.push({ from: tradingMinute(start), to: to === null ? null : tradingMinute(to), low })
    from = null
  }
  for (const event of [...row.events].sort((a, b) => a.time - b.time)) {
    // 服务只留最近 30 件事：第一件不是封住，说明更早的丢了，这一回从看得到的第一件事算起。
    if (event.kind === 'seal' || event.kind === 'reseal' || spells.length === 0) from ??= event.time
    if (event.kind === 'open') close(event.time)
  }
  close(null)
  return { row, points, spells }
}

const lastPoint = (points: readonly HoldPoint[], at: number): HoldPoint | null => {
  let found: HoldPoint | null = null
  for (const point of points) {
    if (point.m > at) break
    found = point
  }
  return found
}

/** 到 at 那一分钟结束为止开完的几回；at 是 null 看全天。 */
export const openedBy = (spells: readonly HoldSpell[], at: number | null) =>
  spells.filter((spell) => spell.to !== null && (at === null || spell.to < at + 1))

/** 一只票在这一刻的样子；at 是 null 看现在（听服务的结论），往回拖时由走势认。那一刻还没封过的不列（返回 null）。 */
export function holdRow(track: HoldTrack, at: number | null, thin: number): HoldRow | null {
  const { row, points, spells } = track
  if (at === null) {
    const point = points.at(-1) ?? null
    const base = { track, opens: row.opens, lastOpen: openedBy(spells, null).at(-1)?.to ?? null, later: null }
    if (row.status === 'pending') return { ...base, group: 'unknown', amount: null, left: null }
    if (row.status !== 'real') return { ...base, group: 'open', amount: null, left: null }
    const left = point && point.amount > 0 ? point.left : null
    return { ...base, group: left !== null && left < thin ? 'shaky' : 'firm', amount: row.amount, left }
  }
  const point = lastPoint(points, at)
  if (!point) return null
  const opened = openedBy(spells, at)
  const base = { track, opens: opened.length, lastOpen: opened.at(-1)?.to ?? null, later: null }
  if (at - point.m > GAP_MIN) return { ...base, group: 'unknown', amount: null, left: null }
  if (point.amount <= 0) return opened.length > 0 ? { ...base, group: 'open', amount: null, left: null } : null
  return {
    ...base,
    group: point.left < thin ? 'shaky' : 'firm',
    amount: point.amount,
    left: point.left,
    later: spells.some((spell) => spell.to !== null && spell.to >= at + 1),
  }
}

const GROUP_ORDER: Readonly<Record<HoldGroup, number>> = { shaky: 0, firm: 1, open: 2, unknown: 3 }

/** 不稳的在最前（剩得少的先），再是稳的（封单大的先）、开了的（最后开的先）、不知道的。 */
export function sortHold(rows: readonly HoldRow[]): HoldRow[] {
  return [...rows].sort(
    (a, b) =>
      GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
      (a.group === 'shaky'
        ? (a.left ?? 0) - (b.left ?? 0)
        : a.group === 'firm'
          ? (b.amount ?? 0) - (a.amount ?? 0)
          : a.group === 'open'
            ? (b.lastOpen ?? -1) - (a.lastOpen ?? -1)
            : 0) ||
      a.track.row.symbol.localeCompare(b.track.row.symbol),
  )
}

/** 一堆里开了几个。 */
export type HoldRate = { total: number; opened: number }
export type HoldAnswer = { shaky: number; thin: HoldRate; thick: HoldRate }

/**
 * 答案。看现在：每一回里薄到过门槛以下的、没薄过的，各开了几回；往回拖：那一刻不稳的、稳的，后来各开了几只。
 * 两种问法都是「薄」跟「开板」有没有关系，门槛拖到两边差得最开的地方，就是这一天能用的线。
 */
export function holdAnswer(rows: readonly HoldRow[], at: number | null, thin: number): HoldAnswer {
  const shaky = rows.filter((row) => row.group === 'shaky')
  if (at !== null) {
    const firm = rows.filter((row) => row.group === 'firm')
    const rate = (list: readonly HoldRow[]) => ({ total: list.length, opened: list.filter((row) => row.later).length })
    return { shaky: shaky.length, thin: rate(shaky), thick: rate(firm) }
  }
  const spells = rows.flatMap((row) => row.track.spells)
  const rate = (list: readonly HoldSpell[]) => ({
    total: list.length,
    opened: list.filter((spell) => spell.to !== null).length,
  })
  return {
    shaky: shaky.length,
    thin: rate(spells.filter((spell) => spell.low < thin)),
    thick: rate(spells.filter((spell) => spell.low >= thin)),
  }
}

/** 一条封单带占的高（画布单位）；中线在一半处。 */
export const RIBBON_H = 20
const HALF = RIBBON_H / 2 - 1
/** 封着但快没了的也留一根看得见的线。 */
const MIN_HALF = 0.6

/**
 * 封单带：横轴是交易分钟（画布单位就是分钟），半高 = 剩几成。只画 keep 为真的点；没封死的分钟、没取到的分钟断开。
 * 用画布单位、不量宽度：由 SVG 自己拉满格子，换多大的屏都不糊。画的是整天，往回拖时由样式把后面那段压淡，不重算。
 */
export function ribbonPath(points: readonly HoldPoint[], keep: (point: HoldPoint) => boolean = () => true): string {
  const parts: string[] = []
  let run: HoldPoint[] = []
  const flush = () => {
    if (run.length === 0) return
    const half = (point: HoldPoint) => Math.max(MIN_HALF, point.left * HALF)
    const mid = RIBBON_H / 2
    // 走势一格是一分钟：最后一格画满这一分钟，只有一格的也看得见。
    const end = { ...run.at(-1)!, m: Math.min(240, run.at(-1)!.m + 1) }
    const line = [...run, end]
    const at = (point: HoldPoint, sign: 1 | -1) => `${point.m} ${(mid + sign * half(point)).toFixed(2)}`
    parts.push(
      `M${line.map((point) => at(point, -1)).join('L')}L${[...line]
        .reverse()
        .map((point) => at(point, 1))
        .join('L')}Z`,
    )
    run = []
  }
  for (const point of points) {
    if (point.amount <= 0 || !keep(point)) {
      flush()
      continue
    }
    if (run.length > 0 && point.m - run.at(-1)!.m > GAP_MIN) flush()
    run.push(point)
  }
  flush()
  return parts.join('')
}

/** 回升不到几分钟就连着涂。依据：最窄的格子里带子约 200px 画 240 分钟，5 分钟是 4px，再短看不出是一段，推导。 */
const BRIDGE_MIN = 5

/**
 * 要涂成「薄了」的点：剩几成低于门槛的，加上两段薄的中间短短回升的几分钟。封单在门槛上下来回跳时，逐点上色会花成条形码。
 * 只管上色：薄过几回、此刻稳不稳照原来的数算。
 */
export function thinPoints(points: readonly HoldPoint[], thin: number): ReadonlySet<HoldPoint> {
  const out = new Set<HoldPoint>()
  let bridge: HoldPoint[] = []
  let last: HoldPoint | null = null
  for (const point of points) {
    if (point.amount <= 0) {
      last = null
      bridge = []
    } else if (point.left < thin) {
      if (last && point.m - last.m <= BRIDGE_MIN) for (const between of bridge) out.add(between)
      out.add(point)
      last = point
      bridge = []
    } else bridge.push(point)
  }
  return out
}
export const THIN_MIN = 1
export const THIN_MAX = 9
/** 起始门槛（成）：跟「封单骤减」的线同一个数（data-engine 的 DROP_RATIO），两处都等 #2769 量过再定；用户可以拖。 */
export const THIN_DEFAULT = 5

/** 存着的门槛（成）。没设过、设坏了用起始值。 */
export function thinTenths(value: unknown): number {
  const tenths =
    typeof value === 'number' ? value : typeof value === 'string' && value !== '' ? Number(value) : Number.NaN
  return tenths >= THIN_MIN && tenths <= THIN_MAX ? tenths : THIN_DEFAULT
}

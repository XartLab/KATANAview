// SPDX-License-Identifier: AGPL-3.0-only
import { SNAPSHOT_SLACK_MIN, tradingMinute } from '@katanaview/market/cn-board-intraday'
import type { TableRow } from './table-rows'

// 板块盘中轮动的「轮到谁」画法（#3124）的纯计算：由 cn.boardRelay 的「每一分钟谁涨得最多」拼出一棒一棒，再算接棒时跟进去后来怎样。
// 画法搬自 XartLab/design-pipeline 的样例 examples/a-share-board（盘中 · 轮到谁，2026-12-24 用户点的样板格），数换成真的分钟快照。
//
// 一棒：连着领够 hold 分钟才算接到棒（seen 是认得出来的那一分钟），这一棒从它开始领的那一分钟（from）算起，到它最后一次领的那一分钟（to）。
// 中间被别的板块抢走一两分钟（SNAPSHOT_SLACK_MIN）不算断。没有哪个板块领够时，那一段就空着，不硬派给谁。
// 空了一段又是同一个板块领够：棒没传出去，还是它那一棒（again，seen 沿用第一次的），带子上照样空着，领的分钟数加在一起。
// 全部只用那一分钟以前的数：往回拖到某一刻，看到的就是当时能看到的。

export type RelayPoint = {
  /** 交易分钟 0–240（午休不占）。 */
  m: number
  /** 涨跌幅（%）。 */
  change: number
  /** 近几分钟的涨幅（%）；算不出是 null。 */
  gain: number | null
}

export type RelayLane = {
  code: string
  name: string
  /** 领涨的每一段（交易分钟，两头都含）。 */
  leads: readonly (readonly [number, number])[]
  trail: readonly RelayPoint[]
  /** 净流入（元），最后一次的。 */
  flow: number | null
}

export type RelayLeg = { code: string; from: number; seen: number; to: number; again?: true }

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const list = (value: unknown): unknown[] => {
  if (typeof value !== 'string') return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** cn.boardRelay 的行 → 一个板块一条。读不出的点跳过。 */
export function relayLanes(rows: readonly TableRow[]): RelayLane[] {
  return rows.flatMap((row): RelayLane[] => {
    if (typeof row.code !== 'string' || !row.code) return []
    return [
      {
        code: row.code,
        name: typeof row.name === 'string' && row.name ? row.name : row.code,
        leads: list(row.leads).flatMap((item): [number, number][] => {
          const [from, to] = Array.isArray(item) ? item.map(num) : []
          return from === null || from === undefined || to === null || to === undefined ? [] : [[from, to]]
        }),
        trail: list(row.trail).flatMap((item): RelayPoint[] => {
          const [m, change, gain] = Array.isArray(item) ? item.map(num) : []
          return m === null || m === undefined || change === null || change === undefined
            ? []
            : [{ m, change, gain: gain ?? null }]
        }),
        flow: num(row.netInflow),
      },
    ]
  })
}

/** 有没有数据的最后一分钟。 */
export const lastMinute = (lanes: readonly RelayLane[]): number =>
  Math.max(0, ...lanes.map((lane) => lane.trail.at(-1)?.m ?? 0))

export const HOLD_MIN = SNAPSHOT_SLACK_MIN + 1
export const HOLD_MAX = 30
/** 起始值，待定（#3124）：太小一分钟的抖动也算一棒，太大认出来时已经领完了。用户可以拖。 */
export const HOLD_DEFAULT = 5

export function holdMinutes(value: unknown): number {
  const minutes = typeof value === 'string' && value !== '' ? Number(value) : num(value)
  return minutes !== null && minutes >= HOLD_MIN && minutes <= HOLD_MAX ? Math.round(minutes) : HOLD_DEFAULT
}

/** 到 until 那一分钟为止传过的每一棒，从早到晚，互不重叠。 */
export function relayLegs(lanes: readonly RelayLane[], hold: number, until: number): RelayLeg[] {
  const steps = lanes
    .flatMap((lane) =>
      lane.leads.flatMap(([from, to]) => {
        const out: { m: number; from: number; code: string }[] = []
        for (let m = from; m <= Math.min(to, until); m += 1) out.push({ m, from, code: lane.code })
        return out
      }),
    )
    // 11:30 与 13:00 是同一个交易分钟，两份快照可以是两个板块在领：先开始领的在前。
    .sort((a, b) => a.m - b.m || a.from - b.from)
  const legs: RelayLeg[] = []
  /** 接棒以来，每个板块正在攒的这一段：从哪一分钟起、领了几分钟。 */
  let runs = new Map<string, { from: number; last: number; count: number }>()
  for (const { m, code } of steps) {
    const leg = legs.at(-1)
    const holding = leg?.code === code && m - leg.to <= SNAPSHOT_SLACK_MIN + 1
    if (holding) {
      leg.to = m
      continue
    }
    let run = runs.get(code)
    if (!run || m - run.last > SNAPSHOT_SLACK_MIN + 1) run = { from: m, last: m, count: 0 }
    run.last = m
    run.count += 1
    runs.set(code, run)
    if (run.count < hold) continue
    if (leg) leg.to = Math.min(leg.to, run.from - 1)
    legs.push(
      leg?.code === code
        ? { code, from: run.from, seen: leg.seen, to: m, again: true }
        : { code, from: run.from, seen: m, to: m },
    )
    runs = new Map()
  }
  return legs
}

/** 跟进去的结果：几回、几回涨了、平均涨跌（百分点）。 */
export type RideStat = { total: number; up: number; mean: number | null }
export type RelayAnswer = {
  /** 此刻拿着棒的；没有哪个板块领着是 null。 */
  now: { code: string; minutes: number } | null
  legs: number
  /** 传完的棒领了多久的中位数（分钟）；一棒都没传完是 null。 */
  usual: number | null
  /** 认出接棒的那一分钟跟进去，认出下一棒时走。 */
  toNext: RideStat
  /** 认出接棒的那一分钟跟进去，拿到 until。 */
  toEnd: RideStat
}

/** 到 m 那一分钟为止最后一次的快照。 */
const pointAt = (lane: RelayLane | undefined, m: number): RelayPoint | null => {
  let found: RelayPoint | null = null
  for (const point of lane?.trail ?? []) {
    if (point.m > m) break
    found = point
  }
  return found
}

/** 快照隔得比容许的远，就是那一刻没取到，跟曲线在哪断开是同一条线。 */
const freshAt = (point: RelayPoint | null, m: number): point is RelayPoint =>
  point !== null && m - point.m <= SNAPSHOT_SLACK_MIN

/** m 那一分钟的涨跌幅（%）；那一刻没取到是 null，不拿断开之前的顶上。 */
export const changeAt = (lane: RelayLane | undefined, m: number): number | null => {
  const point = pointAt(lane, m)
  return freshAt(point, m) ? point.change : null
}

const statOf = (values: readonly (number | null)[]): RideStat => {
  const known = values.filter((value) => value !== null)
  return {
    total: known.length,
    up: known.filter((value) => value > 0).length,
    mean: known.length > 0 ? known.reduce((sum, value) => sum + value, 0) / known.length : null,
  }
}

export function relayAnswer(lanes: readonly RelayLane[], legs: readonly RelayLeg[], until: number): RelayAnswer {
  const byCode = new Map(lanes.map((lane) => [lane.code, lane]))
  /** 一棒一条：同一个板块断了又接上的并回去，minutes 是领的分钟数。 */
  const turns: { code: string; seen: number; to: number; minutes: number }[] = []
  for (const { code, from, seen, to, again } of legs) {
    const turn = turns.at(-1)
    if (again && turn) {
      turn.to = to
      turn.minutes += to - from + 1
    } else turns.push({ code, seen, to, minutes: to - from + 1 })
  }
  const last = turns.at(-1)
  const running = last !== undefined && until - last.to <= SNAPSHOT_SLACK_MIN
  const done = (running ? turns.slice(0, -1) : turns).map((turn) => turn.minutes).sort((a, b) => a - b)
  const middle = done.length / 2
  const ride = (turn: { code: string; seen: number }, exit: number) => {
    const lane = byCode.get(turn.code)
    const start = changeAt(lane, turn.seen)
    const end = changeAt(lane, exit)
    return start === null || end === null ? null : end - start
  }
  return {
    now: running ? { code: last.code, minutes: last.minutes } : null,
    legs: turns.length,
    usual:
      done.length === 0
        ? null
        : Number.isInteger(middle)
          ? Math.round((done[middle - 1]! + done[middle]!) / 2)
          : done[Math.floor(middle)]!,
    toNext: statOf(turns.slice(0, -1).map((turn, index) => ride(turn, turns[index + 1]!.seen))),
    toEnd: statOf(turns.filter((turn) => turn.seen < until).map((turn) => ride(turn, until))),
  }
}

/** 到 m 那一分钟为止最后一次的近几分钟涨幅（%）；还没有是负无穷。 */
const gainAt = (lane: RelayLane, m: number): number => {
  let found = Number.NEGATIVE_INFINITY
  for (const point of lane.trail) {
    if (point.m > m) break
    if (point.gain !== null) found = point.gain
  }
  return found
}

/**
 * 行的次序：接过棒的按第一次接棒的先后，没接过的按那一刻近几分钟涨得多少，最上面的就是最可能接下一棒的。
 * 不照数据集给的次序：那是按全天谁先领排的，往回拖时等于把后来谁接棒摆在眼前。
 */
export function relayOrder(lanes: readonly RelayLane[], legs: readonly RelayLeg[], until: number): RelayLane[] {
  const first = new Map<string, number>()
  for (const [index, leg] of legs.entries()) if (!first.has(leg.code)) first.set(leg.code, index)
  return lanes
    .map((lane) => ({
      lane,
      rank: first.get(lane.code) ?? legs.length,
      // 那一刻没取到的排在取到的后面。
      stale: Number(!freshAt(pointAt(lane, until), until)),
      gain: gainAt(lane, until),
    }))
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.stale - b.stale ||
        (a.gain === b.gain ? 0 : b.gain - a.gain) ||
        (a.lane.code < b.lane.code ? -1 : 1),
    )
    .map(({ lane }) => lane)
}

export const TAPE_H = 20

/** 近几分钟的涨幅画成从底边长起来的面：peak 顶满，跌的不画；断开的分钟断开。横轴单位就是交易分钟，由 SVG 自己拉满。 */
export function gainPath(trail: readonly RelayPoint[], peak: number, from = 0, to = 240): string {
  const parts: string[] = []
  let run: RelayPoint[] = []
  const flush = () => {
    const first = run[0]
    const last = run.at(-1)
    if (first && last && peak > 0) {
      const end = Math.min(240, last.m + 1)
      const top = (point: RelayPoint) =>
        (TAPE_H - 1 - Math.min(1, Math.max(0, point.gain ?? 0) / peak) * (TAPE_H - 2)).toFixed(2)
      const line = run.map((point) => `L${point.m} ${top(point)}`).join('')
      parts.push(`M${first.m} ${TAPE_H - 1}${line}L${end} ${top(last)}L${end} ${TAPE_H - 1}Z`)
    }
    run = []
  }
  for (const point of trail) {
    if (point.m < from || point.m > to || point.gain === null) {
      flush()
      continue
    }
    if (run.length > 0 && point.m - run.at(-1)!.m > SNAPSHOT_SLACK_MIN) flush()
    run.push(point)
  }
  flush()
  return parts.join('')
}

export type LimitUpMark = { symbol: string; name: string; m: number; clock: string; streak: number | null }

/** 点中的板块今天谁涨停：成分（cn.boardMembers）里在涨停池（cn.limitUp）的，按首封先后。 */
export function limitUpMarks(members: readonly TableRow[], limitUp: readonly TableRow[]): LimitUpMark[] {
  const inside = new Set(members.map((row) => row.symbol))
  return limitUp
    .flatMap((row): LimitUpMark[] => {
      const time = num(row.firstSealedAt)
      if (typeof row.symbol !== 'string' || !inside.has(row.symbol) || time === null) return []
      return [
        {
          symbol: row.symbol,
          name: typeof row.name === 'string' && row.name ? row.name : row.symbol,
          m: Math.max(0, tradingMinute(time)),
          clock: new Date(time + 8 * 3_600_000).toISOString().slice(11, 16),
          streak: num(row.streak),
        },
      ]
    })
    .sort((a, b) => a.m - b.m || (a.symbol < b.symbol ? -1 : 1))
}

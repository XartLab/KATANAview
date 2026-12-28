// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow, DatasetTable } from './wire/dataset'
import { CN_BOARD_RELAY_MAX_LIMIT, type CnBoardIntradayBy, type CnBoardIntradayGroup } from './wire/cn/board-intraday'

// 板块盘中轮动的派生量（TSP L16、复盘吧 Z103）：由「每分钟一份的板块快照」算出曲线、切换走势与榜单。服务端的存档与模拟源共用这一份，
// 口径只在这里写一处。口径照 tick-stock-panel 的 backend/app/services/sector_rotation.py 文件头（shy3130/tick-stock-panel，MIT，2026-12-05 读），
// 只搬口径与算法、用 TypeScript 重写，没抄代码：
// - 板块涨跌幅：TSP 是成分股分钟涨跌幅的等权均值；我们的原料（新浪 cn.fundFlow 的 avg_changeratio）本来就是成分的平均涨跌幅，直接用。
// - 脏点：TSP 把单股单分钟超出 ±30% 的点剔掉（A 股日涨跌停最宽 ±30%，北交所；GH #473）。我们只有板块均值，均值不会超出成分的界，
//   超出就是上游给错了，整点去掉、不钳制（钳制会把假 -100% 写成真 -30%）；比较带 1e-9 容差，真 30% 不误伤（照 TSP 的 _PCT_BOUND_EPS）。
// - 切换走势：1 − 当前与对照分钟各自涨幅前 10 的重合率；对照分钟是往前数满 60 个交易分钟（午休不算）的最近一份快照；
//   除数取 10 与两边实际板块数的较小值（板块不足 10 个时不稀释）。
// - 名次变化：对照分钟的名次 − 现在的名次，正数是切入。
// - 活跃度：近 30 个交易分钟的成交额。综合分：涨幅归一与资金流归一各半（min-max 到 0–100；有效值不足两个或全相同时给 50）。
// 跟 TSP 不同的两处（照实优先）：不满 60 分钟时 TSP 拿最早一桶比、不说；我们也拿最早一份比，但每行写出实际隔了几分钟（window），界面照实标；
// 活跃度回看的那一份快照没有存到时 TSP 照算（按桶数回看），我们给空，不拿更近的一份冒充 30 分钟前。

const MINUTE = 60_000
const BEIJING = 8 * 3_600_000

/** 对照窗口（交易分钟）。依据：TSP sector_rotation.py 的 _RANK_WINDOW_MIN = 60（MIT，2026-12-05 读）。 */
export const ROTATION_WINDOW_MIN = 60
/** 切换走势取的领涨梯队宽度。依据：TSP 的 _TOP_OVERLAP = 10。 */
export const ROTATION_TOP = 10
/** 活跃度窗口（交易分钟）。依据：TSP 的 _ACTIVITY_WINDOW_MIN = 30。 */
export const ACTIVITY_WINDOW_MIN = 30
/** 板块涨跌幅的物理边界（%）。依据：A 股日涨跌停最宽 ±30%（北交所），TSP 的 _PCT_PHYSICAL_BOUND。 */
export const CHANGE_BOUND = 30
const BOUND_EPS = 1e-9
/**
 * 回看时容许的快照错位（交易分钟）：存档每 60 秒取一次（待定，#2676）、上游的表盘中缓存 50 秒（service 的 sina-flow.ts LIVE_TTL），
 * 两份相邻快照最多隔 2 分钟，推导。界面判断曲线断开也用它（隔得比它远就断开，不连线）。
 */
export const SNAPSHOT_SLACK_MIN = 2

/** 快照里一个板块的读数：涨跌幅是 %（3.2 是 3.2%），净流入与成交额是元；取不到的是 null。 */
export type BoardReading = {
  code: string
  name: string
  changePercent: number | null
  netInflow: number | null
  turnover: number | null
}

/** 一份快照：描述的那一分钟（毫秒，整分钟）、存下它的时刻、全部板块的读数。 */
export type BoardSnapshot = { time: number; capturedAt: number; rows: readonly BoardReading[] }

/** 北京时间的「HH:MM」。 */
export const clockOf = (time: number): string => new Date(time + BEIJING).toISOString().slice(11, 16)

/**
 * 交易分钟：09:30 是 0、11:30 是 120、13:00 也是 120、15:00 是 240（午休不计）；09:30 之前是负数，15:00 之后封顶 240。
 * 照 TSP 的 trading_minutes_elapsed_from_dt：按墙钟算时 13:30 会拿 12:30（午休）当「1 小时前」，按交易分钟算才对。
 */
export function tradingMinute(time: number): number {
  const local = new Date(time + BEIJING)
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes() + local.getUTCSeconds() / 60
  if (minute <= 11 * 60 + 30) return minute - (9 * 60 + 30)
  if (minute < 13 * 60) return 120
  return Math.min(240, 120 + minute - 13 * 60)
}

/** 这一刻在不在连续竞价的交易时段里（北京时间 09:30–11:30、13:00–15:00，含两头）。 */
export function inSession(time: number): boolean {
  const local = new Date(time + BEIJING)
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes()
  return (minute >= 9 * 60 + 30 && minute <= 11 * 60 + 30) || (minute >= 13 * 60 && minute <= 15 * 60)
}

/** 落到整分钟（向下取）。 */
export const floorMinute = (time: number): number => Math.floor(time / MINUTE) * MINUTE

const finite = (value: number | null): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * 上游连着给旧表时最多沿用几分钟，再久就照实断开。依据：2026-12-25 新浪实测，一分钟一问最多连着 3 份旧的，留一点余量，推导。
 */
export const HOLD_MAX_MIN = 5

/** 出现过的一版：每个板块的成交额（按 codes 的次序；没有这个板块是 undefined）、以它收尾的最长一串有几版、前一版是谁。 */
type Version = { turnover: (number | null | undefined)[]; size: number; length: number; from: number }

/** 从 a 到 b 总成交额多了多少，只加两边都有的板块；共有的不到一半是残表，比不了，回 null。 */
function growth(a: Version, b: Version): number | null {
  let [shared, more] = [0, 0]
  for (let i = 0; i < a.turnover.length; i += 1) {
    const [left, right] = [a.turnover[i], b.turnover[i]]
    if (left === undefined || right === undefined) continue
    shared += 1
    if (left !== null && right !== null) more += right - left
  }
  return shared * 2 >= Math.max(a.size, b.size) ? more : null
}

/**
 * 认出不是此刻的快照，换成手上最新的一份。新浪几台机器的缓存不一样新：2026-12-25 实测，开盘到 09:42 给的还有上一个交易日全天的表
 * （行业总成交 6019 亿），跟当天的（334 亿）交替着来；之后也会先给 1033 亿、半分钟后又给 497 亿。
 * 总成交额当天只涨不跌，所以：把出现过的几版按先后排，留最长的一串越来越大的，别的都算旧的；一样长留先出现的（后来的那版是
 * 另一台机器更旧的一份），只有一版对一版时留数小的（刚开盘，大的那版是上一个交易日的）。两版只比都有的板块：少给一个板块总额会低
 * 一截，那不是旧的；只剩几个板块的残表跟谁都接不上，留不下来。
 * 拿到旧的那一分钟接着用手上最新的一份，跟上游连着两次给同一份是一回事；手上还没有当天的、连着超过 HOLD_MAX_MIN 分钟的，和最后
 * 几分钟都是旧的，就没有那一分钟（表的时刻不能比内容新）。
 * 09:30 之前存的是底（那时给的一定是上一个交易日的），跟它一样的也算旧的。传进来的要按存的次序。
 */
export function dropStale(snapshots: readonly BoardSnapshot[]): BoardSnapshot[] {
  const isBase = (snapshot: BoardSnapshot) => tradingMinute(snapshot.time) < 0
  const keyOf = ({ rows }: BoardSnapshot) =>
    rows.map((row) => [row.code, row.turnover, row.netInflow, row.changePercent].join()).join(';')
  const keys = snapshots.map(keyOf)
  const base = new Set(keys.filter((_, index) => isBase(snapshots[index]!)))
  const codes = [...new Set(snapshots.flatMap(({ rows }) => rows.map((row) => row.code)))]

  const versions = new Map<string, Version>()
  snapshots.forEach(({ rows }, index) => {
    const key = keys[index]!
    if (base.has(key) || versions.has(key)) return
    const byCode = new Map(rows.map((row) => [row.code, row.turnover]))
    versions.set(key, { turnover: codes.map((code) => byCode.get(code)), size: byCode.size, length: 1, from: -1 })
  })
  const list = [...versions.values()]
  let end = -1
  list.forEach((version, index) => {
    for (let i = 0; i < index; i += 1) {
      const earlier = list[i]!
      if (earlier.length + 1 > version.length && (growth(earlier, version) ?? -1) >= 0) {
        version.length = earlier.length + 1
        version.from = i
      }
    }
    const best = list[end]
    const single = version.length === 1 && best?.length === 1
    if (!best || version.length > best.length || (single && (growth(best, version) ?? best.size - version.size) < 0))
      end = index
  })
  /** 留下的几版。 */
  const kept = new Set<number>()
  for (let i = end; i >= 0; i = list[i]!.from) kept.add(i)
  const orderOf = new Map([...versions.keys()].map((key, index) => [key, index]))

  const out: BoardSnapshot[] = []
  let newest: { rows: readonly BoardReading[]; order: number; minute: number } | null = null
  /** 到最后一份真给的为止有几份。 */
  let real = 0
  for (const [index, snapshot] of snapshots.entries()) {
    if (isBase(snapshot)) continue
    const minute = tradingMinute(snapshot.time)
    const order = orderOf.get(keys[index]!) ?? -1
    if (kept.has(order) && (!newest || order >= newest.order)) {
      newest = { rows: snapshot.rows, order, minute }
      real = out.push(snapshot)
    } else if (newest && minute - newest.minute <= HOLD_MAX_MIN) out.push({ ...snapshot, rows: newest.rows })
  }
  return out.slice(0, real)
}

/**
 * 清理快照：按分钟从早到晚排、同一分钟留后存的那份；涨跌幅超出 ±30%（带容差）或不是数的板块整点去掉。
 * 返回去掉了几个脏点，调用方写日志。
 */
export function cleanSnapshots(snapshots: readonly BoardSnapshot[]): { snapshots: BoardSnapshot[]; dropped: number } {
  const byMinute = new Map<number, BoardSnapshot>()
  for (const snapshot of snapshots) {
    const earlier = byMinute.get(snapshot.time)
    if (!earlier || earlier.capturedAt <= snapshot.capturedAt) byMinute.set(snapshot.time, snapshot)
  }
  let dropped = 0
  const cleaned = [...byMinute.values()]
    .sort((a, b) => a.time - b.time)
    .map((snapshot) => ({
      ...snapshot,
      rows: snapshot.rows.filter((row) => {
        const ok = finite(row.changePercent) && Math.abs(row.changePercent) <= CHANGE_BOUND + BOUND_EPS
        if (!ok) dropped += 1
        return ok
      }),
    }))
    .filter((snapshot) => snapshot.rows.length > 0)
  return { snapshots: cleaned, dropped }
}

/** 按某个量从大到小排的板块代码；值取不到的排最后（同值按代码，排序稳定）。 */
function ordered(rows: readonly BoardReading[], value: (row: BoardReading) => number | null): string[] {
  return [...rows]
    .sort((a, b) => {
      const x = value(a)
      const y = value(b)
      if (finite(x) && finite(y) && x !== y) return y - x
      if (finite(x) !== finite(y)) return finite(x) ? -1 : 1
      return a.code < b.code ? -1 : a.code > b.code ? 1 : 0
    })
    .map((row) => row.code)
}

const metricOf = (by: CnBoardIntradayBy) => (row: BoardReading) => (by === 'flow' ? row.netInflow : row.changePercent)

/** 按涨跌幅的名次（1 最强）。 */
const ranksOf = (rows: readonly BoardReading[], by: CnBoardIntradayBy = 'change'): Map<string, number> =>
  new Map(ordered(rows, metricOf(by)).map((code, index) => [code, index + 1]))

/**
 * 第 index 份快照的对照快照：往前数满 window 个交易分钟的最近一份；没有满的拿最早一份（第一份自己没有对照，返回 null）。
 */
export function referenceIndex(
  snapshots: readonly BoardSnapshot[],
  index: number,
  window = ROTATION_WINDOW_MIN,
): number | null {
  if (index <= 0) return null
  const current = tradingMinute(snapshots[index]!.time)
  for (let back = index - 1; back >= 0; back -= 1)
    if (current - tradingMinute(snapshots[back]!.time) >= window) return back
  return 0
}

/** 切换走势：一份快照一行（数据集 cn.boardRotation 的行）。 */
export function rotationRows(snapshots: readonly BoardSnapshot[]): DatasetRow[] {
  const tops = snapshots.map((snapshot) => {
    const order = ordered(snapshot.rows, (row) => row.changePercent)
    return new Set(order.slice(0, ROTATION_TOP))
  })
  return snapshots.map((snapshot, index) => {
    const back = referenceIndex(snapshots, index)
    let rotation: number | null = null
    if (back !== null) {
      const now = tops[index]!
      const then = tops[back]!
      const width = Math.min(ROTATION_TOP, now.size, then.size)
      const overlap = width === 0 ? 1 : [...now].filter((code) => then.has(code)).length / width
      rotation = Math.round((1 - Math.min(1, Math.max(0, overlap))) * 1e4) / 1e4
    }
    const leaderCode = ordered(snapshot.rows, (row) => row.changePercent)[0]
    const leader = snapshot.rows.find((row) => row.code === leaderCode)
    return {
      time: snapshot.time,
      clock: clockOf(snapshot.time),
      rotation,
      window: back === null ? null : tradingMinute(snapshot.time) - tradingMinute(snapshots[back]!.time),
      leader: leader?.name ?? null,
      leaderChangePercent: leader?.changePercent ?? null,
      boards: snapshot.rows.length,
      availableAt: snapshot.capturedAt,
    }
  })
}

/** min-max 归一到 0–100；有效值不足两个或全相同时给 50（无区分度），照 TSP 的 _normalize_0_100。 */
export function normalize(values: readonly (number | null)[]): (number | null)[] {
  const valid = values.filter(finite)
  if (valid.length === 0) return values.map(() => null)
  const low = Math.min(...valid)
  const high = Math.max(...valid)
  if (valid.length === 1 || high === low) return values.map((value) => (finite(value) ? 50 : null))
  return values.map((value) => (finite(value) ? ((value - low) / (high - low)) * 100 : null))
}

/**
 * 活跃度：最后一份快照的成交额 − 往前满 30 个交易分钟那一份的成交额。开盘不满 30 分钟时，开盘那一刻的累计成交额按定义是 0，就是开盘以来的成交额；
 * 满了 30 分钟、但那之前没有存到快照的（服务中途才开），给空，不拿更近的一份冒充。
 */
function activityOf(snapshots: readonly BoardSnapshot[], code: string): number | null {
  const last = snapshots.at(-1)!
  const now = last.rows.find((row) => row.code === code)?.turnover ?? null
  if (!finite(now)) return null
  const target = tradingMinute(last.time) - ACTIVITY_WINDOW_MIN
  if (target <= 0) return now
  for (let index = snapshots.length - 2; index >= 0; index -= 1) {
    const snapshot = snapshots[index]!
    if (tradingMinute(snapshot.time) > target) continue
    // 找到的那一份要真的在 30 分钟那一刻附近：早于它超过 SNAPSHOT_SLACK_MIN（中间断了），口径就不是「近 30 分钟」了，给空。
    if (target - tradingMinute(snapshot.time) > SNAPSHOT_SLACK_MIN) return null
    const then = snapshot.rows.find((row) => row.code === code)?.turnover ?? null
    return finite(then) ? Math.max(0, now - then) : null
  }
  return null
}

const round = (value: number | null, digits: number) =>
  finite(value) ? Math.round(value * 10 ** digits) / 10 ** digits : null

/** 盘中板块榜（数据集 cn.boardIntradayRank 的行）：最后一份快照的读数加派生量，按涨跌幅名次排。 */
export function rankRows(snapshots: readonly BoardSnapshot[]): DatasetRow[] {
  if (snapshots.length === 0) return []
  const lastIndex = snapshots.length - 1
  const last = snapshots[lastIndex]!
  const back = referenceIndex(snapshots, lastIndex)
  const prev = back === null ? null : snapshots[back]!
  const ranks = ranksOf(last.rows)
  const prevRanks = prev ? ranksOf(prev.rows) : new Map<string, number>()
  const prevChange = new Map(prev?.rows.map((row) => [row.code, row.changePercent]) ?? [])
  const window = prev ? tradingMinute(last.time) - tradingMinute(prev.time) : null
  const changes = normalize(last.rows.map((row) => row.changePercent))
  const flows = normalize(last.rows.map((row) => row.netInflow))
  const rows = last.rows.map((row, index): DatasetRow => {
    const rank = ranks.get(row.code) ?? null
    const rankPrev = prevRanks.get(row.code) ?? null
    const before = prevChange.get(row.code)
    const change = changes[index] ?? null
    const flow = flows[index] ?? null
    const score = finite(change) ? (finite(flow) ? 0.5 * change + 0.5 * flow : change) : null
    return {
      rank,
      code: row.code,
      name: row.name,
      changePercent: row.changePercent,
      netInflow: row.netInflow,
      turnover: row.turnover,
      activity: activityOf(snapshots, row.code),
      rankPrev,
      rankChange: rank !== null && rankPrev !== null ? rankPrev - rank : null,
      window,
      momentum:
        finite(row.changePercent) && finite(before ?? null) ? round(row.changePercent - (before as number), 4) : null,
      score: round(score, 2),
    }
  })
  return [...rows].sort((a, b) => (a.rank as number) - (b.rank as number))
}

export type LineOptions = { by: CnBoardIntradayBy; limit: number; pin?: string }

/**
 * 板块盘中曲线（数据集 cn.boardIntraday 的行）：按每个板块最后一次出现时的读数选板块（by 的那个量为正的里最大的 limit 个是 top 组、
 * 为负的里最小的 limit 个是 bottom 组；一边不足 limit 个就少画），pin 点名的板块不在两组里就另画一条（pinned）。每个选中的板块一分钟一行，缺的分钟没有行。
 */
export function lineRows(snapshots: readonly BoardSnapshot[], options: LineOptions): DatasetRow[] {
  if (snapshots.length === 0) return []
  // 按每个板块最后一次出现时的读数选：最后一分钟恰好缺了它（中途断了、那一分钟是脏点）也不让整条线消失。
  const latest = new Map<string, BoardReading>()
  for (const snapshot of snapshots) for (const row of snapshot.rows) latest.set(row.code, row)
  const metric = metricOf(options.by)
  const order = ordered(
    [...latest.values()].filter((row) => finite(metric(row))),
    metric,
  )
  // 流入组只收净流入（涨跌幅）为正的、流出组只收为负的：复盘吧的「流出前 10」不会混进流入的板块；
  // 某一边不足 limit 个就少画几条，不拿另一边的凑（2026-12-05 走查时看到 10-23 收盘有三个净流入为正的板块落进了流出组）。
  const valueOf = (code: string) => metric(latest.get(code)!) as number
  const top = order.filter((code) => valueOf(code) > 0).slice(0, options.limit)
  const bottom = [...order]
    .reverse()
    .filter((code) => valueOf(code) < 0)
    .slice(0, options.limit)
  const groups = new Map<string, CnBoardIntradayGroup>()
  for (const code of top) groups.set(code, 'top')
  for (const code of bottom) groups.set(code, 'bottom')
  const pin = options.pin?.trim()
  let pinnedCode: string | null = null
  if (pin) {
    // 点名的板块按名字找（联动组里写的是名字），当天哪一份快照里有它都算。
    const found = [...latest.values()].find((row) => row.name === pin || row.code === pin)
    if (found) {
      pinnedCode = found.code
      if (!groups.has(found.code)) groups.set(found.code, 'pinned')
    }
  }
  const rank = new Map(snapshots.map((snapshot) => [snapshot.time, ranksOf(snapshot.rows, options.by)]))
  const sequence = [...top, ...bottom, ...[...groups].filter(([, group]) => group === 'pinned').map(([code]) => code)]
  return sequence.flatMap((code) =>
    snapshots.flatMap((snapshot): DatasetRow[] => {
      const row = snapshot.rows.find((item) => item.code === code)
      if (!row) return []
      return [
        {
          code,
          name: row.name,
          group: groups.get(code)!,
          time: snapshot.time,
          clock: clockOf(snapshot.time),
          changePercent: row.changePercent,
          netInflow: row.netInflow,
          rank: rank.get(snapshot.time)?.get(code) ?? null,
          pinned: code === pinnedCode,
          availableAt: snapshot.capturedAt,
        },
      ]
    }),
  )
}

/** 领涨接力默认看近几个交易分钟。依据：TSP 的 _ACTIVITY_WINDOW_MIN = 30（「近 30 分钟」是它看盘中活跃的口径）。 */
export const RELAY_WINDOW_MIN = 30
/** 默认至少给几个板块。依据：一格 14 行高的面板放得下约 16 条带子，推导。 */
export const RELAY_LIMIT = 16

type Lane = {
  last: BoardReading
  minutes: number
  /** 近 minutes 分钟的涨幅当天冲到过多高：补位时按它排。 */
  peak: number
  leads: [from: number, to: number][]
  trail: [m: number, change: number, gain: number | null][]
}

/** 领涨接力（数据集 cn.boardRelay 的行）：口径见 wire/cn/board-intraday.ts 的 CN_BOARD_RELAY。 */
export function relayRows(
  snapshots: readonly BoardSnapshot[],
  { minutes, limit }: { minutes: number; limit: number },
): DatasetRow[] {
  const lanes = new Map<string, Lane>()
  /** 上一份快照谁在领（没人领是空串）、那是第几分钟。 */
  let leader = { code: '', m: 0 }
  for (const [index, snapshot] of snapshots.entries()) {
    const m = tradingMinute(snapshot.time)
    const back = referenceIndex(snapshots, index, minutes)
    const then = back === null ? null : snapshots[back]!
    const base =
      then && m - tradingMinute(then.time) <= minutes + SNAPSHOT_SLACK_MIN
        ? new Map(then.rows.map((row) => [row.code, row.changePercent]))
        : null
    let top: { code: string; gain: number } | null = null
    for (const row of snapshot.rows) {
      const change = row.changePercent
      if (!finite(change)) continue
      const before = base?.get(row.code) ?? null
      const gain = finite(before) ? change - before : null
      let lane = lanes.get(row.code)
      if (!lane) lanes.set(row.code, (lane = { last: row, minutes: 0, peak: 0, leads: [], trail: [] }))
      lane.last = row
      lane.trail.push([m, round(change, 2)!, round(gain, 2)])
      if (gain === null) continue
      lane.peak = Math.max(lane.peak, gain)
      if (gain > 0 && (!top || gain > top.gain || (gain === top.gain && row.code < top.code)))
        top = { code: row.code, gain }
    }
    if (top) {
      const lane = lanes.get(top.code)!
      lane.minutes += 1
      const open = lane.leads.at(-1)
      if (open && leader.code === top.code && m - leader.m <= SNAPSHOT_SLACK_MIN) open[1] = m
      else lane.leads.push([m, m])
    }
    leader = { code: top?.code ?? '', m }
  }
  const all = [...lanes].map(([code, lane]) => ({ code, ...lane }))
  const led = all
    .filter((lane) => lane.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || (a.code < b.code ? -1 : 1))
    .slice(0, CN_BOARD_RELAY_MAX_LIMIT)
    .sort((a, b) => a.leads[0]![0] - b.leads[0]![0])
  const rest = all
    .filter((lane) => lane.minutes === 0)
    .sort((a, b) => b.peak - a.peak || (a.code < b.code ? -1 : 1))
    .slice(0, Math.max(0, limit - led.length))
  return [...led, ...rest].map((lane) => ({
    code: lane.code,
    name: lane.last.name,
    leadMinutes: lane.minutes,
    changePercent: lane.last.changePercent,
    netInflow: lane.last.netInflow,
    leads: JSON.stringify(lane.leads),
    trail: JSON.stringify(lane.trail),
  }))
}

/** 资金流水（数据集 cn.boardFlowTrail 的行）：口径见 wire/cn/board-intraday.ts 的 CN_BOARD_FLOW_TRAIL。 */
export function flowTrailRows(snapshots: readonly BoardSnapshot[]): DatasetRow[] {
  const boards = new Map<string, { last: BoardReading; trail: [m: number, net: number, change: number][] }>()
  for (const snapshot of snapshots) {
    const m = tradingMinute(snapshot.time)
    for (const row of snapshot.rows) {
      if (!finite(row.netInflow)) continue
      let board = boards.get(row.code)
      if (!board) boards.set(row.code, (board = { last: row, trail: [] }))
      board.last = row
      board.trail.push([m, Math.round(row.netInflow / 10_000), round(row.changePercent, 2)!])
    }
  }
  return [...boards]
    .sort(([a, x], [b, y]) => y.last.netInflow! - x.last.netInflow! || (a < b ? -1 : 1))
    .map(([code, { last, trail }]) => ({
      code,
      name: last.name,
      changePercent: last.changePercent,
      netInflow: last.netInflow,
      trail: JSON.stringify(trail),
    }))
}

/** 这一天开盘以来该有几分钟（09:30 那一点算一分钟，11:30 与 13:00 各一点，同 cn.intraday 的 242 点）。 */
export function expectedMinutes(until: number): number {
  const m = tradingMinute(until)
  if (m < 0) return 0
  // 09:30..11:30 是 121 点，13:00..15:00 是 121 点。
  const local = new Date(until + BEIJING)
  const wall = local.getUTCHours() * 60 + local.getUTCMinutes()
  if (wall < 13 * 60) return Math.min(121, Math.floor(m) + 1)
  return 121 + Math.min(121, Math.floor(m) - 120 + 1)
}

/**
 * 五个数据集共用的出表：快照先清理（cleanSnapshots），再按数据集算行。asOf 是最后一分钟、availableAt 是它存下的时刻（决策记录 0030）；
 * until 是这一天该存到哪一刻（今天是此刻、往日是 15:00），少存的分钟写进 source.incomplete，不静默。
 */
export function boardIntradayTable(
  dataset: string,
  params: { by?: CnBoardIntradayBy; limit?: number; pin?: string; minutes?: number },
  day: { snapshots: readonly BoardSnapshot[]; provider: string; until: number },
): { table: DatasetTable; dropped: number } {
  const { snapshots, dropped } = cleanSnapshots(day.snapshots)
  const last = snapshots.at(-1)
  if (!last) throw new Error('boardIntradayTable: no snapshots')
  const rows =
    dataset === 'cn.boardRotation'
      ? rotationRows(snapshots)
      : dataset === 'cn.boardIntradayRank'
        ? rankRows(snapshots)
        : dataset === 'cn.boardRelay'
          ? relayRows(snapshots, { minutes: params.minutes ?? RELAY_WINDOW_MIN, limit: params.limit ?? RELAY_LIMIT })
          : dataset === 'cn.boardFlowTrail'
            ? flowTrailRows(snapshots)
            : lineRows(snapshots, { by: params.by ?? 'flow', limit: params.limit ?? 10, pin: params.pin })
  const missing = expectedMinutes(Math.min(day.until, last.time)) - snapshots.length
  const lateEnd = tradingMinute(day.until) - tradingMinute(last.time)
  // 原因写在 new Error 里（决策记录 0034 只放行这里的中文，同 service 的 changes.ts）。
  const notes = [
    ...(missing > 0 ? [new Error(`${clockOf(last.time)} 之前缺 ${missing} 分钟的快照`).message] : []),
    ...(lateEnd > 1 ? [new Error(`${clockOf(last.time)} 之后没有快照`).message] : []),
  ]
  const table: DatasetTable = {
    dataset,
    asOf: last.time,
    availableAt: last.capturedAt,
    source: {
      provider: day.provider,
      fallback: false,
      ...(notes.length > 0 ? { incomplete: notes.join('; ') } : {}),
    },
    rows,
  }
  return { table, dropped }
}

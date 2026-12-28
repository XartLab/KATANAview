// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow } from './wire/dataset.ts'

// 复盘总结的四个时段（#2977，复盘吧 Z40）：一个指数一天的分钟线 → 开盘、上午、下午、尾盘四段的读数与形态词，加全天一句话的两个词。
// 复盘吧（84x.cn）闭源，只借口径：一句话总结 + 四段文字（2026-11-12 读 84x.cn 复盘页，见 src/analysis/board.ts 注释）；它四段只有字、没有数。
// 分时口径（昨收基线、午休拼接）参考 TSP（shy3130/tick-stock-panel@2fcd3971，MIT，2026-12-22 读
// frontend/src/components/stock-table/MiniIntraday.tsx 与 frontend/src/lib/intraday-chart.ts）：涨跌按昨收算、11:30 与 13:00 首尾相接、不画午休。
// 只借口径，按我们的数据（cn.intraday，market wire/cn/intraday.ts）重写，没有搬代码。
//
// 口径（金样例的 Python 参考实现 packages/market/scripts/cn_recap_periods_reference.py 照同一份口径另写，逐位对上）：
// - 一天 242 个分钟点，同 cn.intraday：09:30 是开盘集合竞价那一点（价是开盘价，累计成交额是竞价成交额），09:30–11:30、13:00–15:00 各含两头。
// - 四段与起点：开盘 09:30–10:00 从 09:30 那一点（开盘价）起；上午 10:00–11:30 从 10:00 起；下午 13:00–14:30 从上午最后一点 11:30 起
//   （午休不算、不画，13:00 那一分钟的涨跌算进下午）；尾盘 14:30–15:00 从 14:30 起。这样四段涨跌加起来正好是收盘减开盘。
// - 段涨跌 = 段尾涨跌幅 − 段首涨跌幅（都相对昨收，单位百分点）；段尾另给它自己的涨跌幅（相对昨收）。
// - 振幅 = 段内最高涨跌幅 − 最低涨跌幅，即（最高 − 最低）/ 昨收，同 A 股行情软件「振幅」的口径，只是取段内的点（含起点）。
// - 成交额 = 段尾的累计成交额 − 段首的累计（开盘段从 0 起，含集合竞价）；占比 = 段成交额 / 全天（收盘了用 15:00 的累计，盘中用最新一点的）。
// - 缺的分钟不插值：段首缺就从段内第一个有的点起，段尾缺就到段内最后一个有的点止（起止时刻照实给出）；缺的分钟连成几段列出来。
//   成交额要两头的累计都在才算（段界缺了，那几分钟的成交分不清属于哪一段，宁可不给）；收盘了却没有 15:00 那一点，全天不给占比也不给收盘。
// - 没收盘时，还没到的段是 pending（不是缺）；最新一点落在段里的是 live（进行中，照算到现在为止的读数）。
// 纯函数，不带时钟、不带界面文字（形态与状态给编号，由应用翻）；输出不取整，界面自己按位数写。

/** 涨跌幅的「几乎没动」门槛（百分点）：段振幅低于它算窄幅震荡；开盘缺口、收盘相对开盘在它以内算「平」。
 * 待定（#2979 校准）：0.1 个百分点是初值。2026-12-22 实拉腾讯分时（上证、深成、创业板 12-16 至 12-21 共 12 个交易日）看，
 * 三个指数尾盘 30 分钟的振幅在 0.07–0.44 之间，开盘缺口的绝对值在 0.15–1.32 之间，0.1 刚好把上证 12-21 尾盘（0.07）这种几乎不动的段筛出来。 */
export const RECAP_FLOOR = 0.1

/** 窄幅的相对门槛：段振幅低于「全天振幅 × √(段长 / 240) × 这个数」算窄幅震荡。
 * √(段长 / 240) 是推导：价格按随机游走走，一段时间里的期望极差跟时长的平方根成正比，所以 30 分钟的段「该有」全天振幅的 √(30/240) ≈ 0.35，
 * 90 分钟的段约 0.61；系数 0.5（不到该有的一半算窄）是待定的初值（#2979 校准）。 */
export const RECAP_NARROW = 0.5

/** 单边的门槛：段净变动（尾 − 首）不少于段振幅的这么多算单边。推导：振幅 = 上影 + 实体 + 下影，实体不少于一半就是净变动不少于来回摆动之和，
 * 「走的主要是一个方向」。 */
export const RECAP_BODY = 0.5

const DAY_MINUTES = 240

export type RecapPeriodId = 'open' | 'morning' | 'afternoon' | 'close'
export type RecapPeriodState = 'done' | 'live' | 'pending' | 'missing'
/** 形态：单边上行、单边下行、冲高回落、探底回升、窄幅震荡。 */
export type RecapShape = 'up' | 'down' | 'spikeFade' | 'dipRecover' | 'narrow'

/** 喂进来的一个分钟点（cn.intraday 的一行取这几列）。 */
export type RecapPoint = {
  clock: string
  price: number | null
  changePercent: number | null
  cumAmount: number | null
}

/** 读数里的一个点：时刻、相对昨收的涨跌幅、价（上游没给价是 null）。 */
export type RecapMark = { clock: string; changePercent: number; price: number | null }

export type RecapGap = { from: string; to: string; count: number }

export type RecapPeriod = {
  id: RecapPeriodId
  /** 名义的起止（界面写「09:30–10:00」）。 */
  from: string
  to: string
  state: RecapPeriodState
  /** 到现在为止这一段该有几分钟、实际有几分钟（不含起点那一点，它属于上一段）。 */
  expected: number
  present: number
  gaps: RecapGap[]
  start: RecapMark | null
  end: RecapMark | null
  high: RecapMark | null
  low: RecapMark | null
  /** 段涨跌（百分点，段尾 − 段首）。 */
  change: number | null
  /** 段振幅（百分点）。 */
  amplitude: number | null
  /** 段成交额（元）与占全天的比（0–1）。 */
  amount: number | null
  share: number | null
  shape: RecapShape | null
}

export type RecapGapKind = 'high' | 'flat' | 'low'
/** 收盘相对开盘：高走、低走、震荡；still 是全天一个价（一字）。 */
export type RecapDriftKind = 'up' | 'down' | 'range' | 'still'

export type DayRecap = {
  closed: boolean
  /** 09:30 那一点（开盘价）。 */
  open: RecapMark | null
  /** 收盘了是 15:00 那一点，盘中是最新一点。 */
  close: RecapMark | null
  high: RecapMark | null
  low: RecapMark | null
  /** 开盘缺口（百分点，开盘相对昨收）。 */
  gap: number | null
  /** 收盘（或最新）相对开盘（百分点）。 */
  drift: number | null
  amplitude: number | null
  /** 全天（或到现在）的累计成交额。 */
  total: number | null
  /** 一句话的两个词：高开 / 平开 / 低开 + 高走 / 低走 / 震荡 / 一字。 */
  phrase: { gap: RecapGapKind; drift: RecapDriftKind } | null
  periods: RecapPeriod[]
}

const clocksBetween = (start: string, end: string): string[] => {
  let h = Number(start.slice(0, 2))
  let m = Number(start.slice(3))
  const out: string[] = []
  for (;;) {
    const clock = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
    out.push(clock)
    if (clock === end) return out
    m += 1
    if (m === 60) {
      h += 1
      m = 0
    }
  }
}

/** 一天的 242 个分钟（时段次序）。 */
export const RECAP_SESSION: readonly string[] = [...clocksBetween('09:30', '11:30'), ...clocksBetween('13:00', '15:00')]
const ORDER = new Map(RECAP_SESSION.map((clock, i) => [clock, i]))

type PeriodDef = { id: RecapPeriodId; from: string; to: string; ref: string | null; own: string[]; minutes: number }

const PERIODS: readonly PeriodDef[] = [
  { id: 'open', from: '09:30', to: '10:00', ref: null, own: clocksBetween('09:30', '10:00'), minutes: 30 },
  { id: 'morning', from: '10:00', to: '11:30', ref: '10:00', own: clocksBetween('10:01', '11:30'), minutes: 90 },
  { id: 'afternoon', from: '13:00', to: '14:30', ref: '11:30', own: clocksBetween('13:00', '14:30'), minutes: 90 },
  { id: 'close', from: '14:30', to: '15:00', ref: '14:30', own: clocksBetween('14:31', '15:00'), minutes: 30 },
]

/** 四段名义上的自己的分钟（不含起点），给界面画分钟明细时对齐用。 */
export const recapPeriodClocks = (id: RecapPeriodId): readonly string[] => PERIODS.find((p) => p.id === id)!.own
/** 这一段起点那一点的时刻（开盘段没有，是 null）。 */
export const recapPeriodBase = (id: RecapPeriodId): string | null => PERIODS.find((p) => p.id === id)!.ref

const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

type Valid = RecapPoint & { changePercent: number }

const mark = (point: Valid): RecapMark => ({
  clock: point.clock,
  changePercent: point.changePercent,
  price: isNum(point.price) ? point.price : null,
})

const cumOf = (point: Valid | undefined): number | null =>
  point !== undefined && isNum(point.cumAmount) ? point.cumAmount : null

/** 最高、最低（相同取先出现的）。 */
function extremes(path: readonly Valid[]): [Valid, Valid] {
  let high = path[0]
  let low = path[0]
  for (const point of path.slice(1)) {
    if (point.changePercent > high.changePercent) high = point
    if (point.changePercent < low.changePercent) low = point
  }
  return [high, low]
}

function runs(clocks: readonly string[]): RecapGap[] {
  const out: RecapGap[] = []
  for (const clock of clocks) {
    const last = out.at(-1)
    if (last && ORDER.get(clock)! === ORDER.get(last.to)! + 1) {
      last.to = clock
      last.count += 1
    } else out.push({ from: clock, to: clock, count: 1 })
  }
  return out
}

function shapeOf(path: readonly Valid[], minutes: number, dayAmplitude: number): RecapShape {
  const first = path[0].changePercent
  const last = path.at(-1)!.changePercent
  const [high, low] = extremes(path)
  const h = high.changePercent
  const l = low.changePercent
  const amplitude = h - l
  const relative = RECAP_NARROW * Math.sqrt(minutes / DAY_MINUTES) * dayAmplitude
  if (amplitude < RECAP_FLOOR || amplitude < relative) return 'narrow'
  if (last - first >= RECAP_BODY * amplitude) return 'up'
  if (first - last >= RECAP_BODY * amplitude) return 'down'
  const upper = h - Math.max(first, last)
  const lower = Math.min(first, last) - l
  if (upper > lower) return 'spikeFade'
  if (lower > upper) return 'dipRecover'
  // 上下影一样长：看最高最低谁先出现（先冲高后探底是冲高回落）。
  return ORDER.get(high.clock)! < ORDER.get(low.clock)! ? 'spikeFade' : 'dipRecover'
}

/**
 * 一天的四段读数。points 是这一天的分钟点（次序不论；同一时刻有几个取最后一个；时刻不在交易时段里、涨跌幅不是有限数的当缺）；
 * closed 是这一天收没收盘（调用方按时钟定，见 recapClosed）：收了盘，没有的点都算缺；没收盘，最新一点之后的不算缺。
 */
export function recapPeriods(points: readonly RecapPoint[], closed: boolean): DayRecap {
  const byClock = new Map<string, Valid>()
  for (const point of points)
    if (ORDER.has(point.clock) && isNum(point.changePercent)) byClock.set(point.clock, point as Valid)
  const present = [...byClock.keys()].sort((a, b) => ORDER.get(a)! - ORDER.get(b)!)
  const lastIndex = present.length > 0 ? ORDER.get(present.at(-1)!)! : -1

  const [dayHigh, dayLow] = present.length > 0 ? extremes(present.map((clock) => byClock.get(clock)!)) : [null, null]
  const dayAmplitude = dayHigh && dayLow ? dayHigh.changePercent - dayLow.changePercent : null

  const endPoint = closed ? byClock.get('15:00') : present.length > 0 ? byClock.get(present.at(-1)!) : undefined
  const total = cumOf(endPoint)

  const periods = PERIODS.map((def): RecapPeriod => {
    const expected = def.own.filter((clock) => closed || ORDER.get(clock)! <= lastIndex)
    const mine = def.own.flatMap((clock) => {
      const point = byClock.get(clock)
      return point ? [point] : []
    })
    const missing = expected.filter((clock) => !byClock.has(clock))
    const state: RecapPeriodState =
      expected.length === 0
        ? 'pending'
        : mine.length === 0
          ? 'missing'
          : !closed && lastIndex < ORDER.get(def.own.at(-1)!)!
            ? 'live'
            : 'done'
    const reading: RecapPeriod = {
      id: def.id,
      from: def.from,
      to: def.to,
      state,
      expected: expected.length,
      present: mine.length,
      gaps: runs(missing),
      start: null,
      end: null,
      high: null,
      low: null,
      change: null,
      amplitude: null,
      amount: null,
      share: null,
      shape: null,
    }
    if (mine.length === 0) return reading
    const refPoint = def.ref === null ? undefined : byClock.get(def.ref)
    const path = refPoint ? [refPoint, ...mine] : mine
    const [high, low] = extremes(path)
    const tail = path.at(-1)!
    reading.start = mark(path[0])
    reading.end = mark(tail)
    reading.high = mark(high)
    reading.low = mark(low)
    reading.change = tail.changePercent - path[0].changePercent
    reading.amplitude = high.changePercent - low.changePercent
    reading.shape = shapeOf(path, def.minutes, dayAmplitude!)
    const startCum = def.ref === null ? 0 : cumOf(refPoint)
    const endCum = tail.clock === def.own.at(-1) || state === 'live' ? cumOf(tail) : null
    if (startCum !== null && endCum !== null) {
      reading.amount = endCum - startCum
      if (total !== null && total > 0) reading.share = reading.amount / total
    }
    return reading
  })

  const openPoint = byClock.get('09:30')
  const gap = openPoint ? openPoint.changePercent : null
  const drift = openPoint && endPoint ? endPoint.changePercent - openPoint.changePercent : null
  let phrase: DayRecap['phrase'] = null
  if (gap !== null && drift !== null) {
    const gapKind: RecapGapKind = gap >= RECAP_FLOOR ? 'high' : gap <= -RECAP_FLOOR ? 'low' : 'flat'
    const driftKind: RecapDriftKind =
      dayAmplitude === 0 ? 'still' : drift >= RECAP_FLOOR ? 'up' : drift <= -RECAP_FLOOR ? 'down' : 'range'
    phrase = { gap: gapKind, drift: driftKind }
  }
  return {
    closed,
    open: openPoint ? mark(openPoint) : null,
    close: endPoint ? mark(endPoint) : null,
    high: dayHigh ? mark(dayHigh) : null,
    low: dayLow ? mark(dayLow) : null,
    gap,
    drift,
    amplitude: dayAmplitude,
    total,
    phrase,
    periods,
  }
}

const BEIJING = 8 * 3_600_000

/** 北京时间的日子（YYYY-MM-DD）。 */
const beijingDate = (time: number): string => new Date(time + BEIJING).toISOString().slice(0, 10)

/** 这一天收没收盘：到了北京时间 15:00 就算收了（15:00 那一点是收盘价；之后的盘后固定价格交易 cn.intraday 不收）。 */
export const recapClosed = (date: string, now: number): boolean => now >= Date.parse(`${date}T15:00:00Z`) - BEIJING

/** cn.intraday 这张表是哪一天的（北京日子，行里最新的那天）；没有带时间的行是 null。 */
export function recapTableDate(rows: readonly DatasetRow[]): string | null {
  let latest: string | null = null
  for (const row of rows) {
    if (!isNum(row.time)) continue
    const date = beijingDate(row.time)
    if (latest === null || date > latest) latest = date
  }
  return latest
}

/** 一个指数的那一天：名字、日子（北京）、喂进去的分钟点（画迷你走势与分钟明细用）与四段读数。 */
export type IndexRecap = { symbol: string; name: string; date: string; points: RecapPoint[]; recap: DayRecap }

/**
 * cn.intraday 的行 → 每个要的指数一份四段读数（次序同 symbols；表里没有的指数不给）。一个指数的行该是同一天的；
 * 混了几天（上游出错）只取最新那一天的点。closedAt 给日子与「收没收盘」：recapClosed(日子, now)。
 */
export function recapIndexRows(
  rows: readonly DatasetRow[],
  symbols: readonly string[],
  closedAt: (date: string) => boolean,
): IndexRecap[] {
  return symbols.flatMap((symbol) => {
    const mine = rows.filter((row) => row.symbol === symbol && isNum(row.time) && typeof row.clock === 'string')
    if (mine.length === 0) return []
    const date = mine.map((row) => beijingDate(row.time as number)).reduce((a, b) => (b > a ? b : a))
    const day = mine.filter((row) => beijingDate(row.time as number) === date)
    const points = day.map((row) => ({
      clock: row.clock as string,
      price: isNum(row.price) ? row.price : null,
      changePercent: isNum(row.changePercent) ? row.changePercent : null,
      cumAmount: isNum(row.cumAmount) ? row.cumAmount : null,
    }))
    const name = day.find((row) => typeof row.name === 'string')?.name
    return [
      {
        symbol,
        name: typeof name === 'string' ? name : symbol,
        date,
        points,
        recap: recapPeriods(points, closedAt(date)),
      },
    ]
  })
}

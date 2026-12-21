// SPDX-License-Identifier: AGPL-3.0-only
// 全市场日线存档在内存里的样子（#2973）：交易日历先留好格子，存下一天只写那一列，不重读别的文件、不整份重摆。
// 整个服务只有一份，一直原地改，格子的内存从头到尾就是一次分好的那么多（5600 只 × 260 天 × 7 列约 82 MB）。
// - 读的人：writeDay、moveCalendar 都是一口气改完的（中间没有 await），所以任何时候看到的都是整数天，不会有写了一半的列。
//   但是 await 一下回来日历可能已经前移：拿到矩阵以后找下标、取数要在同一段同步代码里做完，不能把下标带过 await。
//   要在线程池里算的不直接读它，交给 data-engine 的 AshareTape，那边算到一半来了新的一天会另起一份。
// - 由它算出来的东西要记下来的，认 version（perVersion），不认对象：对象永远是同一个。
import type { DayFile } from './day-bars.ts'

const COLUMNS = ['open', 'high', 'low', 'close', 'prev', 'volume', 'amount'] as const

export type Series = {
  ref: string
  /** 存档里最晚那天的简称（显示用）。按交易日判 ST 等标记要用 nameAt：后来戴帽、改名不能改写往日（#2708 Codex P2，PIT）。 */
  name: string
  /** 简称的变动：从 at 那天（下标）起叫 name，按 at 从早到晚；第一项是这只票在存档里头一次出现那天。 */
  names: { at: number; name: string }[]
} & Record<(typeof COLUMNS)[number], Float64Array>

export type Matrix = {
  /** 交易日历（从早到晚）；存档里没有的日子也在，那天所有票都是 NaN。 */
  calendar: string[]
  /** 这个日历里哪些天存了档。 */
  stored: boolean[]
  /** 存档里出现过的票，按代码排。 */
  series: Series[]
  /** 板块基准指数（day-bars.ts 的 BENCHMARKS）：ref → 每天的收与昨收，没有是 NaN。 */
  indices: Map<string, { close: Float64Array; prev: Float64Array }>
  /** 改一次加一。 */
  version: number
  /** 每一天的格子最后是哪一版写的，没写过是 0：别处的副本（AshareTape）照它只补自己没有的那几天。 */
  written: number[]
}

/** 一天都没写的矩阵。 */
export const blankMatrix = (calendar: readonly string[]): Matrix => ({
  calendar: [...calendar],
  stored: calendar.map(() => false),
  series: [],
  indices: new Map(),
  version: 1,
  written: calendar.map(() => 0),
})

/** 写进一天；同一天再写是整天替换，新的里面没有的票就是那天没有。不在日历里的日子不写。 */
export function writeDay(matrix: Matrix, file: DayFile): void {
  const at = matrix.calendar.indexOf(file.date)
  if (at < 0) return
  const size = matrix.calendar.length
  const byRef = new Map(matrix.series.map((series) => [series.ref, series]))
  const added: Series[] = []
  const seen = new Set<string>()
  for (const [ref, name, ...values] of file.rows) {
    let series = byRef.get(ref)
    if (!series) {
      series = blankSeries(ref, size)
      byRef.set(ref, series)
      added.push(series)
    }
    seen.add(ref)
    rename(series, at, name)
    for (const [column, key] of COLUMNS.entries()) series[key][at] = values[column]!
  }
  if (matrix.stored[at])
    for (const series of matrix.series) {
      if (seen.has(series.ref)) continue
      rename(series, at, null)
      for (const key of COLUMNS) series[key][at] = Number.NaN
    }

  for (const days of matrix.indices.values()) days.close[at] = days.prev[at] = Number.NaN
  for (const [ref, close, prev] of file.indices ?? []) {
    let days = matrix.indices.get(ref)
    if (!days) matrix.indices.set(ref, (days = { close: blankColumn(size), prev: blankColumn(size) }))
    days.close[at] = close
    days.prev[at] = prev
  }

  if (added.length > 0) matrix.series = [...matrix.series, ...added].sort((a, b) => a.ref.localeCompare(b.ref))
  matrix.stored[at] = true
  matrix.version++
  matrix.written[at] = matrix.version
  dropEmpty(matrix)
}

/** 换日历（到了新交易日就是整体前移一格）：按日期把格子搬过去，掉出去的日子丢掉，新的日子空着。天数要跟原来一样。 */
export function moveCalendar(matrix: Matrix, calendar: readonly string[]): void {
  if (calendar.length === matrix.calendar.length && calendar.every((date, at) => date === matrix.calendar[at])) return
  const old = new Map(matrix.calendar.map((date, at) => [date, at]))
  const from = calendar.map((date) => old.get(date) ?? -1)
  const before = new Float64Array(calendar.length)
  const move = (column: Float64Array) => {
    before.set(column)
    for (const [at, was] of from.entries()) column[at] = was < 0 ? Number.NaN : before[was]!
  }
  for (const series of matrix.series) {
    setNames(
      series,
      from.map((was) => (was < 0 ? null : nameOn(series, was))),
    )
    for (const key of COLUMNS) move(series[key])
  }
  for (const days of matrix.indices.values()) {
    move(days.close)
    move(days.prev)
  }
  matrix.stored = from.map((was) => was >= 0 && matrix.stored[was]!)
  matrix.written = from.map((was) => (was < 0 ? 0 : matrix.written[was]!))
  matrix.calendar = [...calendar]
  matrix.version++
  dropEmpty(matrix)
}

/** 由矩阵算出来、要记着的东西：同一版只算一次，矩阵改过（version 变了）就重算，旧的不留。 */
export function perVersion<T>(make: (matrix: Matrix) => T): (matrix: Matrix) => T {
  const made = new WeakMap<Matrix, { version: number; value: T }>()
  return (matrix) => {
    let known = made.get(matrix)
    if (known?.version !== matrix.version) made.set(matrix, (known = { version: matrix.version, value: make(matrix) }))
    return known.value
  }
}

/** 这只票在 at 那天（下标）的简称：变动表里不晚于那天的最后一项；比头一次出现还早时用头一个。 */
export function nameAt(series: Series, at: number): string {
  let name = series.names[0]?.name ?? series.name
  for (const item of series.names) {
    if (item.at > at) break
    name = item.name
  }
  return name
}

const blankColumn = (size: number) => new Float64Array(size).fill(Number.NaN)

function blankSeries(ref: string, size: number): Series {
  const columns = Object.fromEntries(COLUMNS.map((key) => [key, blankColumn(size)])) as Pick<
    Series,
    (typeof COLUMNS)[number]
  >
  return { ref, name: '', names: [], ...columns }
}

/** at 那天的包里这只票叫什么；那天的包里没有它（或那天没存）是 null。 */
const nameOn = (series: Series, at: number) => (Number.isNaN(series.close[at]) ? null : nameAt(series, at))

/** at 那天改成叫 name（null 是那天没有它）。要在改那天的格子之前调：别的日子有没有它是看格子的。 */
function rename(series: Series, at: number, name: string | null): void {
  const [only, another] = series.names
  // 绝大多数票从头到尾一个名字：不逐天对。
  if (name !== null && only?.name === name && !another) only.at = Math.min(only.at, at)
  else
    setNames(
      series,
      Array.from(series.close, (_, day) => (day === at ? name : nameOn(series, day))),
    )
}

/** 由每天的简称（没有它的日子是 null）摆出变动表。 */
function setNames(series: Series, daily: readonly (string | null)[]): void {
  series.names = []
  for (const [at, name] of daily.entries())
    if (name !== null && series.names.at(-1)?.name !== name) series.names.push({ at, name })
  series.name = series.names.at(-1)?.name ?? series.name
}

/** 一天都不剩的票与指数（退市久了、重取以后没有了）不留。 */
function dropEmpty(matrix: Matrix): void {
  if (matrix.series.some((series) => series.names.length === 0))
    matrix.series = matrix.series.filter((series) => series.names.length > 0)
  for (const [ref, days] of matrix.indices)
    if (days.close.every((value) => Number.isNaN(value))) matrix.indices.delete(ref)
}

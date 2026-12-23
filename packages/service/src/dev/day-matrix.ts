// SPDX-License-Identifier: AGPL-3.0-only
// 测试用：由几天的存档文件摆矩阵。matrixOf 走产品的写法（一天一天写）；rebuiltMatrix 是 #2973 以前产品里的整份重摆，留在这里当对照的答案。
import type { DayFile } from '../exchanges/ashare/day-bars.ts'
import { blankMatrix, writeDay, type Matrix, type Series } from '../exchanges/ashare/day-matrix.ts'

export function matrixOf(calendar: readonly string[], files: readonly DayFile[]): Matrix {
  const matrix = blankMatrix(calendar)
  for (const file of files) writeDay(matrix, file)
  return matrix
}

export function rebuiltMatrix(
  calendar: readonly string[],
  files: readonly DayFile[],
): Omit<Matrix, 'version' | 'written'> {
  const index = new Map(calendar.map((date, at) => [date, at]))
  const byRef = new Map<string, Series>()
  const indices: Matrix['indices'] = new Map()
  const stored = calendar.map(() => false)
  const blank = () => new Float64Array(calendar.length).fill(Number.NaN)
  // 按日期从早到晚读：简称的变动表要按时间接得上。
  for (const file of [...files].sort((a, b) => a.date.localeCompare(b.date))) {
    const at = index.get(file.date)
    if (at === undefined) continue
    stored[at] = true
    for (const [ref, close, prev] of file.indices ?? []) {
      let days = indices.get(ref)
      if (!days) indices.set(ref, (days = { close: blank(), prev: blank() }))
      days.close[at] = close
      days.prev[at] = prev
    }
    for (const [ref, name, open, high, low, close, prev, volume, amount] of file.rows) {
      let series = byRef.get(ref)
      if (!series) {
        series = {
          ref,
          name,
          names: [],
          open: blank(),
          high: blank(),
          low: blank(),
          close: blank(),
          prev: blank(),
          volume: blank(),
          amount: blank(),
        }
        byRef.set(ref, series)
      }
      series.name = name
      if (series.names.at(-1)?.name !== name) series.names.push({ at, name })
      series.open[at] = open
      series.high[at] = high
      series.low[at] = low
      series.close[at] = close
      series.prev[at] = prev
      series.volume[at] = volume
      series.amount[at] = amount
    }
  }
  return {
    calendar: [...calendar],
    stored,
    series: [...byRef.values()].sort((a, b) => a.ref.localeCompare(b.ref)),
    indices,
  }
}

/** 序号定死的伪随机数（mulberry32），0 到 1。 */
export function seeded(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 打乱（Fisher–Yates）。 */
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items]
  for (let at = out.length - 1; at > 0; at--) {
    const other = Math.floor(random() * (at + 1))
    ;[out[at], out[other]] = [out[other]!, out[at]!]
  }
  return out
}

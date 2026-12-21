// SPDX-License-Identifier: AGPL-3.0-only
// 日线矩阵一天一天写（#2973）：每写一天都跟整份重摆（dev/day-matrix.ts 的 rebuiltMatrix，改之前产品里的做法）逐格比。
import { describe, expect, it } from 'vite-plus/test'
import { rebuiltMatrix, seeded, shuffled } from '../../dev/day-matrix.ts'
import { BENCHMARKS, wantedDays, type DayFile, type DayRow, type IndexRow } from './day-bars.ts'
import { blankMatrix, moveCalendar, perVersion, writeDay, type Matrix } from './day-matrix.ts'

const DAYS = 45
const calendar = wantedDays('2026-12-21', DAYS).reverse()

/** 一段造的市场：除权、停牌、中途上市、中途退市、改名又改回来、缺一天的票都有；早先的文件没有指数，后来的有的缺一只。 */
function market(dates: readonly string[], random: () => number): DayFile[] {
  const cent = (value: number) => Math.round(value * 100) / 100
  const closes = Array.from({ length: 24 }, () => 5 + random() * 50)
  const spans = closes.map((_, stock) => [
    stock % 4 === 1 ? Math.floor(random() * dates.length) : 0,
    stock % 4 === 2 ? 1 + Math.floor(random() * dates.length) : dates.length,
  ])
  return dates.map((date, at) => {
    const rows = closes.flatMap((last, stock): DayRow[] => {
      const [from, until] = spans[stock]!
      if (at < from! || at >= until! || random() < 0.03) return []
      const prev = cent(random() < 0.05 ? last * 0.95 : last)
      const name = stock % 3 === 0 && random() < 0.2 ? `ST${stock}` : `股${stock}`
      const ref = `${String(600000 + ((stock * 7) % 24))}.XSHG`
      if (random() < 0.05) return [[ref, name, 0, 0, 0, prev, prev, 0, 0]]
      const close = cent(prev * (0.9 + random() * 0.2))
      closes[stock] = close
      return [[ref, name, prev, Math.max(prev, close), Math.min(prev, close), close, prev, 100 + at, 1e6 + stock]]
    })
    const indices = Object.values(BENCHMARKS).flatMap((ref, index): IndexRow[] =>
      random() < 0.2 ? [] : [[ref, 1000 + index + at, 999 + index + at]],
    )
    return at % 5 === 0 ? { date, rows } : { date, rows, indices }
  })
}

/** 每一格、每段简称、指数、哪天存了，都跟整份重摆一样（NaN 对 NaN 算一样）。 */
function expectSame(matrix: Matrix, files: readonly DayFile[], when: string) {
  const { version: _version, written: _written, ...cells } = matrix
  const want = rebuiltMatrix(matrix.calendar, files)
  expect(cells.series.map((series) => series.ref)).toEqual(want.series.map((series) => series.ref))
  expect(cells, when).toEqual(want)
}

describe('一天一天写', () => {
  it.each([1, 2, 3, 4, 5, 6])('随机次序写进去，每一步都跟整份重摆逐格一样（第 %i 组）', (seed) => {
    const random = seeded(seed)
    const files = shuffled(market(calendar, random), random)
    const matrix = blankMatrix(calendar)
    for (const [count, file] of files.entries()) {
      writeDay(matrix, file)
      expectSame(matrix, files.slice(0, count + 1), `写到第 ${count + 1} 个：${file.date}`)
    }
  })

  it('同一天重取：整天替换，新包里没有的票那天就没有，只在那天出现过的票整个没了', () => {
    const random = seeded(11)
    const files = market(calendar, random)
    const matrix = blankMatrix(calendar)
    const only: DayRow = ['300999.XSHE', '一日游', 1, 1, 1, 1, 1, 1, 1]
    files[20] = { ...files[20]!, rows: [...files[20]!.rows, only] }
    for (const file of files) writeDay(matrix, file)
    expect(matrix.series.some((series) => series.ref === only[0])).toBe(true)
    // 重取的那一份：换一组票、换一批名字，指数也不一样。
    for (const [at, other] of [20, 0, DAYS - 1].entries()) {
      files[other] = { ...market(calendar, seeded(100 + at))[other]!, indices: [[BENCHMARKS.SH, 7 + at, 6]] }
      writeDay(matrix, files[other])
      expectSame(matrix, files, `重写 ${calendar[other]}`)
    }
    expect(matrix.series.some((series) => series.ref === only[0])).toBe(false)
  })

  it('到了新交易日日历前移：格子按日期搬过去，掉出去的日子连同只在那几天有的票一起没了；之后照写', () => {
    const long = wantedDays('2027-02-26', DAYS + 45).reverse()
    const files = market(long, seeded(21))
    const matrix = blankMatrix(long.slice(0, DAYS))
    const kept = files.filter((file) => file.date !== long[30]).slice(0, DAYS - 1)
    for (const file of kept) writeDay(matrix, file)
    const before = matrix.series.length
    // 前移一天、三天、隔了很久没开（几乎整个换掉）；最后时钟拨回去两天：掉出去过的日子空着，等重写。
    let gone = 0
    for (const start of [1, 4, 40, 38]) {
      moveCalendar(matrix, long.slice(start, start + DAYS))
      gone = Math.max(gone, start)
      expect(matrix.calendar).toEqual(long.slice(start, start + DAYS))
      expectSame(
        matrix,
        kept.filter((file) => file.date >= long[gone]!),
        `从第 ${start} 天起`,
      )
    }
    expect(matrix.series.length).toBeLessThan(before)
    for (const file of files) writeDay(matrix, file)
    expectSame(matrix, files, '不在日历里的日子不写，其余照写')
  })

  it('没变的日历不算改；写一天、移一次各换一个版本，perVersion 记着的东西跟着重算', () => {
    const files = market(calendar, seeded(31))
    const matrix = blankMatrix(calendar)
    let made = 0
    const count = perVersion(({ stored }) => (made++, stored.filter(Boolean).length))
    expect([count(matrix), count(matrix), made]).toEqual([0, 0, 1])
    writeDay(matrix, files[3]!)
    expect([count(matrix), count(matrix), made]).toEqual([1, 1, 2])
    moveCalendar(matrix, calendar)
    expect([count(matrix), made]).toEqual([1, 2])
    moveCalendar(matrix, wantedDays('2026-12-22', DAYS).reverse())
    expect([count(matrix), made]).toEqual([1, 3])
    writeDay(matrix, { date: '2020-01-02', rows: [] })
    expect([count(matrix), made]).toEqual([1, 3])
  })
})

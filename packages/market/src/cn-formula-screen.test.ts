// SPDX-License-Identifier: AGPL-3.0-only
// 选股公式对全市场（#2733）：命中表与命中数是同一份纯函数逐只跑出来的；存档缺一天只用那天之后的日线；回放日的结果跟截断再算一样；
// 新命中只认前一天判了、没命中的；范围 filtered 排除 ST 与北交所。
import { describe, expect, it } from 'vite-plus/test'
import {
  cnFormulaScreen,
  parseCnFormulaSettings,
  type CnFormulaArchive,
  type CnFormulaStock,
} from './cn-formula-screen'
import { cnFormulaScan, type CnFormulaBar } from './cn-formulas'
import vectors from './cn-formulas.vectors.json'

type Row = [string, number, number, number, number, number, number, number | null, number | null]
const source = (vectors as unknown as { name: string; bars: Row[] }[]).filter((item) =>
  item.name.startsWith('随机游走'),
)
const calendar = source[0].bars.map((row) => row[0])

function stockOf(rows: readonly Row[], ref: string, name: string, board: string | null): CnFormulaStock {
  const column = (at: number) => Float64Array.from(rows, (row) => row[at] as number)
  return {
    ref,
    name,
    board,
    open: column(1),
    high: column(2),
    low: column(3),
    close: column(4),
    prev: column(5),
    volume: column(6),
    limitsOf: (at) => (rows[at][7] === null ? null : { up: rows[at][7]!, down: rows[at][8]! }),
  }
}
const barsOf = (rows: readonly Row[]): CnFormulaBar[] =>
  rows.map(([date, open, high, low, close, prevClose, volume, limitUp, limitDown]) => ({
    date,
    open,
    high,
    low,
    close,
    prevClose,
    volume,
    limitUp,
    limitDown,
  }))

const archive = (stored = calendar.map(() => true)): CnFormulaArchive => ({
  calendar,
  stored,
  stocks: source.map((item, at) => stockOf(item.bars, `60000${at}.XSHG`, `S${at}`, 'main')),
})

describe('选股公式对全市场', () => {
  it('命中数等于逐只跑纯函数的命中只数；命中表里每只票的命中跟纯函数一致', () => {
    const end = calendar.length - 1
    const tables = cnFormulaScreen(archive(), { end })
    const results = source.map((item) => cnFormulaScan(barsOf(item.bars))[0].results)
    for (const row of tables.counts) {
      const expected = results.filter((list) => list.find((r) => r.id === row.formula)!.hit === true).length
      expect(row.hits, String(row.formula)).toBe(expected)
    }
    for (const row of tables.hits) {
      const at = Number(String(row.symbol).slice(5, 6))
      const hit = results[at].filter((r) => r.hit === true).map((r) => r.id)
      expect(row.hits).toBe(hit.join(','))
      expect(row.hitCount).toBe(hit.length)
      const detail = JSON.parse(String(row.detail)) as Record<string, unknown[][]>
      expect(Object.keys(detail)).toEqual(hit)
      for (const id of hit) expect(detail[id].every((condition) => condition[4] === true)).toBe(true)
    }
  })

  it('回放：截在第 k 天的结果，跟把存档截到第 k 天再算一样（走势也截在那天）', () => {
    const end = calendar.length - 6
    const whole = cnFormulaScreen(archive(), { end })
    const cut = cnFormulaScreen(
      {
        ...archive(),
        calendar: calendar.slice(0, end + 1),
        stored: calendar.slice(0, end + 1).map(() => true),
      },
      { end },
    )
    expect(whole).toEqual(cut)
    expect(whole.endDate).toBe(calendar[end])
  })

  it('存档缺一天：那天的命中数空着，那天以后只用之后的日线（60 日的公式判不了，命中数是 0 而不是拿缺口前的数顶）', () => {
    const end = calendar.length - 1
    const stored = calendar.map((_, at) => at !== end - 3)
    const tables = cnFormulaScreen(archive(stored), { end })
    for (const row of tables.counts) {
      const history = String(row.history).split(',')
      expect(history).toHaveLength(20)
      expect(history[16]).toBe('')
    }
    const macd = tables.counts.find((row) => row.formula === 'macd-golden')!
    expect(macd.judged).toBe(0)
    // 缺口之前的日子照常有数。
    expect(String(macd.history).split(',')[0]).not.toBe('')
  })

  it('新命中：前一天判了、没命中的才算；范围 filtered 排除 ST 与北交所', () => {
    const end = calendar.length - 1
    const tables = cnFormulaScreen(archive(), { end })
    for (const row of tables.hits) {
      const at = Number(String(row.symbol).slice(5, 6))
      const [before] = cnFormulaScan(barsOf(source[at].bars), { end: calendar[end - 1] })
      const fresh = String(row.hits)
        .split(',')
        .filter((id) => before.results.find((r) => r.id === id)!.hit === false)
      expect(row.newHits).toBe(fresh.join(','))
    }
    const marked: CnFormulaArchive = {
      ...archive(),
      stocks: archive().stocks.map((stock, at) =>
        at === 0 ? { ...stock, name: '*ST样本' } : at === 1 ? { ...stock, board: 'bse' } : stock,
      ),
    }
    const symbols = (scope: 'filtered' | 'all') =>
      cnFormulaScreen(marked, { end, scope }).counts.reduce((sum, row) => sum + Number(row.judged), 0)
    expect(symbols('all')).toBeGreaterThan(symbols('filtered'))
  })

  it('命中表每行带最近 60 根日 K（前复权到当天）、量比、近 5 日涨幅、连板：最后一根的收盘就是当天的收盘', () => {
    const end = calendar.length - 1
    const tables = cnFormulaScreen(archive(), { end })
    for (const row of tables.hits) {
      const bars = String(row.bars).split(';')
      expect(bars.length).toBeLessThanOrEqual(60)
      expect(Number(bars.at(-1)!.split(',')[3])).toBeCloseTo(Number(row.last), 2)
      expect(row.barsFrom).toBe(calendar[end - bars.length + 1])
      expect(typeof row.streak).toBe('number')
    }
    // 除权（昨收 ≠ 前一天收盘）之前的价按当天口径缩放：前一根的收盘 × 系数 = 今天的昨收，K 线接得上、不断崖。
    const rows = source[0].bars.map((row) => [...row] as Row)
    const at = rows.length - 3
    rows[at][5] = Math.round((rows[at - 1][4] / 2) * 100) / 100
    for (let k = at; k < rows.length; k++)
      for (const col of [1, 2, 3, 4] as const) rows[k][col] = (rows[k][col] as number) / 2
    rows[at + 1][5] = rows[at][4]
    rows[at + 2][5] = rows[at + 1][4]
    const ex: CnFormulaArchive = {
      calendar,
      stored: calendar.map(() => true),
      stocks: [stockOf(rows, '600009.XSHG', 'EX', 'main')],
    }
    const recent = cnFormulaScreen(ex, { end, scope: 'all', settings: { 'turtle-20': {} } })
    const row = recent.hits[0]
    if (row) {
      const closes = String(row.bars)
        .split(';')
        .map((bar) => Number(bar.split(',')[3]))
      const jump = closes[closes.length - 3] / closes[closes.length - 4]
      expect(jump).toBeGreaterThan(0.85)
    }
    expect(recent.counts[0].scanned).toBe(1)
  })

  it('本机阈值的 JSON：空是 {}，形状不对是 null', () => {
    expect(parseCnFormulaSettings('')).toEqual({})
    expect(parseCnFormulaSettings('{"macd-golden":{"volumeRatioMin":1}}')).toEqual({
      'macd-golden': { volumeRatioMin: 1 },
    })
    expect(parseCnFormulaSettings('[1]')).toBeNull()
    expect(parseCnFormulaSettings('{"a":{"b":"c"}}')).toBeNull()
    expect(parseCnFormulaSettings('{bad')).toBeNull()
  })
})

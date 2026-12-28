// SPDX-License-Identifier: AGPL-3.0-only
// 选股公式库（#2733）对金样例：cn-formulas.vectors.json 由 scripts/vectors/cn_formulas.py 按口径独立算出（不引 TS 代码，有 TSP 同名种子的照它的表达式原样），
// 覆盖 10% / 20% / 5% 三种涨跌幅、新股上市头几天、10 送 5 除权、回放截断、本机改过的阈值（含越界夹回）、日线不够。
import { describe, expect, it } from 'vite-plus/test'
import {
  CN_FORMULA_IDS,
  CN_FORMULAS,
  cnFormulaParams,
  cnFormulaRules,
  cnFormulaScan,
  type CnFormulaBar,
} from './cn-formulas'
import vectors from './cn-formulas.vectors.json'

type Row = [string, number, number, number, number, number, number, number | null, number | null]
type Vector = { name: string; bars: Row[]; options: Parameters<typeof cnFormulaScan>[1]; expected: unknown }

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
const all = vectors as unknown as Vector[]

describe('选股公式（金样例）', () => {
  it.each(all)('$name', ({ bars, options, expected }) => {
    expect(cnFormulaScan(barsOf(bars), options)).toEqual(expected)
  })

  it('第一批 18 条：趋势 9、波段 7、区间 2，编号不重复', () => {
    expect(CN_FORMULA_IDS).toHaveLength(18)
    expect(new Set(CN_FORMULA_IDS).size).toBe(18)
    const groups = CN_FORMULAS.map((formula) => formula.group)
    expect([groups.filter((g) => g === 'trend').length, groups.filter((g) => g === 'swing').length]).toEqual([9, 7])
    expect(groups.filter((g) => g === 'range')).toHaveLength(2)
  })

  // 撤掉任一条公式的实现就红：金样例里每条公式都有命中与没命中的日子，换成「永远没命中」「永远命中」都对不上。
  it('金样例里每条公式都有命中、也有没命中的日子（夹具被改空时这里红）', () => {
    const seen = new Map<string, Set<unknown>>()
    for (const vector of all)
      for (const day of vector.expected as { results: { id: string; hit: unknown }[] }[])
        for (const result of day.results) {
          if (!seen.has(result.id)) seen.set(result.id, new Set())
          seen.get(result.id)!.add(result.hit)
        }
    for (const id of CN_FORMULA_IDS) {
      expect(seen.get(id)?.has(true), id).toBe(true)
      expect(seen.get(id)?.has(false), id).toBe(true)
    }
  })

  it('回放（PIT）：在第 i 天的结果，跟把日线截到第 i 天再算逐项相同', () => {
    const vector = all.find((item) => item.name.startsWith('随机游走 1'))!
    const bars = barsOf(vector.bars)
    const dates = bars.slice(-15).map((bar) => bar.date)
    const together = cnFormulaScan(bars, { dates })
    for (const [at, date] of dates.entries()) expect(cnFormulaScan(bars, { end: date })).toEqual([together[at]])
  })

  // #2738 评审（Codex）：一批日子一起算时，原来按整批里最后一根坏数据截断，坏点之前的日子结果全丢了（后来的数改了过去，违反 PIT）。
  // 性质：任意位置插几根坏数据（开盘 0、不设涨跌幅），批量算出的每一天都跟「end 设成那天单独回放」逐位相同。确定性的伪随机，换机器一样。
  it('批量的每一天 = 单独回放那一天（中间夹着坏数据也一样）', () => {
    let state = 2738
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 4294967296
    }
    const sources = all.filter((item) => item.name.startsWith('随机游走')).map((item) => barsOf(item.bars))
    for (let round = 0; round < 24; round++) {
      const bars = sources[round % sources.length].map((bar) => ({ ...bar }))
      for (let k = 0; k < 1 + Math.floor(random() * 3); k++) {
        const at = 60 + Math.floor(random() * (bars.length - 60))
        if (random() < 0.5) bars[at].open = 0
        else bars[at].limitUp = null
      }
      const dates = bars.slice(-50).map((bar) => bar.date)
      const batch = cnFormulaScan(bars, { dates })
      const single = dates.flatMap((date) => cnFormulaScan(bars, { end: date, dates: [date] }))
      expect(batch).toEqual(single)
    }
  })

  it('Codex 的复现：第 86 根开盘写成 0，它之前那几天批量照样有结果、跟单独回放一样；坏的那天本身没有结果', () => {
    const bars = barsOf(all.find((item) => item.name.startsWith('随机游走 1'))!.bars).map((bar) => ({ ...bar }))
    bars[86] = { ...bars[86], open: 0 }
    const dates = bars.slice(80, 90).map((bar) => bar.date)
    const batch = cnFormulaScan(bars, { dates })
    expect(batch.map((day) => day.date)).toEqual(dates.filter((date) => date !== bars[86].date))
    for (const day of batch.filter((item) => item.date < bars[86].date))
      expect(day).toEqual(cnFormulaScan(bars, { end: day.date })[0])
    // 坏点之前的日子还判得了 60 根的公式（没被截成从第 87 根起）。
    expect(batch[0].results.find((result) => result.id === 'macd-golden')!.hit).not.toBeNull()
  })

  it('阈值：没改的用默认，越界的夹回，不是数的丢掉', () => {
    const macd = CN_FORMULAS.find((formula) => formula.id === 'macd-golden')!
    expect(cnFormulaParams(macd)).toEqual({ volumeRatioMin: 1.5 })
    expect(cnFormulaParams(macd, { 'macd-golden': { volumeRatioMin: 99 } })).toEqual({ volumeRatioMin: 5 })
    expect(cnFormulaParams(macd, { 'macd-golden': { volumeRatioMin: Number.NaN } })).toEqual({ volumeRatioMin: 1.5 })
  })

  it('每个可调阈值都落在它自己的范围里，条件里写了阈值名的都是这条公式有的', () => {
    for (const formula of CN_FORMULAS)
      for (const item of formula.params) {
        expect(item.default).toBeGreaterThanOrEqual(item.min)
        expect(item.default).toBeLessThanOrEqual(item.max)
      }
    const vector = all.find((item) => item.name.startsWith('随机游走 2'))!
    const [day] = cnFormulaScan(barsOf(vector.bars))
    for (const result of day.results) {
      const keys = new Set(CN_FORMULAS.find((formula) => formula.id === result.id)!.params.map((item) => item.key))
      for (const condition of result.conditions) if (condition.param) expect(keys.has(condition.param)).toBe(true)
    }
  })

  it('条件的静态口径（界面写「当天涨幅 > 3%」用）：跟金样例里真算出来的比较符、阈值名逐条一样，固定的右边是那个数', () => {
    const vector = all.find((item) => item.name.startsWith('随机游走 2'))!
    const [day] = cnFormulaScan(barsOf(vector.bars))
    for (const result of day.results) {
      const formula = CN_FORMULAS.find((item) => item.id === result.id)!
      const rules = cnFormulaRules(formula)
      expect(rules.map((rule) => rule.id)).toEqual(formula.conditions)
      for (const [at, condition] of result.conditions.entries()) {
        expect(rules[at].op, `${formula.id}.${condition.id}`).toBe(condition.op)
        expect(rules[at].param, `${formula.id}.${condition.id}`).toBe(condition.param)
        if (rules[at].fixed !== undefined) expect(rules[at].fixed).toBe(condition.right)
      }
    }
    const fixed = (id: string) => cnFormulaRules(CN_FORMULAS.find((formula) => formula.id === id)!)
    expect(fixed('obv-high').find((rule) => rule.id === 'up')).toEqual({ id: 'up', op: '>', fixed: 0 })
    expect(fixed('broken-recovery').find((rule) => rule.id === 'broken')).toEqual({ id: 'broken', op: '>=', fixed: 1 })
    // 跟读数比的（DIF 比 DEA、收盘比 MA20）没有 fixed。
    expect(fixed('macd-golden')[0]).toEqual({ id: 'cross', op: '>' })
  })

  it('没有日线、全是不设涨跌幅的日子：没有结果', () => {
    expect(cnFormulaScan([])).toEqual([])
    const bar: CnFormulaBar = {
      date: '2026-03-02',
      open: 10,
      high: 13,
      low: 10,
      close: 13,
      prevClose: 10,
      volume: 1,
      limitUp: null,
      limitDown: null,
    }
    expect(cnFormulaScan([bar])).toEqual([])
  })
})

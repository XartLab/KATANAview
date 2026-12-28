// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_FORMULA_IDS } from '../cn-formulas'
import { querySimCnFormula } from './cn-formulas'

// 模拟选股公式库（#2733）：同一时刻取两次逐项相等；18 条公式都在表里，有命中的票，最坏形状的票（*ST 超长名、北交所）只在「全部」里。
const EVENING = { now: () => Date.parse('2026-09-30T20:00:00+08:00') }

describe('模拟选股公式库', () => {
  it('命中数表一条公式一行，走势是 20 个交易日；命中表按命中条数从多到少', async () => {
    const counts = await querySimCnFormula(EVENING, 'cn.formulaCounts', {})
    expect(counts.rows.map((row) => row.formula)).toEqual(CN_FORMULA_IDS)
    for (const row of counts.rows) {
      expect(String(row.history).split(',')).toHaveLength(20)
      expect(String(row.historyDates).split(',').at(-1)).toBe('2026-09-30')
      expect(String(row.history).split(',').at(-1)).toBe(String(row.hits))
    }
    const hits = await querySimCnFormula(EVENING, 'cn.formulaHits', {})
    expect(hits.rows.length).toBeGreaterThan(100)
    const order = hits.rows.map((row) => Number(row.hitCount))
    expect(order).toEqual([...order].sort((a, b) => b - a))
    // 今天命中数之和 = 命中表里各票命中条数之和（两张表是同一次计算）。
    expect(counts.rows.reduce((sum, row) => sum + Number(row.hits), 0)).toBe(order.reduce((sum, n) => sum + n, 0))
    expect(await querySimCnFormula(EVENING, 'cn.formulaHits', {})).toEqual(hits)
  })

  it('默认排除 ST 与北交所，「全部」里才有', async () => {
    const filtered = await querySimCnFormula(EVENING, 'cn.formulaHits', {})
    const everything = await querySimCnFormula(EVENING, 'cn.formulaHits', { scope: 'all' })
    const symbols = everything.rows.map((row) => row.symbol)
    expect(new Set(symbols).size).toBe(symbols.length)
    expect(filtered.rows.some((row) => row.st === true || row.board === 'bse')).toBe(false)
    const all = await querySimCnFormula(EVENING, 'cn.formulaCounts', { scope: 'all' })
    const counted = await querySimCnFormula(EVENING, 'cn.formulaCounts', {})
    const total = (rows: typeof all.rows) => rows.reduce((sum, row) => sum + Number(row.judged), 0)
    expect(total(all.rows)).toBeGreaterThan(total(counted.rows))
  })

  it('改阈值：放宽量比，MACD 金叉的命中只多不少；写坏的阈值回请求不对', async () => {
    const base = await querySimCnFormula(EVENING, 'cn.formulaCounts', {})
    const loose = await querySimCnFormula(EVENING, 'cn.formulaCounts', {
      settings: JSON.stringify({ 'macd-golden': { volumeRatioMin: 0.5 } }),
    })
    const macd = (rows: typeof base.rows) => Number(rows.find((row) => row.formula === 'macd-golden')!.hits)
    expect(macd(loose.rows)).toBeGreaterThanOrEqual(macd(base.rows))
    await expect(querySimCnFormula(EVENING, 'cn.formulaHits', { settings: '{bad' })).rejects.toThrow(/settings/)
  })
})

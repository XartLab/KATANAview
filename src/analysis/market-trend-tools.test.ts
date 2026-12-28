// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../i18n/i18n'
import { open, resolve, table } from './ashare-test-env'

// 大盘指标与趋势强度（#2654）跑真实的函数链：模拟的 cn.marketStats / cn.marketTrend → query → transform / field → 组件要的值。
// 画出来的样子在浏览器里验；这里验读数是算出来的数、百分比是小数、换交易日与区间时数跟着换、缺存档写原因。

beforeAll(() => activateLocale('zh-CN'))

describe('大盘指标', () => {
  it('涨平跌与强弱势两条比例条加起来都是有成交的只数；读数是数；口径一行写快照与只数', async () => {
    const { context, component } = open('cn-market-stats')
    const [breadth] = await table(context, component('breadth').rows, (rows) => rows.length > 0)
    expect(Number(breadth!.rising) + Number(breadth!.unchanged) + Number(breadth!.falling)).toBe(4980)
    const [strength] = await table(context, component('strength').rows, (rows) => rows.length > 0)
    expect(Number(strength!.strongUp) + Number(strength!.middle) + Number(strength!.strongDown)).toBe(4980)
    const median = await resolve<number>(context, component('median').value, Number.isFinite)
    // 百分比列已换成小数：中位涨跌在 ±0.1（±10%）以内。
    expect(Math.abs(median)).toBeLessThan(0.1)
    const up5 = await resolve<number>(context, component('up5').value, Number.isFinite)
    expect(Number.isInteger(up5)).toBe(true)
    const line = await resolve<string>(
      context,
      (component('basis').parts as { value: unknown }[])[0]!.value,
      (got) => typeof got === 'string',
    )
    expect(line).toBe('2026-09-30 · 全市场快照 · 有成交 4,980')
  })

  it('往日没有快照存档：由日线算，换手是 null，口径一行用中文写原因（不显示数据源原文）', async () => {
    const { context, component } = open('cn-market-stats', { tradeDate: '2026-09-10' })
    const line = await resolve<string>(
      context,
      (component('basis').parts as { value: unknown }[])[0]!.value,
      (got) => typeof got === 'string',
    )
    expect(line).toContain('当天无快照存档，由日线算，换手缺')
    expect(line).not.toMatch(/[A-Za-z]{3,}/)
    const [row] = await table(context, component('strength').rows, (rows) => rows.length > 0)
    expect(row!.avgTurnover).toBeNull()
    expect(row!.highTurnover).toBeNull()
  })
})

describe('趋势强度', () => {
  it('走势一天一行，区间换了行数跟着换；站上均线是 0 到 1 的小数；读数取最后一天', async () => {
    const { surface, context, component } = open('cn-market-trend')
    const rows = await table(context, component('table').rows, (got) => got.length === 60)
    expect(rows).toHaveLength(60)
    for (const row of rows.filter((item) => item.aboveMa5 !== null)) {
      expect(Number(row.aboveMa5)).toBeGreaterThanOrEqual(0)
      expect(Number(row.aboveMa5)).toBeLessThanOrEqual(1)
    }
    const latest = await resolve<number>(context, component('ma5').value, Number.isFinite)
    expect(latest).toBe(rows.find((row) => row.date === '2026-09-30')!.aboveMa5)
    surface.dataModel.set('/params/window', '20')
    expect(await table(context, component('table').rows, (got) => got.length === 20)).toHaveLength(20)
  })

  it('没存日线的那天各列空着，「缺什么」用中文写原因；区间前段不满 60 日时图下写「前 N 天」', async () => {
    const { surface, context, component } = open('cn-market-trend')
    const rows = await table(context, component('table').rows, (got) => got.length > 0)
    const gap = rows.find((row) => row.date === '2026-09-29')!
    expect(gap.aboveMa5).toBeNull()
    expect(gap.reason).toBe('没有日线存档')
    surface.dataModel.set('/params/window', '250')
    const all = await table(context, component('table').rows, (got) => got.length === 250)
    const short = all.filter((row) => row.aboveMa60 === null && row.aboveMa5 !== null)
    expect(short.length).toBeGreaterThan(0)
    expect(short[0]!.reason).toContain('不足 60 日')
    const note = await resolve<string>(context, component('maGap').text, (got) => typeof got === 'string' && got !== '')
    expect(note).toBe(`前 ${short.length} 天日线不足 60 日，没有 MA60`)
    // 区间最长 250 个交易日，逐日表一行不省（不设 limit，#2656 审查）。
    expect(component('table').limit ?? Infinity).toBeGreaterThanOrEqual(250)
  })

  it('新高新低图：新高向上、新低画成负的，颜色按涨跌分；没存日线的那天留在横轴上、没有柱', async () => {
    const { context, component } = open('cn-market-trend')
    const data = (component('extremes').data as { rows: unknown }).rows
    const bars = await table(context, data, (got) => got.length > 0)
    const trend = await table(context, component('table').rows, (got) => got.length === 60)
    const last = trend.find((row) => row.date === '2026-09-30')!
    expect(bars.find((row) => row.date === '2026-09-30' && row.side === 'up')!.signed).toBe(last.newHigh60)
    expect(bars.find((row) => row.date === '2026-09-30' && row.side === 'down')!.signed).toBe(-Number(last.newLow60))
    expect(bars.filter((row) => row.date === '2026-09-29').map((row) => row.signed)).toEqual([null, null])
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLine, PriceLineInput } from '@katanaview/chart'
import { loadSimDirectory } from '@katanaview/market/sim'
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { limitLevels, limitLinesShown, syncLimitLines } from './limit-lines'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

// 2026-10-08（周四）上海时间 10:30；模拟市场的品种与昨收是时间的纯函数。
const NOW = Date.parse('2026-10-08T10:30:00+08:00')
const { instruments, quotes } = loadSimDirectory({ now: () => NOW })
const find = (ref: string) => instruments.find((item) => item.ref === ref)

const fakeChart = () => {
  const lines: { input: PriceLineInput; removed: boolean }[] = []
  return {
    lines,
    createPriceLine(input: PriceLineInput): PriceLine {
      const entry = { input: { ...input }, removed: false }
      lines.push(entry)
      return {
        applyOptions: (patch) => void Object.assign(entry.input, patch),
        options: () => entry.input as never,
        subscribeDrag: () => () => {},
        glideTo: (price) => void Object.assign(entry.input, { price }),
        remove: () => void (entry.removed = true),
      }
    },
  }
}

describe('涨跌停价线的价', () => {
  it('沪主板 ±10%，按最小变动价位取整，基准是行情给的昨收', () => {
    const stock = find('605990.XSHG')!
    const prev = quotes.get('605990.XSHG')!.prevClose!
    const ticks = Math.round(prev / stock.tickSize)
    const levels = limitLevels(stock, prev, NOW)!
    expect(levels.up).toBeCloseTo((Math.floor((ticks * 1100 + 500) / 1000) * stock.tickSize) as number, 6)
    expect(levels.down).toBeCloseTo((Math.floor((ticks * 900 + 500) / 1000) * stock.tickSize) as number, 6)
    expect(levels.up).toBeGreaterThan(prev)
    expect(levels.down).toBeLessThan(prev)
  })

  it('没有涨跌停规则（加密货币）、行情没给昨收、没有品种，都不画', () => {
    expect(limitLevels(find('SIM1USDT-PERP.SIM'), 100, NOW)).toBeNull()
    expect(limitLevels(find('605990.XSHG'), undefined, NOW)).toBeNull()
    expect(limitLevels(null, 10, NOW)).toBeNull()
  })

  it('勾选解析：不是列表、没勾都是隐藏', () => {
    expect(limitLinesShown({})).toEqual({ value: false, line: false })
    expect(limitLinesShown({ limitLines: ['line'] })).toEqual({ value: false, line: true })
    expect(limitLinesShown({ limitLines: ['value', 'line'] })).toEqual({ value: true, line: true })
  })
})

describe('syncLimitLines', () => {
  const colors = { up: '#f00', down: '#0f0' }
  const levels = { up: 11, down: 9 }

  it('勾了值或线就建涨停、跌停两条；价、勾选变了只改不重建；全取消或没有价就摘掉', () => {
    const chart = fakeChart()
    let current = syncLimitLines(null, chart, levels, { value: true, line: false }, colors)
    expect(
      chart.lines.map((line) => [
        line.input.title,
        line.input.price,
        line.input.axisLabelVisible,
        line.input.lineVisible,
      ]),
    ).toEqual([
      ['涨停', 11, true, false],
      ['跌停', 9, true, false],
    ])
    current = syncLimitLines(current, chart, { up: 12, down: 8 }, { value: true, line: true }, colors)
    expect(chart.lines).toHaveLength(2)
    expect(chart.lines[0]!.input).toMatchObject({ price: 12, lineVisible: true })
    current = syncLimitLines(current, chart, levels, { value: false, line: false }, colors)
    expect(current).toBeNull()
    expect(chart.lines.every((line) => line.removed)).toBe(true)
  })

  it('没有价（换到了没有涨跌停的品种）时摘掉', () => {
    const chart = fakeChart()
    const current = syncLimitLines(null, chart, levels, { value: true, line: true }, colors)
    expect(syncLimitLines(current, chart, null, { value: true, line: true }, colors)).toBeNull()
    expect(chart.lines.every((line) => line.removed)).toBe(true)
  })
})

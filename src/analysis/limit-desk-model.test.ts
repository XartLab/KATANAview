// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  axisTicks,
  densityOf,
  forecastPropsOf,
  rowAt,
  staleOfTables,
  themeColor,
  type ProjectionRow,
} from './limit-desk-model'

const DAY = Date.parse('2026-09-30T09:25:00+08:00')

describe('题材涨停件的画法计算', () => {
  it('密度按看图区宽：< 360 窄、< 520 中、其余宽', () => {
    expect([densityOf(0), densityOf(359), densityOf(360), densityOf(519), densityOf(520)]).toEqual([
      'thin',
      'thin',
      'compact',
      'compact',
      'roomy',
    ])
  })

  it('刻度：午休是一道接缝、在 125/245 处；中等宽度相邻两个刻度至少隔 50 个交易分钟（不挤成「14:3015:00」）', () => {
    for (const density of ['roomy', 'compact', 'thin'] as const) {
      const ticks = axisTicks(DAY, density)
      expect(ticks.filter((tick) => tick.fold)).toEqual([{ position: 125 / 245, label: '11:30', fold: true }])
      expect(ticks[0]!.label).toBe('09:30')
      expect(ticks.at(-1)!.label).toBe('15:00')
    }
    const compact = axisTicks(DAY, 'compact').filter((tick) => !tick.fold)
    for (let i = 1; i < compact.length; i++)
      expect((compact[i]!.position - compact[i - 1]!.position) * 245).toBeGreaterThanOrEqual(50)
  })

  it('同题材同色：0–7 是八色，其余灰', () => {
    expect(themeColor(0)).toBe('var(--series-1)')
    expect(themeColor(7)).toBe('var(--signal-amber)')
    expect(themeColor(8)).toBe('var(--series-other)')
    expect(themeColor(undefined)).toBe('var(--series-other)')
  })

  it('游标取不晚于它的最后一行；没有游标取最后一行', () => {
    const rows = [1, 2, 3].map((time) => ({ time }) as ProjectionRow)
    expect(rowAt(rows, null)?.time).toBe(3)
    expect(rowAt(rows, 2.5)?.time).toBe(2)
    expect(rowAt(rows, 0)?.time).toBe(1)
    expect(rowAt([], 1)).toBeNull()
  })
})

describe('停更状态不丢（#2741 Codex P2）', () => {
  const stale = { at: Date.parse('2026-09-30T14:32:00+08:00'), reason: { id: 'x', message: '上游超时' } }
  const table = (extra: Record<string, unknown> = {}) => ({
    dataset: 'cn.turnoverProjection',
    rows: [{ time: 1, clock: '09:31', projected: 1e12, status: 'ok' }],
    ...extra,
  })
  it('预测表停住：件的属性带着 stale，行照旧给', () => {
    const props = forecastPropsOf(table({ stale }), undefined)
    expect(props.stale).toEqual(stale)
    expect(props.rows).toHaveLength(1)
  })
  it('情绪表停住也算；都没停是 null', () => {
    expect(forecastPropsOf(table(), { rows: [], stale }).stale).toEqual(stale)
    expect(forecastPropsOf(table(), { rows: [] }).stale).toBeNull()
  })
  it('题材涨停的四张表里任一张停住就是停住', () => {
    expect(staleOfTables([{ stale: null }, null, { stale }, { stale: null }])).toEqual(stale)
    expect(staleOfTables([{ stale: null }, null])).toBeNull()
  })
})

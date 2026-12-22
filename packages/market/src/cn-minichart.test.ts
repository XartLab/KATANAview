// SPDX-License-Identifier: AGPL-3.0-only
// 自选小图纯计算的金样例（#2978）：cn-minichart.vectors.json 由 packages/market/scripts/cn_minichart_reference.py（照口径另写的 Python 参考实现，
// 场景按固定种子生成）跑出；这里把同一份输入喂给 TS 实现，逐条对上（toEqual，不放容差：两边浮点运算的先后次序一样）。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_minichart_reference.py`，再 `pnpm exec vp check --fix` 那个 JSON，再跑这个测试。
import type { Bar } from '@katanaview/chart/datafeed'
import { describe, expect, it } from 'vite-plus/test'
import {
  CN_MINUTE_SLOTS,
  cnAverage,
  cnAxis,
  cnCandles,
  cnClock,
  cnLatestSession,
  cnMinuteSlot,
  m4Indices,
  mergeBars,
  nearestIndex,
  type AxisMode,
} from './cn-minichart'
import vectors from './cn-minichart.vectors.json'

const unpack = (rows: readonly (readonly number[])[]): Bar[] =>
  rows.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }))

describe('小图纯计算的金样例（Python 参考实现跑出）', () => {
  it.each(vectors.slots)('$clock 落在横轴第 $expected 格（午休不占宽度）', ({ time, clock, expected }) => {
    expect(cnClock(time)).toBe(clock)
    expect(cnMinuteSlot(time)).toBe(expected)
  })

  it('增量合并：同一时刻的柱用新的（走着的那根收盘变了），按时间升序；keep 只留最近的', () => {
    const merged = mergeBars(unpack(vectors.merge.base), unpack(vectors.merge.patch))
    expect(merged.map((bar) => [bar.time, bar.close])).toEqual(vectors.merge.expected)
    const kept = mergeBars(unpack(vectors.merge.base), unpack(vectors.merge.patch), 200)
    expect(kept.map((bar) => [bar.time, bar.close])).toEqual(vectors.merge.expectedKeep200)
  })

  it('最近一天：取最后一天的柱，前一天最后一根的收盘当前收；停牌半天的只到停牌那一刻', () => {
    for (const item of [vectors.session, vectors.halted]) {
      const session = cnLatestSession(unpack(item.bars))
      expect(session && { day: session.day, count: session.bars.length, previousClose: session.previousClose }).toEqual(
        item.expected,
      )
    }
  })

  it('分时均价：开头没成交的点是 null，之后按 (高+低+收)/3×量 累计', () => {
    const session = cnLatestSession(unpack(vectors.session.bars))!
    expect(cnAverage(session.bars)).toEqual(vectors.average.expected)
  })

  it.each(vectors.axes)('纵轴 $mode（带 $band）', ({ base, low, high, mode, band, expected }) => {
    expect(cnAxis(base, low, high, mode as AxisMode, band)).toEqual(expected)
  })

  it.each(vectors.m4.cases)('M4 降采样到 $pixels 像素', (item) => {
    const values =
      'gaps' in item ? vectors.m4.closes.map((value, i) => (i % 5 === 0 ? null : value)) : vectors.m4.closes
    expect(m4Indices(vectors.m4.xs, values, item.pixels)).toEqual(item.expected)
  })

  it.each(vectors.nearest)('横坐标 $x 最近的点是第 $expected 个', ({ x, expected }) => {
    expect(nearestIndex(vectors.m4.xs, x)).toBe(expected)
  })

  it.each(vectors.candles.cases)('日 K 最近 $count 根的方向与涨跌', ({ count, expected }) => {
    const candles = cnCandles(unpack(vectors.candles.bars), count)
    expect(candles.map(({ bar, tone, change }) => ({ time: bar.time, tone, change }))).toEqual(expected)
  })
})

describe('边界', () => {
  const at = (clock: string) => Date.parse(`2026-10-27T${clock}:00+08:00`)

  it('一天 240 格：上午最后一格 119、下午第一格 120，首尾格是 0 与 239', () => {
    expect(CN_MINUTE_SLOTS).toBe(240)
    expect(cnMinuteSlot(at('11:29'))).toBe(119)
    expect(cnMinuteSlot(at('13:00'))).toBe(120)
    expect(cnMinuteSlot(at('14:59'))).toBe(239)
  })

  it('没有柱是 null；只有一天的没有前收', () => {
    expect(cnLatestSession([])).toBeNull()
    const bar = { time: at('09:30'), open: 1, high: 1, low: 1, close: 1, volume: 0 }
    expect(cnLatestSession([bar])).toEqual({ day: '2026-10-27', bars: [bar], previousClose: null })
  })

  it('涨跌停轴：贴着涨停时上沿正是涨停价；不设涨跌幅（band 为 null）退回自适应', () => {
    expect(cnAxis(10, 9.5, 11, 'limit', { up: 11, down: 9 })).toEqual({ min: 9, max: 11, limited: true })
    expect(cnAxis(10, 9.5, 10.2, 'limit', null)).toEqual({ min: 9.5, max: 10.2, limited: false })
  })

  it('没有点时最近的点是 -1；点数少时 M4 原样给全部', () => {
    expect(nearestIndex([], 0.5)).toBe(-1)
    expect(m4Indices([0, 0.5, 1], [1, null, 2], 10)).toEqual([0, 2])
  })
})

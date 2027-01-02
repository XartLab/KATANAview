// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Knob } from '../../analysis/pine/knobs'
import {
  aroundOf,
  axisOf,
  barsId,
  fillNetsOf,
  heightsOf,
  holds,
  isEmptyCell,
  peaksOf,
  blendCellsOf,
  sliceCellsOf,
  spotOf,
  sweepOrder,
  windowCellsOf,
  type Cells,
} from './terrain-model'

const knob = (value: number, more: Partial<Knob> = {}) =>
  ({ kind: 'number', nth: 0, id: '#0', name: 'f', value, whole: true, min: 1, max: 1e9, ...more }) as Knob
const cell = (net: number, trades = 1) => ({ net, trades, drawdown: 0 })

describe('参数地形', () => {
  it('轴上一定有现在的值，不越过上下限，格子不超过 27 个', () => {
    expect(axisOf(knob(0.1234567891, { whole: false, min: 0.01 })).values).toContain(0.1234567891)
    for (const value of [1, 2, 9, 21, 200, 1440]) {
      const { values } = axisOf(knob(value))
      expect(values).toContain(value)
      expect(values[0]).toBeGreaterThanOrEqual(1)
      expect(values.length).toBeLessThanOrEqual(27)
      expect(values.every(Number.isInteger)).toBe(true)
    }
    expect(axisOf(knob(5, { min: 3, max: 8 })).values).toEqual([3, 4, 5, 6, 7, 8])
    const float = axisOf(knob(0.5, { whole: false, min: 0.01 })).values
    expect(float).toContain(0.5)
    expect(float[0]).toBeGreaterThan(0)
  })

  it('每格只算一次，第一组就是现在的参数，头几十组铺满全图', () => {
    const order = sweepOrder(20, 15, [7, 4])
    expect(order[0]).toBe(4 * 20 + 7)
    expect(new Set(order).size).toBe(300)
    const early = order.slice(0, 20).map((index) => index % 20)
    expect(Math.max(...early) - Math.min(...early)).toBeGreaterThanOrEqual(12)
  })

  it('一根针尖最高，但最稳的是高原', () => {
    const cols = 12
    const cells: Cells = Array.from({ length: cols * cols }, (_, index) => {
      const col = index % cols
      const row = Math.floor(index / cols)
      if (col === 3 && row === 3) return cell(900)
      return cell(col >= 6 && col <= 10 && row >= 6 && row <= 10 ? 200 : -100)
    })
    expect(peaksOf(cells, cols, cols)).toEqual({ top: 3 * cols + 3, steady: 8 * cols + 8 })
    expect(aroundOf(cells, cols, cols, 0)).toBeNull()
  })

  it('一笔没做或跑不出的空格塌下去（NaN），不照邻格补成假高原；还没算到的才临时过渡', () => {
    const empty = heightsOf([cell(500), cell(0, 0), cell(500)], 3, 1)
    expect(empty[0]).toBe(500)
    expect(Number.isNaN(empty[1])).toBe(true)
    expect(empty[2]).toBe(500)
    const failed = heightsOf([cell(500), null, cell(500)], 3, 1)
    expect(Number.isNaN(failed[1])).toBe(true)
    expect([...heightsOf([cell(500), undefined, cell(500)], 3, 1)]).toEqual([500, 500, 500])
    expect([...fillNetsOf([cell(500), cell(0, 0), cell(500)], 3, 1)]).toEqual([500, 500, 500])
    expect([isEmptyCell(undefined), isEmptyCell(null), isEmptyCell(cell(0, 0)), isEmptyCell(cell(10, 2))]).toEqual([
      false,
      true,
      true,
      false,
    ])
    expect(peaksOf([cell(0, 0), cell(-5), cell(-9)], 3, 1).top).toBe(1)
  })

  it('值落在两格中间给小数，出界停在边上', () => {
    const axis = { knob: knob(9), values: [3, 5, 7] }
    expect([spotOf(axis, 4), spotOf(axis, 99), spotOf(axis, 1)]).toEqual([0.5, 2, 0])
  })

  it('整段复权改了价、根数和时间没变，也要重铺；手改成两格中间的值也要重铺', () => {
    const bars = Array.from({ length: 50 }, (_, index) => {
      const price = 100 + index
      return { time: index * 60, open: price, high: price + 1, low: price - 1, close: price, volume: 10 }
    })
    const adjusted = bars.map((bar) => ({ ...bar, open: bar.open / 2, close: bar.close / 2 }))
    expect(barsId(bars)).toBe(barsId([...bars]))
    expect(barsId(adjusted)).not.toBe(barsId(bars))
    const axis = axisOf(knob(200))
    const between = axis.values[1]! + 1
    expect(axis.values).not.toContain(between)
    expect(holds([axis, null], [knob(200)])).toBe(true)
    expect(holds([axis, null], [knob(between)])).toBe(false)
  })

  it('时间刻度尺在整段、前半段与后半段之间连续混合，两端严格还原各段原值', () => {
    const full: Cells = [
      {
        net: 200,
        trades: 6,
        drawdown: -40,
        first: { net: 500, trades: 4, drawdown: -10 },
        second: { net: -300, trades: 2, drawdown: -300 },
      },
      {
        net: 100,
        trades: 1,
        drawdown: 0,
        first: { net: 100, trades: 1, drawdown: 0 },
        second: { net: 0, trades: 0, drawdown: 0 },
      },
      null,
      undefined,
    ]
    const first = sliceCellsOf(full, 'first')
    const second = sliceCellsOf(full, 'second')
    expect(windowCellsOf(full, first, second, 0)).toBe(full)
    expect(windowCellsOf(full, first, second, -100)).toBe(first)
    expect(windowCellsOf(full, first, second, 100)).toBe(second)
    const midRight = windowCellsOf(full, first, second, 50)
    expect(midRight[0]).toEqual({ net: -50, trades: 4, drawdown: -170 })
    // 1 笔过渡到 0 笔时中间过程保持有成交，到端点才塌成空地
    expect(midRight[1]).toEqual({ net: 50, trades: 1, drawdown: 0 })
    expect(second[1]).toEqual({ net: 0, trades: 0, drawdown: 0 })
    expect(midRight[2]).toBeNull()
    expect(midRight[3]).toBeUndefined()
    const midLeft = blendCellsOf(full, first, 0.5)
    expect(midLeft[0]!.net).toBe(350)
  })
})

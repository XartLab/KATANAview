// SPDX-License-Identifier: AGPL-3.0-only
import type { PrimitiveScope } from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
import { forecastPaths } from './kit-forecast-paths'
import { forecastView, forecastViewAfterLoad } from './kit-forecast-view'

describe('KiT forecast chart primitive', () => {
  it('reserves readable space for forecasts in the selected chart timeframe', () => {
    expect(forecastView(300, 5)).toEqual({ from: 280, to: 307 })
    expect(forecastView(300, 20)).toEqual({ from: 220, to: 322 })
    expect(forecastView(300)).toEqual({ from: 200, to: 320 })
  })
  it('fits a late forecast only when the user has not interacted with the chart', () => {
    expect(forecastViewAfterLoad(300, 5, false)).toEqual({ from: 280, to: 307 })
    expect(forecastViewAfterLoad(300, 5, true)).toBeNull()
  })
  it('draws each sampled path from the real close into future logical positions', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      fillText: vi.fn(),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
    }
    const inputEnd = 1_800_000_000_000
    const bars = [{ time: inputEnd - 120_000 }, { time: inputEnd - 60_000 }]
    const primitive = forecastPaths(
      100,
      [
        [101, 103],
        [99, 97],
      ],
      [1_800_000_060_000, 1_800_000_120_000],
      '#123456',
      { inputEnd, intervalMs: 60_000, bars: () => bars, foreground: '#eeeeee' },
    )
    primitive.draw!({
      ctx,
      dpr: 2,
      height: 100,
      width: 200,
      bars,
      x: (index: number) => index * 10,
      y: (price: number) => price,
    } as unknown as PrimitiveScope)
    expect(ctx.moveTo).toHaveBeenNthCalledWith(1, 20, 200)
    expect(ctx.lineTo.mock.calls.slice(0, 4)).toEqual([
      [40, 202],
      [60, 206],
      [40, 198],
      [60, 194],
    ])
    const quantiles = ctx.lineTo.mock.calls.slice(4)
    expect(quantiles.map(([x]) => x)).toEqual([40, 60, 40, 60, 40, 60])
    const expected = [198.2, 194.6, 201.8, 205.4, 200, 200]
    expected.forEach((value, index) => expect(quantiles[index][1]).toBeCloseTo(value))
    expect(ctx.stroke).toHaveBeenCalledTimes(5)
    expect(ctx.setLineDash.mock.calls).toEqual([[[8, 8]], [[]]])
    expect(ctx.fillText).toHaveBeenCalledTimes(1)
    expect(primitive.autoscale!(0, 1)).toEqual({ low: 97, high: 103 })
  })
  it('keeps the prediction anchored to the input candle when live candles arrive', () => {
    const inputEnd = 1_800_000_000_000
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
    }
    const bars = [{ time: inputEnd - 120_000 }, { time: inputEnd - 60_000 }]
    const primitive = forecastPaths(100, [[101]], [inputEnd + 60_000], '#123456', {
      inputEnd,
      intervalMs: 60_000,
      bars: () => bars,
      foreground: '#eeeeee',
    })
    const scope = {
      ctx,
      dpr: 1,
      height: 100,
      width: 500,
      bars,
      x: (index: number) => index * 10,
      y: (price: number) => price,
    } as unknown as PrimitiveScope
    primitive.draw!(scope)
    expect(ctx.moveTo).toHaveBeenLastCalledWith(10, 100)
    bars.push({ time: inputEnd })
    primitive.draw!(scope)
    expect(ctx.moveTo).toHaveBeenLastCalledWith(10, 100)
  })
  it('highlights the sample median and 5th–95th percentile paths', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      setLineDash: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
    }
    const inputEnd = 1_800_000_000_000
    const bars = [{ time: inputEnd - 60_000 }]
    const primitive = forecastPaths(100, [[90], [100], [110]], [inputEnd + 60_000], '#123456', {
      inputEnd,
      intervalMs: 60_000,
      bars: () => bars,
      foreground: '#eeeeee',
    })
    primitive.draw!({
      ctx,
      dpr: 1,
      height: 100,
      width: 500,
      bars,
      x: (index: number) => index * 10,
      y: (price: number) => price,
    } as unknown as PrimitiveScope)
    expect(ctx.lineTo.mock.calls.slice(3)).toEqual([
      [10, 91],
      [10, 109],
      [10, 100],
    ])
    expect(ctx.setLineDash).toHaveBeenCalled()
    expect(ctx.stroke).toHaveBeenCalledTimes(6)
  })
  it('maps hourly predictions fractionally onto a four-hour chart', () => {
    const hour = 3_600_000
    const inputEnd = 10 * hour
    const bars = [{ time: 4 * hour }, { time: 8 * hour }]
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
    }
    const primitive = forecastPaths(100, [[101, 102]], [11 * hour, 12 * hour], '#123456', {
      inputEnd,
      intervalMs: 4 * hour,
      bars: () => bars,
      foreground: '#eeeeee',
    })
    primitive.draw!({
      ctx,
      dpr: 1,
      height: 100,
      width: 500,
      bars,
      x: (index: number) => index * 10,
      y: (price: number) => price,
    } as unknown as PrimitiveScope)
    expect(ctx.moveTo).toHaveBeenCalledWith(5, 100)
    expect(ctx.lineTo.mock.calls).toEqual([
      [7.5, 101],
      [10, 102],
    ])
  })
})

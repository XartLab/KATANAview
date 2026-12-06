// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, PrimitiveScope } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { barsWithin, clearFocusedRange, rangeBand, setFocusedRange } from './focused-range'

const bar = (time: number): Bar => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 0 })
const bars = [10, 20, 30, 40, 50].map(bar)

describe('图上框出的一段（#2729）', () => {
  it('开盘时间落在 [from, to] 里的头一根与末一根；一根都没有是 null', () => {
    expect(barsWithin(bars, 15, 45)).toEqual({ first: 1, last: 3 })
    expect(barsWithin(bars, 20, 20)).toEqual({ first: 1, last: 1 })
    expect(barsWithin(bars, 0, 9)).toBeNull()
    expect(barsWithin(bars, 51, 60)).toBeNull()
  })

  it('从头一根的左边铺到末一根的右边（选中底色），两边各一条竖线（琥珀）；没设就不画', () => {
    const rects: (number | string)[][] = []
    const ctx: { fillStyle: string; save(): void; restore(): void; fillRect(...box: number[]): void } = {
      fillStyle: '',
      save() {},
      restore() {},
      fillRect: (...box: number[]) => rects.push([...box, ctx.fillStyle]),
    }
    const scope = {
      ctx: ctx as unknown as CanvasRenderingContext2D,
      dpr: 1,
      bars,
      height: 100,
      barSpacing: 10,
      column: (index: number) => index * 10 + 5,
    }
    const band = rangeBand(() => ({ fill: 'rgba(255, 255, 255, 0.09)', edge: '#d6a548' }))
    band.draw!(scope as unknown as PrimitiveScope)
    expect(rects).toEqual([])
    band.set({ from: 15, to: 45 })
    band.draw!(scope as unknown as PrimitiveScope)
    expect(rects).toEqual([
      [10, 0, 30, 100, 'rgba(255, 255, 255, 0.09)'],
      [10, 0, 1, 100, '#d6a548'],
      [39, 0, 1, 100, '#d6a548'],
    ])
  })

  it('清掉时告诉调用方原来有没有框（Esc 据此决定用掉这一下按键）', () => {
    setFocusedRange('c1', { symbol: 'A', from: 1, to: 2 })
    expect(clearFocusedRange('c1')).toBe(true)
    expect(clearFocusedRange('c1')).toBe(false)
  })
})

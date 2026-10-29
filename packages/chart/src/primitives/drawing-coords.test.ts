// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Drawing } from '../drawings/types'
import { vwapLast } from '../drawings/kinds/data-series'
import { updateBarsInPlace } from '../model/bars'
import type { Bar } from '../model/types'
import { scopeCoords } from './drawing-coords'
import type { PrimitiveScope } from './primitive'

// #1407：实时更新原地改 K 线数组（数组身份不变）以后，绘图桥读到的还得是新数据：新追加的那根找得到，
// 最后一根更新了读到新值，依赖 OHLC 的锚定 VWAP 也跟着变。对照都是「拿同样内容的新数组重新算」。

const bar = (minute: number, close: number, high = close + 1, low = close - 1): Bar => ({
  time: minute * 60_000,
  open: close,
  high,
  low,
  close,
  volume: 10,
})

const scopeOf = (bars: readonly Bar[]) =>
  ({
    bars,
    options: { priceScale: { mode: 'normal' } },
    y: (price: number) => price,
    x: (logical: number) => logical * 10,
    priceAt: (y: number) => y,
    logicalAt: (x: number) => x / 10,
    visible: { from: 0, to: bars.length },
  }) as unknown as PrimitiveScope

const vwapDrawing = { id: 'v', kind: 'anchored-vwap', points: [{ time: 0, price: 0 }], style: {} } as unknown as Drawing

describe('绘图桥跟着原地更新的 K 线数组', () => {
  it('追加一根：新那根找得到，坐标对', () => {
    const bars = [bar(0, 10), bar(1, 11), bar(2, 12)]
    expect(scopeCoords(scopeOf(bars), 'UTC').bars()).toHaveLength(3)
    updateBarsInPlace(bars, bar(3, 13))
    const coords = scopeCoords(scopeOf(bars), 'UTC')
    expect(coords.bars()).toHaveLength(4)
    expect(coords.timeToBarIndex(180)).toBe(3)
    expect(coords.timeToX(180)).toBe(30)
    expect(coords.barAt(180)?.close).toBe(13)
  })

  it('改最后一根：读到新值', () => {
    const bars = [bar(0, 10), bar(1, 11), bar(2, 12)]
    scopeCoords(scopeOf(bars), 'UTC')
    updateBarsInPlace(bars, bar(2, 15))
    expect(scopeCoords(scopeOf(bars), 'UTC').bars()[2].close).toBe(15)
  })

  it('锚定 VWAP：最后一根的收盘变了、或只有最高价变了，读到的都是新的（跟拿新数组重算的一样）', () => {
    const bars = [bar(0, 10), bar(1, 11), bar(2, 12)]
    const before = vwapLast(vwapDrawing, scopeCoords(scopeOf(bars), 'UTC').bars())!
    updateBarsInPlace(bars, bar(2, 12, 20, 11))
    const fresh = vwapLast(vwapDrawing, scopeCoords(scopeOf([...bars]), 'UTC').bars())!
    const after = vwapLast(vwapDrawing, scopeCoords(scopeOf(bars), 'UTC').bars())!
    expect(after.vwap).toBeCloseTo(fresh.vwap, 12)
    expect(after.vwap).not.toBeCloseTo(before.vwap, 6)
    updateBarsInPlace(bars, bar(3, 30))
    const grown = vwapLast(vwapDrawing, scopeCoords(scopeOf(bars), 'UTC').bars())!
    expect(grown.vwap).toBeCloseTo(vwapLast(vwapDrawing, scopeCoords(scopeOf([...bars]), 'UTC').bars())!.vwap, 12)
  })
})

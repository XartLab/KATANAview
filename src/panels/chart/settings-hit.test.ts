// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { hitsBar, hitsLastPriceLine } from './settings-hit'

const bar = { high: 110, low: 90, close: 105 }

describe('双击 K 线或现价线打开设置：命中判断', () => {
  it('蜡烛、美国线等：从最低到最高之间都算点中，两头各有一点容差，再远就不算', () => {
    expect(hitsBar(bar, 100, 'candles', 0.5)).toBe(true)
    expect(hitsBar(bar, 90, 'bars', 0)).toBe(true)
    expect(hitsBar(bar, 110.4, 'hollow', 0.5)).toBe(true)
    expect(hitsBar(bar, 89.6, 'candles', 0.5)).toBe(true)
    expect(hitsBar(bar, 111, 'candles', 0.5)).toBe(false)
    expect(hitsBar(bar, 89, 'candles', 0.5)).toBe(false)
  })

  it('线类图只画收盘价连成的线：只有点在收盘价附近才算，影线的位置不算', () => {
    for (const type of ['line', 'lineMarkers', 'step', 'area', 'hlcArea', 'baseline'] as const) {
      expect(hitsBar(bar, 105.3, type, 0.5), type).toBe(true)
      expect(hitsBar(bar, 95, type, 0.5), type).toBe(false)
    }
  })

  it('隐藏图型不画主图，点不中', () => {
    expect(hitsBar(bar, 100, 'hidden', 5)).toBe(false)
  })

  it('现价线：价格在现价上下容差里算点中', () => {
    expect(hitsLastPriceLine(105.2, 105, 0.5)).toBe(true)
    expect(hitsLastPriceLine(104.4, 105, 0.5)).toBe(false)
    expect(hitsLastPriceLine(105, 105, 0)).toBe(true)
  })
})

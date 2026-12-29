// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { pickEvent, seriesBars } from './EventSeriesChart'

describe('带事件旗的序列图（#2423）', () => {
  it('缺的点不给柱、不当 0：前一根记 gapAfter，横轴序号照原来的', () => {
    const bars = seriesBars([1, null, 3])
    expect(bars.map((bar) => [bar.time, bar.close, bar.gapAfter])).toEqual([
      [0, 1, true],
      [2, 3, undefined],
    ])
  })

  it('点旗头或列表里一行，做的是那一条的动作；别处的点击不做', () => {
    const first = vi.fn()
    const second = vi.fn()
    const events = [
      { index: 1, label: 'AI', onPick: first },
      { index: 1, label: 'Chips', onPick: second },
    ]
    pickEvent(events, 'mark:flag:0')
    pickEvent(events, 'mark:flag-row:1')
    pickEvent(events, 'mark:series:1')
    pickEvent(events, null)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })
})

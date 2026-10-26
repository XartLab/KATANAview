// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { drawingInterval } from './drawing-interval'

describe('drawingInterval', () => {
  it('时间柱：分钟是纯数字，小时折成分钟，其余带单位', () => {
    const frame = (timeframe: string) => drawingInterval({ barType: 'time', timeframe })
    expect(frame('M5')).toBe('5')
    expect(frame('M30')).toBe('30')
    expect(frame('H1')).toBe('60')
    expect(frame('H4')).toBe('240')
    expect(frame('S15')).toBe('15S')
    expect(frame('D1')).toBe('1D')
    expect(frame('W1')).toBe('1W')
    expect(frame('MN3')).toBe('3M')
  })

  it('没写 barType 按时间柱', () => {
    expect(drawingInterval({ timeframe: 'M5' })).toBe('5')
  })

  it('Tick 柱和 Range 柱按大小', () => {
    expect(drawingInterval({ barType: 'tick', barSize: 100 })).toBe('100T')
    expect(drawingInterval({ barType: 'range', barSize: 10 })).toBe('10R')
  })

  it('其余非时间柱和认不出的周期没有对应的行', () => {
    expect(drawingInterval({ barType: 'volume', barSize: 100 })).toBeUndefined()
    expect(drawingInterval({ barType: 'time', timeframe: 'X9' })).toBeUndefined()
  })
})

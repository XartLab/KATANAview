// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { frameTag } from './frame-tag'

describe('周期在按钮上的写法（照 TradingView）', () => {
  it('分钟小写 m、小时 h、秒 s，日周月大写；1 个日、周不写数字', () => {
    expect(['S45', 'M1', 'M5', 'M15', 'H1', 'H4', 'D', 'D3', 'W', 'W2', 'MN', 'MN3', 'Y'].map(frameTag)).toEqual([
      '45s',
      '1m',
      '5m',
      '15m',
      '1h',
      '4h',
      'D',
      '3D',
      'W',
      '2W',
      '1M',
      '3M',
      '1Y',
    ])
  })

  it('「M + 数字」的老写法没有了（M5 的 M 会被当成月，跟范围条的 1M 打架）；不认识的 id 原样返回', () => {
    for (const id of ['S5', 'M5', 'M30', 'H1']) expect(frameTag(id)).not.toMatch(/^M\d/)
    expect(frameTag('X9')).toBe('X9')
  })
})

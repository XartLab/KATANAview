// SPDX-License-Identifier: AGPL-3.0-only
import { themeTrend } from '@katanaview/market/cn-theme-trend'
import { describe, expect, it } from 'vite-plus/test'
import {
  changeText,
  countText,
  dayLabel,
  heatRows,
  liftText,
  matrixDays,
  membersOf,
  themeMembers,
  verdictTone,
} from './cn-theme-heat-model'

describe('题材升温退潮的写法', () => {
  it('矩阵 5 天按北京时间的交易日往前数，跳过休市（2026-09-25 中秋）', () => {
    // 2026-09-30 15:00 北京时间 = 07:00 UTC。
    expect(matrixDays(Date.parse('2026-09-30T07:00:00Z'))).toEqual([
      '2026-09-23',
      '2026-09-24',
      '2026-09-28',
      '2026-09-29',
      '2026-09-30',
    ])
    // UTC 还是前一天、北京已经是 10-08（节后第一个交易日）：按北京时间算。
    expect(matrixDays(Date.parse('2026-10-07T17:00:00Z')).at(-1)).toBe('2026-10-08')
    expect(dayLabel('2026-09-30')).toBe('09-30')
  })

  it('只数：整数原样、平均数一位、没有写「—」；变化写基准→当日，幅度带符号', () => {
    expect([countText(7), countText(7 / 3), countText(null)]).toEqual(['7', '2.3', '—'])
    const rising = themeTrend('A', [1, 2, 2, 2, 7])
    expect(changeText(rising)).toBe('1.8→7')
    expect(liftText(rising.lift)).toBe('+5.3')
    expect(liftText(-2)).toBe('\u22122')
    expect(liftText(0)).toBe('0')
    expect(changeText(themeTrend('B', [1, 1, 1, 1, null]))).toBe('—')
  })

  it('颜色只给升温、新晋（涨）与退潮（跌）', () => {
    expect(['rising', 'new', 'fading', 'flat', 'unknown'].map((v) => verdictTone(v as never))).toEqual([
      'up',
      'up',
      'down',
      undefined,
      undefined,
    ])
  })

  it('成员按顿号拆，找不到题材是 null；矩阵行没取到的天是 null（件不着色）', () => {
    expect(membersOf('甲、乙、 、丙')).toEqual(['甲', '乙', '丙'])
    const rows = [{ theme: 'A', count: 8, maxStreak: 3, leader: '甲', leaderSymbol: '600001.SH', members: '甲、乙' }]
    expect(themeMembers(rows, 'A')).toEqual({
      count: 8,
      maxStreak: 3,
      leader: '甲',
      leaderSymbol: '600001.SH',
      members: ['甲', '乙'],
    })
    expect(themeMembers(rows, 'B')).toBeNull()
    expect(heatRows([themeTrend('A', [1, null, 0])])[0]!.cells).toEqual([{ count: 1 }, null, { count: 0 }])
  })
})

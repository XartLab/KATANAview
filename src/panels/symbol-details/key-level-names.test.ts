// SPDX-License-Identifier: AGPL-3.0-only
import { computeKeyLevels, KEY_LEVEL_GROUPS, type Bar } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { levelGroupName, levelName } from './key-level-names'

// 价位名字：图表包给的每一种 id 都要有当前语言的名字，不许露出种类码。用一段够长、有缺口、有极值的日 K 把能出现的 id 凑齐。
const bars: Bar[] = Array.from({ length: 300 }, (_, index) => {
  const close =
    20 + 6 * Math.sin(index / 11) + 3 * Math.sin(index / 3) + (index === 150 ? 9 : 0) + (index > 150 ? 4 : 0)
  return {
    time: index * 86_400_000,
    open: close - 0.2,
    high: close + 0.7,
    low: close - 0.7,
    close,
    volume: 1000 + (index % 7) * 50,
  }
})

describe('关键价位的名字', () => {
  it('图表包每一种价位都有中文名，没有退回成种类码', () => {
    const levels = Object.values(computeKeyLevels(bars)).flat()
    const ids = new Set(levels.map((level) => level.id))
    expect(ids.size).toBeGreaterThan(15)
    for (const level of levels) {
      const name = levelName(level)
      expect(name, level.id).not.toBe(level.id)
      expect(name, level.id).toMatch(/[㐀-鿿]/)
    }
    for (const group of [...KEY_LEVEL_GROUPS, 'limit'] as const) expect(levelGroupName(group)).toMatch(/[㐀-鿿]/)
  })

  it('照 TSP 的中文名：枢轴位 P、压力位 R1、60 日新高、斐波那契 38.2%', () => {
    expect(levelName({ id: 'P', group: 'pivot', value: 1 })).toBe('枢轴位 P')
    expect(levelName({ id: 'R1', group: 'pivot', value: 1 })).toBe('压力位 R1')
    expect(levelName({ id: 'S3', group: 'pivot', value: 1 })).toBe('支撑位 S3')
    expect(levelName({ id: 'high60', group: 'extreme', value: 1 })).toBe('60 日新高')
    expect(levelName({ id: 'low250', group: 'extreme', value: 1 })).toBe('250 日新低')
    expect(levelName({ id: 'fib38.2', group: 'fib', value: 1 })).toBe('斐波那契 38.2%')
    expect(levelName({ id: 'keltner-upper', group: 'keltner_m', value: 1 })).toBe('Keltner 中期上轨')
  })

  it('切到英文显示英文', async () => {
    await activateLocale('en')
    try {
      expect(levelName({ id: 'limit-up', group: 'limit', value: 1 })).not.toMatch(/[㐀-鿿]/)
      expect(levelGroupName('limit')).not.toMatch(/[㐀-鿿]/)
    } finally {
      await activateLocale('zh-CN')
    }
  })
})

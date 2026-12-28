// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Settings } from '../../kit/types'
import {
  autoStep,
  autoStepAll,
  barOpenAt,
  fitSpeed,
  randomStart,
  replayBlocker,
  speedChoices,
  startAt,
  stepChoices,
  stepLabel,
} from './replay'
import { REPLAY_SPEEDS } from '../../../connections/sources/replay'

const MINUTE = 60_000
const DAY = 86_400_000
const time = (timeframe: string, extra: Settings = {}): Settings => ({ barType: 'time', timeframe, ...extra })

describe('回放周期', () => {
  it('分钟图：不大于图表周期，最小 1 分钟', () => {
    expect(stepChoices(time('M5'))).toEqual([MINUTE, 2 * MINUTE, 3 * MINUTE, 5 * MINUTE])
    expect(autoStep(time('M5'))).toBe(5 * MINUTE)
  })
  it('秒级图最小 1 秒', () => {
    expect(stepChoices(time('S1'))).toEqual([1000])
  })
  it('周线、月线只有 1 天', () => {
    expect(stepChoices(time('W'))).toEqual([DAY])
    expect(stepChoices(time('MN'))).toEqual([DAY])
    expect(autoStep(time('W'))).toBe(DAY)
  })
  it('全部图表自动选择取最大公约数', () => {
    expect(autoStepAll([time('M5'), time('M3')])).toBe(MINUTE)
    expect(autoStepAll([time('M15'), time('M5')])).toBe(5 * MINUTE)
    expect(autoStepAll([time('M5')])).toBe(5 * MINUTE)
  })
  it('写给人看', () => {
    expect(stepLabel(MINUTE)).toBe('1 分钟')
    expect(stepLabel(DAY)).toBe('1 日')
  })
})

describe('不支持回放的图型', () => {
  it('砖形图、范围图、足迹、TPO 给原因，普通图表没有', () => {
    expect(replayBlocker({ barType: 'renko' })).toContain('砖形图')
    expect(replayBlocker({ barType: 'range' })).toContain('范围图')
    expect(replayBlocker({ barType: 'linebreak' })).toContain('新价线图表')
    expect(replayBlocker({ barType: 'kagi' })).toContain('卡吉图')
    expect(replayBlocker({ barType: 'pnf' })).toContain('点数图')
    expect(replayBlocker({ chartType: 'footprint' })).toContain('足迹图')
    expect(replayBlocker({ chartType: 'tpo' })).toContain('TPO')
    expect(replayBlocker(time('M1'))).toBeNull()
  })
})

describe('起点', () => {
  const now = Date.UTC(2026, 9, 8, 3, 0)
  const first = Date.UTC(2024, 0, 1)
  it('落在哪根柱就是那根的开盘时间', () => {
    expect(barOpenAt(time('M5'), Date.UTC(2026, 9, 7, 12, 34, 56))).toBe(Date.UTC(2026, 9, 7, 12, 30))
    expect(barOpenAt(time('W'), Date.UTC(2026, 9, 7, 12))).toBe(Date.UTC(2026, 9, 5))
  })
  it('早于最早数据的日期用第一根可用的', () => {
    expect(startAt(time('M1'), Date.UTC(2020, 0, 1), first, now)).toBe(first)
  })
  it('不早于最新一根的给 null', () => {
    expect(startAt(time('M1'), now, first, now)).toBeNull()
    expect(startAt(time('M1'), now + DAY, first, now)).toBeNull()
  })
  it('随机起点落在最早与最新一根之间', () => {
    const low = randomStart(time('M1'), first, now, 0)
    const high = randomStart(time('M1'), first, now, 0.999999)
    expect(low).toBe(first)
    expect(high!).toBeLessThan(barOpenAt(time('M1'), now))
    expect(high!).toBeGreaterThan(low!)
  })
})

describe('速度档', () => {
  it('×60 及以下的档都给；×100、×300、×1000 只给秒级的回放周期（每秒不超过 1 小时市场时间）', () => {
    expect(speedChoices(1000, REPLAY_SPEEDS)).toEqual([1, 2, 5, 10, 30, 60, 100, 300, 1000])
    expect(speedChoices(5000, REPLAY_SPEEDS)).toEqual([1, 2, 5, 10, 30, 60, 100, 300])
    expect(speedChoices(60_000, REPLAY_SPEEDS)).toEqual([1, 2, 5, 10, 30, 60])
    expect(speedChoices(86_400_000, REPLAY_SPEEDS)).toEqual([1, 2, 5, 10, 30, 60])
  })
  it('换大了回放周期：用不了的速度退到能选的最快一档，能用的不动', () => {
    expect(fitSpeed(1000, 60_000, REPLAY_SPEEDS)).toBe(60)
    expect(fitSpeed(1000, 5000, REPLAY_SPEEDS)).toBe(300)
    expect(fitSpeed(30, 60_000, REPLAY_SPEEDS)).toBe(30)
    expect(fitSpeed(1000, 1000, REPLAY_SPEEDS)).toBe(1000)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_VISIBILITY, isVisibleOnInterval } from './types'

describe('绘图按周期可见（#2307）', () => {
  it('超过 59 秒的自定义秒周期按分钟那一行判：默认全开时看得见，关掉分钟行就看不见', () => {
    expect(isVisibleOnInterval(DEFAULT_VISIBILITY, '90S')).toBe(true)
    expect(isVisibleOnInterval(DEFAULT_VISIBILITY, '299S')).toBe(true)
    const minutesOff = { ...DEFAULT_VISIBILITY, minutes: { ...DEFAULT_VISIBILITY.minutes, on: false } }
    expect(isVisibleOnInterval(minutesOff, '90S')).toBe(false)
    // 59 秒及以下仍归秒那一行
    expect(isVisibleOnInterval(minutesOff, '45S')).toBe(true)
    const secondsOff = { ...DEFAULT_VISIBILITY, seconds: { ...DEFAULT_VISIBILITY.seconds, on: false } }
    expect(isVisibleOnInterval(secondsOff, '45S')).toBe(false)
    expect(isVisibleOnInterval(secondsOff, '90S')).toBe(true)
  })
})

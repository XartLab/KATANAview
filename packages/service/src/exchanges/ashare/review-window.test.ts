// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { windowEnd } from './review-window.ts'

const at = (text: string) => Date.parse(`${text}+08:00`)

describe('复盘窗口的末日', () => {
  it('不写 date：今天 15:05 以后是今天，以前与休市日是前一个交易日', () => {
    expect(windowEnd(at('2026-11-27T16:00:00'))).toBe('2026-11-27')
    expect(windowEnd(at('2026-11-27T10:00:00'))).toBe('2026-11-26')
    expect(windowEnd(at('2026-11-28T10:00:00'))).toBe('2026-11-27')
  })

  it('写了 date：往前截到它；晚于最近已收盘的当它；周末取前一个交易日', () => {
    const now = at('2026-11-27T16:00:00')
    expect(windowEnd(now, '2026-11-25')).toBe('2026-11-25')
    expect(windowEnd(now, '2026-12-30')).toBe('2026-11-27')
    expect(windowEnd(now, '2026-11-22')).toBe('2026-11-20')
  })
})

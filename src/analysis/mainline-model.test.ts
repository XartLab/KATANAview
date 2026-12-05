// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { shownDay } from './mainline-model'

const day = (date: string) => ({ date, covered: true, missing: null, note: null })

describe('展开的行看哪一天', () => {
  const days = ['2026-09-24', '2026-09-25', '2026-09-28', '2026-09-29', '2026-09-30'].map(day)
  const ranks = [3, null, 1, 2, null]

  it('点过的那天在窗口里且在榜：用它', () => {
    expect(shownDay('2026-09-24', ranks, days)).toBe('2026-09-24')
  })

  it('30 日窗口点了较早的一格再切到 5 日：那天不在窗口里，退回窗口里最后一次在榜的那天（#2690 Codex P2）', () => {
    expect(shownDay('2026-09-01', ranks, days)).toBe('2026-09-29')
  })

  it('点过的那天在窗口里但这个题材不在榜：同样退回', () => {
    expect(shownDay('2026-09-25', ranks, days)).toBe('2026-09-29')
  })

  it('没点过：窗口里最后一次在榜；一天都不在榜是 null', () => {
    expect(shownDay(undefined, ranks, days)).toBe('2026-09-29')
    expect(shownDay(undefined, [null, null, null, null, null], days)).toBeNull()
  })
})

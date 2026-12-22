// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { highestText } from './ThemeCardsView'

// 题材卡卡头补最强的几天几板（#3004）：胶囊上的字怎么拼。

describe('题材卡的最高几天几板', () => {
  const highest = (boards: number) => `${boards}板`
  const daysBoards = (days: number, boards: number) => `${days}天${boards}板`
  it('最高连板两板以上写它，断过板的几天几板接在后面；连板的不重复写；都没有不画', () => {
    expect(highestText(highest, daysBoards, 3, { days: 5, boards: 4 })).toBe('3板 · 5天4板')
    expect(highestText(highest, daysBoards, 3, { days: 3, boards: 3 })).toBe('3板')
    expect(highestText(highest, daysBoards, 1, { days: 3, boards: 2 })).toBe('3天2板')
    expect(highestText(highest, daysBoards, 1, { days: 1, boards: 1 })).toBeNull()
    expect(highestText(highest, daysBoards, null, null)).toBeNull()
  })
})

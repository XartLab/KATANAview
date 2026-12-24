// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { highestText } from './ThemeCardsView'

// 题材卡卡头补最强的几天几板（#3004）：胶囊上的字怎么拼。

describe('题材卡的最高几天几板', () => {
  const highest = (boards: number) => `${boards}板`
  const daysBoards = (days: number, boards: number) => `${days}天${boards}板`
  it('写这张卡最强的一轮：几天几板的板数比最高连板多就写它，同板数连板强；只写一个；都不到两板不画', () => {
    expect(highestText(highest, daysBoards, 4, { days: 10, boards: 9 })).toBe('10天9板')
    expect(highestText(highest, daysBoards, 4, { days: 5, boards: 4 })).toBe('4板')
    expect(highestText(highest, daysBoards, 3, { days: 3, boards: 3 })).toBe('3板')
    expect(highestText(highest, daysBoards, 1, { days: 3, boards: 2 })).toBe('3天2板')
    expect(highestText(highest, daysBoards, 1, { days: 2, boards: 1 })).toBeNull()
    expect(highestText(highest, daysBoards, null, null)).toBeNull()
  })
})

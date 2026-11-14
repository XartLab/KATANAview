// SPDX-License-Identifier: AGPL-3.0-only
// 题材热点（cn.themes）的金样例：一小份手写的涨停原因，期望值逐项手算。
import { describe, expect, it } from 'vite-plus/test'
import { cnThemeMatrixRows, cnThemeRows, streakOfLabel, themeMatrixDays, themesOfReasons } from './cn-themes'
import { CN_THEMES } from './wire/cn/themes'

const row = (symbol: string, reasons: string | null, streakLabel: string | null, firstSealedAt: number | null) => ({
  symbol,
  name: `N${symbol}`,
  reasons,
  streakLabel,
  firstSealedAt,
})

describe('streakLabel 的写法', () => {
  it('同花顺的「首板」「N天M板」取 M；本机假上游与模拟源的 first、N/M 取斜杠后面；认不出算 1', () => {
    expect(streakOfLabel('首板')).toBe(1)
    expect(streakOfLabel('3天2板')).toBe(2)
    expect(streakOfLabel('5天5板')).toBe(5)
    expect(streakOfLabel('first')).toBe(1)
    expect(streakOfLabel('3/3')).toBe(3)
    expect(streakOfLabel('')).toBe(1)
    expect(streakOfLabel(null)).toBe(1)
    expect(streakOfLabel(undefined)).toBe(1)
    expect(streakOfLabel('abc')).toBe(1)
  })
})

describe('原因拆题材', () => {
  it('按「+」拆、trim、去空、同一只票里去重', () => {
    expect(themesOfReasons('日用陶瓷+锆钛精炼+摘帽')).toEqual(['日用陶瓷', '锆钛精炼', '摘帽'])
    expect(themesOfReasons(' A + B ++ A +')).toEqual(['A', 'B'])
    expect(themesOfReasons(null)).toEqual([])
    expect(themesOfReasons('')).toEqual([])
  })
})

// A：机器人+芯片，3 板，300 先封。B：机器人，2 板，100。C：机器人+机器人（同票重复），首板，200。D：芯片，首板，50。
// E：新能源，首板，400。F：固态电池，首板，400（和 E 同数同时刻，按题材名排）。G：没有原因，不进任何题材。
const ROWS = [
  row('A', '机器人+芯片', '3天3板', 300),
  row('B', '机器人', '2天2板', 100),
  row('C', '机器人+机器人', '首板', 200),
  row('D', '芯片', '首板', 50),
  row('E', '新能源', '首板', 400),
  row('F', '固态电池', '首板', 400),
  row('G', null, '首板', 10),
]

describe('cnThemeRows', () => {
  it('按只数从多到少，同数按首封早的在前，再按题材名；rank 从 1 起', () => {
    const rows = cnThemeRows(ROWS)
    expect(rows.map((item) => [item.rank, item.theme, item.count])).toEqual([
      [1, '机器人', 3],
      [2, '芯片', 2],
      [3, '固态电池', 1],
      [4, '新能源', 1],
    ])
  })

  it('同一只票里重复的题材只算一次；没有原因的票不进任何题材', () => {
    const rows = cnThemeRows(ROWS)
    expect(rows.find((item) => item.theme === '机器人')?.count).toBe(3)
    expect(rows.reduce((sum, item) => sum + Number(item.count), 0)).toBe(7)
  })

  it('最高连板、龙头（连板最高，同高取首封最早）、最早首封、成员（连板高到低、首封早到晚）', () => {
    const [robots, chips] = cnThemeRows(ROWS)
    expect(robots).toEqual({
      rank: 1,
      theme: '机器人',
      count: 3,
      maxStreak: 3,
      leader: 'NA',
      leaderSymbol: 'A',
      firstSealedAt: 100,
      members: 'NA、NB、NC',
    })
    expect(chips).toMatchObject({ maxStreak: 3, leader: 'NA', firstSealedAt: 50, members: 'NA、ND' })
  })

  it('连板同高时龙头是首封最早的；没有首封时刻的排最后', () => {
    const [tie] = cnThemeRows([
      row('X', 'T', '2天2板', 500),
      row('Y', 'T', '2天2板', 200),
      row('Z', 'T', '2天2板', null),
    ])
    expect(tie).toMatchObject({ leaderSymbol: 'Y', firstSealedAt: 200, members: 'NY、NX、NZ' })
    const [none] = cnThemeRows([row('X', 'T', '首板', null)])
    expect(none).toMatchObject({ firstSealedAt: null, maxStreak: 1 })
  })

  it('members 最多 6 个名字，count 仍是全部只数', () => {
    const many = Array.from({ length: 8 }, (_, index) => row(`S${index}`, 'T', '首板', 100 + index))
    const [theme] = cnThemeRows(many)
    expect(theme.count).toBe(8)
    expect(theme.members).toBe('NS0、NS1、NS2、NS3、NS4、NS5')
  })

  it('空表是空表；行的列和标准定义一一对上', () => {
    expect(cnThemeRows([])).toEqual([])
    for (const item of cnThemeRows(ROWS))
      expect(Object.keys(item).sort()).toEqual(CN_THEMES.fields.map((field) => field.name).sort())
  })
})

describe('cnThemeMatrixRows', () => {
  const day = (...reasons: string[]) =>
    reasons.map((text, index) => ({
      symbol: `00000${index}`,
      name: `票${index}`,
      streakLabel: 'first',
      firstSealedAt: index,
      reasons: text,
    }))

  it('一个题材一行，5 天的只数旧到新排，取不到的那天是空', () => {
    const rows = cnThemeMatrixRows([null, day('A+B', 'A'), day('A'), day('B'), day('A')])
    expect(rows[0]).toEqual({ theme: 'A', day1: null, day2: 2, day3: 1, day4: 0, day5: 1, total: 4 })
    expect(rows[1]).toMatchObject({ theme: 'B', day1: null, day2: 1, day3: 0, day4: 1, day5: 0, total: 2 })
  })

  it('themeMatrixDays 往前数 5 个交易日，跳过周末', () => {
    expect(themeMatrixDays('2026-09-30')).toEqual([
      '2026-09-23',
      '2026-09-24',
      '2026-09-28',
      '2026-09-29',
      '2026-09-30',
    ])
  })
})

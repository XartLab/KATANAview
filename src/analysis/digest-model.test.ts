// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { blkText, columnDomain, compareItemsOf, compareTally, digestRows, themeMembers } from './digest-model'

const row = (date: string, over: Record<string, unknown> = {}) => ({
  date,
  rising: 3000,
  unchanged: 100,
  falling: 2000,
  limitUp: 40,
  limitDown: 5,
  broken: 10,
  brokenRate: 0.2,
  sealRate: 0.8,
  maxStreak: 4,
  prevLimitUpChange: 0.015,
  amount: 1e12,
  amountChange: 0.05,
  newHigh100: 60,
  newLow100: 12,
  shChange: 0.005,
  szChange: -0.003,
  cybChange: 0.012,
  emotionScore: 60,
  theme1: 'AI',
  theme1Count: 9,
  theme2: null,
  theme2Count: null,
  theme3: null,
  theme3Count: null,
  missing: null,
  ...over,
})

describe('digestRows', () => {
  it('按日期从早到晚，题材收成标签（空的不要）', () => {
    const rows = digestRows([row('2026-12-03'), row('2026-12-02', { theme2: '机器人', theme2Count: 3 })])
    expect(rows.map((r) => r.date)).toEqual(['2026-12-02', '2026-12-03'])
    expect(rows[0]!.themes).toEqual([
      { name: 'AI', count: 9 },
      { name: '机器人', count: 3 },
    ])
    expect(rows[1]!.themes).toHaveLength(1)
  })

  it('PIT：复盘往日时那天之后的行不画', () => {
    const rows = digestRows([row('2026-12-01'), row('2026-12-02'), row('2026-12-03')], '2026-12-02')
    expect(rows.map((r) => r.date)).toEqual(['2026-12-01', '2026-12-02'])
  })

  it('缺的数是 null，不当 0', () => {
    const [only] = digestRows([row('2026-12-02', { limitUp: null, emotionScore: undefined })])
    expect(only!.limitUp).toBeNull()
    expect(only!.emotionScore).toBeNull()
  })
})

describe('今昨对比', () => {
  it('读 cn.closeCompare 的行：认不出的种类丢掉，总评数变好、变差、判不了', () => {
    const items = compareItemsOf([
      { key: 'limitUp', kind: 'count', today: 50, before: 40, delta: 10, verdict: 'better', date: '2026-12-04' },
      { key: 'limitDown', kind: 'count', today: 9, before: 5, delta: 4, verdict: 'worse' },
      { key: 'rising', kind: 'count', today: null, before: 3000, delta: null, verdict: null },
      { key: 'odd', kind: 'weird' },
    ])
    expect(items.map((item) => item.key)).toEqual(['limitUp', 'limitDown', 'rising'])
    expect(items[0]!.date).toBe('2026-12-04')
    expect(compareTally(items)).toEqual({ better: 1, worse: 1, unknown: 1 })
  })
})

describe('强度淡底的范围', () => {
  it('至少两个不同的数才有范围', () => {
    const rows = digestRows([row('2026-12-01', { limitUp: 10 }), row('2026-12-02', { limitUp: 30 })])
    expect(columnDomain(rows, 'limitUp')).toEqual([10, 30])
    expect(columnDomain(rows.slice(0, 1), 'limitUp')).toBeNull()
    expect(columnDomain(rows, 'maxStreak')).toBeNull()
  })
})

describe('通达信 .blk', () => {
  it('沪 1、深 0、北 2 加 6 位代码，Windows 换行，去重；认不出的列出来', () => {
    const { text, skipped } = blkText(['600519.XSHG', '000001.XSHE', '920001.BJSE', '600519.XSHG', 'AAPL'])
    expect(text).toBe('1600519\r\n0000001\r\n2920001\r\n')
    expect(skipped).toEqual(['AAPL'])
    expect(blkText([]).text).toBe('')
  })
})

describe('题材的个股', () => {
  it('原因按「+」拆、整名对上；按首封早到晚', () => {
    const reasons = [
      { symbol: '600001.XSHG', name: '甲', reasons: 'AI+机器人', streakLabel: '2天2板', firstSealedAt: 2 },
      { symbol: '600002.XSHG', name: '乙', reasons: 'AI 大模型', streakLabel: '首板', firstSealedAt: 1 },
      { symbol: '600003.XSHG', name: '丙', reasons: '算力+AI', streakLabel: '首板', firstSealedAt: 1 },
    ]
    expect(themeMembers(reasons, 'AI').map((m) => m.name)).toEqual(['丙', '甲'])
  })
})

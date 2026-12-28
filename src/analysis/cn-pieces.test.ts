// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { boardOf, parseStreakLabel, splitThemes, staleIn, streakOf, themeCardsOf, timelineItems } from './cn-pieces'
import { cnAmountText, formatValue } from './format'
import { ruleFor } from './table-rows'

// 2026-09-30 09:36:12 北京时间 = 01:36:12 UTC
const AT = Date.parse('2026-09-30T01:36:12Z')
const ZONE = 'Asia/Shanghai'

describe('连板文字：模拟源的写法', () => {
  it("'first' 与 n/n（斜杠后面是板数）认得出，题材卡成员不再一排「—」", () => {
    expect(parseStreakLabel('first')).toEqual({ boards: 1 })
    expect(parseStreakLabel('3/3')).toEqual({ boards: 3 })
    expect(parseStreakLabel('0/0')).toBeNull()
    expect(streakOf('2/2')).toEqual({ boards: 2 })
  })
})

describe('连板文字', () => {
  it('首板、几板、几天几板认得出，别的认不出（原文照写）', () => {
    expect(parseStreakLabel('首板')).toEqual({ boards: 1 })
    expect(parseStreakLabel('2板')).toEqual({ boards: 2 })
    expect(parseStreakLabel('2连板')).toEqual({ boards: 2 })
    expect(parseStreakLabel('3天2板')).toEqual({ boards: 2, days: 3 })
    expect(parseStreakLabel('持续上榜')).toBeNull()
    expect(streakOf(3)).toBe(3)
    expect(streakOf(0)).toBeNull()
    expect(streakOf('首板涨停')).toBeNull()
    expect(streakOf(undefined)).toBeNull()
  })
})

describe('板块与题材', () => {
  it('创业板、科创板、北交所按代码认，ST 按名称认；认不出代码是 null', () => {
    expect(boardOf('300750.XSHE')).toBe('gem')
    expect(boardOf('688981.XSHG')).toBe('star')
    expect(boardOf('830799.BJ')).toBe('bj')
    expect(boardOf('600519.XSHG')).toBe('main')
    expect(boardOf('600519.XSHG', '*ST 某某')).toBe('st')
    expect(boardOf('BTC')).toBeNull()
  })
  it('涨停原因按「+」拆成题材，去空去重', () => {
    expect(splitThemes('日用陶瓷+锆钛精炼+摘帽+日用陶瓷+')).toEqual(['日用陶瓷', '锆钛精炼', '摘帽'])
    expect(splitThemes('')).toEqual([])
    expect(splitThemes(undefined)).toEqual([])
  })
})

describe('题材卡与涨停时间线的数据', () => {
  const reasons = [
    { symbol: 'A', name: '甲', firstSealedAt: AT + 60_000, streakLabel: '2板', reasons: '机器人+减速器' },
    { symbol: 'B', name: '乙', firstSealedAt: AT, streakLabel: '首板', reasons: '机器人' },
    { symbol: 'C', name: '丙', firstSealedAt: AT + 120_000, streakLabel: '3天2板', reasons: '光伏' },
  ]
  const themes = [
    { theme: '机器人', count: 2, maxStreak: 2 },
    { theme: '光伏', count: 1, maxStreak: 2 },
    { theme: '没成员', count: 0, maxStreak: 0 },
  ]
  const memberFields = {
    code: 'symbol',
    name: 'name',
    time: 'firstSealedAt',
    streak: 'streakLabel',
    reasons: 'reasons',
  }

  it('成员按首封早到晚；催化取龙头（连板最高）的涨停原因，带来源；没有成员的题材成员空、催化是空', () => {
    const cards = themeCardsOf(
      themes,
      reasons,
      { theme: 'theme', count: 'count', highest: 'maxStreak' },
      memberFields,
      ZONE,
      '涨停原因 · 测试源',
    )
    expect(cards.map((card) => card.name)).toEqual(['机器人', '光伏', '没成员'])
    expect(cards[0]?.members.map((member) => [member.code, member.time])).toEqual([
      ['B', '09:36:12'],
      ['A', '09:37:12'],
    ])
    expect(cards[0]?.catalyst).toEqual({ text: '机器人+减速器', source: '涨停原因 · 测试源' })
    expect(cards[0]?.limitUpCount).toBe(2)
    expect(cards[2]?.members).toEqual([])
    expect(cards[2]?.catalyst).toBeNull()
  })

  it('时间线：时刻按交易所时区写，成交额按代码补、补不到是 null，板块按代码认', () => {
    const items = timelineItems(
      [...reasons, { ...reasons[0] }],
      { code: 'symbol', name: 'name', time: 'firstSealedAt', streak: 'streakLabel', themes: 'reasons' },
      ZONE,
      { rows: [{ symbol: 'A', amount: 123_000_000 }], codeField: 'symbol', amountField: 'amount' },
    )
    expect(items).toHaveLength(3)
    expect(items[0]).toMatchObject({ code: 'A', time: '09:37:12', amount: 123_000_000, streak: { boards: 2 } })
    expect(items[0]?.themes).toEqual(['机器人', '减速器'])
    expect(items[1]?.amount).toBeNull()
    expect(items[2]?.streak).toEqual({ boards: 2, days: 3 })
  })
})

describe('A 股金额写万 / 亿', () => {
  it('cnAmount 与 A 股表里的 compact 写万 / 亿，别的市场不动；负数用 −，signed 的正数带 +', () => {
    expect(formatValue(491_000_000, 'cnAmount').text).toBe('4.91亿')
    expect(formatValue(49_100_000, 'compact', { cn: true }).text).toBe('4,910万')
    expect(formatValue(49_100_000, 'compact').text).toBe('49.1M')
    expect(formatValue(1_000_000_000, 'compact').text).toBe('1.0B')
    expect(formatValue(-123_456_789, 'cnAmount').text).toBe('−1.23亿')
    expect(formatValue(5_000_000, 'cnAmount', { signed: true })).toMatchObject({ text: '+500万', tone: 'up' })
    expect(formatValue(undefined, 'cnAmount').text).toBe('—')
    expect(cnAmountText(0)).toBe('0')
  })
})

describe('列的规则上色', () => {
  const rules = [
    { gte: 100_000_000, tone: 'up' as const, fill: true },
    { lt: 0, tone: 'down' as const },
  ]
  it('第一条满足的生效；不是数、没有满足的没有规则', () => {
    expect(ruleFor(rules, 150_000_000)).toMatchObject({ tone: 'up', fill: true })
    expect(ruleFor(rules, -1)).toMatchObject({ tone: 'down' })
    expect(ruleFor(rules, 50)).toBeUndefined()
    expect(ruleFor(rules, null)).toBeUndefined()
    expect(ruleFor(undefined, 1)).toBeUndefined()
  })
  it('同一条里写几个条件要都满足', () => {
    expect(ruleFor([{ gt: 0, lte: 10, tone: 'up' }], 10)).toBeDefined()
    expect(ruleFor([{ gt: 0, lte: 10, tone: 'up' }], 11)).toBeUndefined()
    expect(ruleFor([{ gt: 0, lte: 10, tone: 'up' }], 0)).toBeUndefined()
  })
})

describe('A 股件的停住说明（#2874）', () => {
  it('从 field 给的 { stale, value } 或停住的表里取第一个；都没停住是 undefined', () => {
    const stale = { at: AT, reason: { id: 'x', message: '上游超时' } }
    expect(staleIn([1950, undefined, { stale, value: 2650 }])).toBe(stale)
    expect(staleIn([{ rows: [], fields: [], stale }])).toBe(stale)
    expect(staleIn([1950, { rows: [], fields: [] }, null])).toBeUndefined()
  })
})

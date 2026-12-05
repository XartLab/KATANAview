// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { cnDailyDigestRows, type CnDigestExtras } from './cn-daily-digest'
import { CN_DAILY_DIGEST } from './wire/cn/digest'

const day = (date: string, over: Record<string, unknown> = {}) => ({
  date,
  limitUp: 40,
  limitDown: 5,
  broken: 10,
  sealRate: 80,
  maxStreak: 4,
  prevLimitUpChange: 1.5,
  rising: 3000,
  unchanged: 100,
  falling: 2000,
  amount: 1e12,
  newHigh100: 60,
  missing: null,
  ...over,
})

const extra = (over: Partial<CnDigestExtras> = {}): CnDigestExtras => ({
  newLow100: 12,
  indices: { sh: 0.5, sz: -0.3, cyb: 1.2 },
  emotionScore: 66,
  themes: [
    { theme: 'AI', count: 9 },
    { theme: '机器人', count: 5 },
  ],
  missing: [],
  ...over,
})

describe('cnDailyDigestRows', () => {
  it('列与标准定义一一对上；炸板率、较前日成交额由前一天算', () => {
    const history = [day('2026-12-01', { amount: 8e11 }), day('2026-12-02')]
    const extras = new Map([
      ['2026-12-01', extra()],
      ['2026-12-02', extra()],
    ])
    const rows = cnDailyDigestRows(history, extras, '2026-12-02', 1)
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(Object.keys(row!).toSorted()).toEqual(CN_DAILY_DIGEST.fields.map((f) => f.name).toSorted())
    expect(row!.brokenRate).toBe(20)
    expect(row!.amountChange).toBe(25)
    expect(row!.theme1).toBe('AI')
    expect(row!.theme2Count).toBe(5)
    expect(row!.theme3).toBeNull()
    expect(row!.theme3Count).toBeNull()
    expect(row!.shChange).toBe(0.5)
  })

  it('PIT：终点之后的行不出现，也不拿来算较前日', () => {
    const history = [day('2026-12-01', { amount: 5e11 }), day('2026-12-02'), day('2026-12-03', { amount: 9e12 })]
    const rows = cnDailyDigestRows(history, new Map(), '2026-12-02', 5)
    expect(rows.map((r) => r.date)).toEqual(['2026-12-01', '2026-12-02'])
    expect(rows.at(-1)!.amountChange).toBe(100)
  })

  it('缺数照实断开：前一天没有成交额、当天没有派生时是 null 并写原因，不写 0', () => {
    const history = [day('2026-12-01', { amount: null, missing: 'no breadth' }), day('2026-12-02')]
    const extras = new Map([['2026-12-02', extra({ indices: null, emotionScore: null, missing: ['没有温度存档'] })]])
    const rows = cnDailyDigestRows(history, extras, '2026-12-02', 2)
    expect(rows[0]!.amountChange).toBeNull()
    expect(rows[0]!.newLow100).toBeNull()
    expect(rows[0]!.missing).toContain('no breadth')
    expect(rows[1]!.amountChange).toBeNull()
    expect(rows[1]!.shChange).toBeNull()
    expect(rows[1]!.emotionScore).toBeNull()
    expect(rows[1]!.missing).toBe('没有温度存档')
  })

  it('涨停与炸板都是 0 时炸板率是 null（不除零）', () => {
    const rows = cnDailyDigestRows([day('2026-12-02', { limitUp: 0, broken: 0 })], new Map(), '2026-12-02', 1)
    expect(rows[0]!.brokenRate).toBeNull()
  })
})

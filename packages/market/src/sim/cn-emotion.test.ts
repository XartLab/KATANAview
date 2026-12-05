// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnEmotionDay } from '../cn-emotion-curves'
import { previousTradingDay } from '../rules'
import { simEmotionBars, simEmotionDay } from './cn-emotion'
import { querySimCnHistory } from './cn-history'

const clock = { now: () => Date.parse('2026-11-20T09:00:00Z') }

describe('模拟情绪曲线（#2703）', () => {
  it('同一天取两次逐项相等，四项都有数，大面、大肉、连板都看得到', () => {
    expect(simEmotionDay('2026-11-20')).toEqual(simEmotionDay('2026-11-20'))
    let loss = 0
    let gain = 0
    let height = 0
    let date = '2026-11-20'
    for (let day = 0; day < 30; day++) {
      const result = simEmotionDay(date)
      loss += result.bigLoss
      gain += result.bigGain
      height = Math.max(height, result.latestHeight ?? 0)
      expect(result.pressureHeight).not.toBeNull()
      date = previousTradingDay(date, 'cn')
    }
    expect(loss).toBeGreaterThan(0)
    expect(gain).toBeGreaterThan(0)
    expect(height).toBeGreaterThanOrEqual(2)
  })

  it('昨日连板由前几天的形状数出来：今天的昨日连板 = 昨天收涨停时的连板', () => {
    const today = simEmotionBars('2026-11-20')
    const yesterday = simEmotionDay(previousTradingDay('2026-11-20', 'cn'))
    for (const member of yesterday.members.filter((item) => item.limitUpClose)) {
      const bar = today.find((item) => item.symbol === member.symbol)!
      expect(bar.prevStreak).toBe((member.prevStreak ?? 0) + 1)
    }
  })

  it('情绪走势的三列与明细是同一份（家数 = 明细里对应标记的行数），缺档那天是 null', async () => {
    const history = await querySimCnHistory(clock, 'cn.sentimentHistory', { days: 5, date: '2026-11-20' })
    const last = history.rows.at(-1)!
    const stocks = await querySimCnHistory(clock, 'cn.emotionStocks', { date: '2026-11-20' })
    expect(last.bigLoss).toBe(stocks.rows.filter((row) => row.bigLoss === true).length)
    expect(last.bigGain).toBe(stocks.rows.filter((row) => row.bigGain === true).length)
    expect(last.pressureHeight).toBe(cnEmotionDay(simEmotionBars('2026-11-20'), { date: '2026-11-20' }).pressureHeight)
    const gap = history.rows.at(-2)!
    expect([gap.bigLoss, gap.bigGain, gap.pressureHeight]).toEqual([null, null, null])
  })
})

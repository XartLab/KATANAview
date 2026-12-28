// SPDX-License-Identifier: AGPL-3.0-only
// 模拟情绪曲线：家数等于明细里对应标记的只数，情绪走势的三列跟同一天的明细对得上，同一刻取两次一样。
import { hasNativeEngine } from '@katanaview/data-engine'
import { querySimCnHistory } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import { querySimCnEmotion, withSimEmotion } from './sim-ashare-emotion.ts'

const clock = { now: () => Date.parse('2026-12-18T16:00:00+08:00') }

describe.skipIf(!hasNativeEngine())('模拟情绪曲线', () => {
  it('明细与情绪走势同一份：家数 = 标记只数，近 30 天里有大面也有大肉', async () => {
    const history = withSimEmotion(await querySimCnHistory(clock, 'cn.sentimentHistory', { days: 30 }))
    const last = history.rows.at(-1)!
    const members = await querySimCnEmotion(clock, { date: String(last.date) })
    expect(members.rows.filter((row) => row.bigLoss).length).toBe(last.bigLoss)
    expect(members.rows.filter((row) => row.bigGain).length).toBe(last.bigGain)
    expect(history.rows.some((row) => Number(row.bigLoss) > 0)).toBe(true)
    expect(history.rows.some((row) => Number(row.bigGain) > 0)).toBe(true)
    expect(history.rows.every((row) => row.pressureHeight === null || Number(row.pressureHeight) >= 0)).toBe(true)
    expect(await querySimCnEmotion(clock, { date: String(last.date) })).toEqual(members)
  })
})

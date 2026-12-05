// SPDX-License-Identifier: AGPL-3.0-only
// 复盘四段（#2704）的金样例：cn-recap-sessions.vectors.json 里的期望值是按文件头的口径手算的（每段起点、段末、最高最低、
// 累计额相减），不是跑实现得来的。
import { describe, expect, it } from 'vite-plus/test'
import { recapSessions, sessionOfMinute, sessionOfSecond, type RecapInput } from './cn-recap-sessions'
import vectors from './cn-recap-sessions.vectors.json'

describe('复盘四段（#2704）', () => {
  it.each(vectors)('金样例：$name', ({ input, expected }) => {
    expect(recapSessions(input as RecapInput)).toEqual(expected)
  })

  it('点与异动的归段边界：开盘段含 09:30 与竞价里的异动，10:00 那一点属开盘、10:00:00 的异动属上午，午休里的异动算上午', () => {
    expect([569, 570, 600, 601, 690, 700, 780, 870, 871, 900, 901].map(sessionOfMinute)).toEqual([
      null,
      'open',
      'open',
      'morning',
      'morning',
      null,
      'afternoon',
      'afternoon',
      'close',
      'close',
      null,
    ])
    expect([33_300, 35_999, 36_000, 45_000, 52_199, 52_200, 54_000, 54_001].map(sessionOfSecond)).toEqual([
      'open',
      'open',
      'morning',
      'morning',
      'afternoon',
      'close',
      'close',
      null,
    ])
  })

  it('午后整段没有点、尾盘却有（上游缺了一段）：午后记 gap，不当成还没到，全天形态不给', () => {
    const point = (minute: number, price: number) => ({ minute, price, cumAmount: null, prevCumAmount: null })
    const day = recapSessions({
      indices: [
        { symbol: 'A', prevClose: 10, points: [point(570, 10), point(600, 10), point(690, 10), point(900, 10.2)] },
      ],
      turnover: [],
      events: [],
    })
    expect(day.sessions.map((session) => session.state)).toEqual(['done', 'done', 'gap', 'done'])
    expect(day.sessions[2]!.indices[0]!.change).toBeNull()
    expect(day.shape).toBeNull()
    // 尾盘的起点是午后之前最后一点（11:30），不是昨收。
    expect(day.sessions[3]!.indices[0]!.change).toBe(2)
    expect(day.sessions[0]!.limitUps).toBe(0)
  })
})

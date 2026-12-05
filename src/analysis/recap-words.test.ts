// SPDX-License-Identifier: AGPL-3.0-only
import type { RecapDay, RecapSession } from '@katanaview/market/cn-recap-sessions'
import { describe, expect, it } from 'vite-plus/test'
import { daySentence, sessionSentence } from './recap-words'

// 复盘四段的句子（#2704）：由结构化结论拼，同一份结论永远同一句；段内涨跌的数在卡上的读数里，句子不再写（同屏不重复）。
const session = (patch: Partial<RecapSession>): RecapSession => ({
  id: 'open',
  state: 'done',
  indices: [{ symbol: '000001.XSHG', change: 0.5, amplitude: 1 }],
  trend: 'up',
  leader: null,
  split: false,
  amount: 1,
  share: 0.28,
  shareRate: 0.009333,
  vsPrev: 0.25,
  volume: 'heavier',
  limitUps: 0,
  broken: 0,
  movers: [],
  ...patch,
})

describe('复盘四段的句子（#2704）', () => {
  it('成交占比与比昨天、谁领涨领跌（不写数）、分化、涨停炸板（是 0 的不写）', () => {
    expect(
      sessionSentence(
        session({ leader: { symbol: '399006.XSHE', change: -1.2, role: 'down' }, split: true, limitUps: 3, broken: 6 }),
        true,
      ),
    ).toBe('成交占全天 28%（每分钟 0.93%），比昨天同段放量 25%，创业板领跌，指数分化，涨停 3 家、炸板 6 家。')
    expect(sessionSentence(session({ vsPrev: -0.0625, volume: 'similar', broken: 2 }), true)).toBe(
      '成交占全天 28%（每分钟 0.93%），与昨天同段持平，指数窄幅横盘，炸板 2 家。',
    )
    expect(sessionSentence(session({ vsPrev: -0.5, volume: 'lighter', limitUps: null, broken: null }), true)).toBe(
      '成交占全天 28%（每分钟 0.93%），比昨天同段缩量 50%，指数窄幅横盘。',
    )
  })

  it('盘中写「占至今」「这段还在走」；没到、缺分时照实写', () => {
    expect(
      sessionSentence(session({ state: 'partial', share: null, shareRate: null, vsPrev: null, volume: null }), false),
    ).toBe('成交额取不到，指数窄幅横盘，这段还在走。')
    expect(sessionSentence(session({ share: 0.5, shareRate: null }), false)).toBe(
      '成交占至今 50%，比昨天同段放量 25%，指数窄幅横盘。',
    )
    expect(sessionSentence(session({ state: 'pending' }), false)).toBe('还没到这一段。')
    expect(sessionSentence(session({ state: 'gap' }), true)).toBe('这一段没有分时（上游缺了），不解读。')
  })

  const day = (patch: Partial<RecapDay>): RecapDay => ({
    sessions: [],
    through: 'close',
    shape: 'fade',
    day: [{ symbol: '000001.XSHG', change: -0.5, amplitude: 4 }],
    strongest: { symbol: '399006.XSHE', change: 0.25 },
    weakest: { symbol: '000001.XSHG', change: -0.5 },
    busiest: 'open',
    brokenPeak: 'close',
    ...patch,
  })

  it('一句话总结：形态、最强最弱、成交最密的一段、炸板多在哪段；不写报头已有的全天涨跌', () => {
    expect(daySentence(day({}))).toBe(
      '上证冲高回落，创业板最强、上证最弱，按每分钟算成交最密在开盘半小时，炸板多在尾盘半小时。',
    )
    expect(
      daySentence(day({ shape: null, through: 'morning', strongest: null, weakest: null, brokenPeak: null })),
    ).toBe('盘中，走到上午，按每分钟算成交最密在开盘半小时。')
    expect(daySentence(day({ through: null }))).toBeNull()
  })
})

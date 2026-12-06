// SPDX-License-Identifier: AGPL-3.0-only
// 封板盘口（#2768）对金样例：cn-seal.vectors.json 由 scripts/vectors/cn_seal.py 写出，判定那一组同一份输入也跑过 TSP 的 DepthService（记在 tsp 里），
// 我们的结论（expected）逐条写了依据；比较那一组照口径手算。这里只认 expected。
import { describe, expect, it } from 'vitest'
import {
  SEAL_TRACK_START,
  sealChange,
  sealLimits,
  sealTrail,
  sealVerdict,
  type SealBook,
  type SealEvent,
  type SealInput,
  type SealPendingReason,
  type SealPoint,
  type SealSide,
} from './cn-seal'
import type { Instrument } from './instruments'
import vectors from './cn-seal.vectors.json'

type RawInput = {
  last: number | null
  limit: { up: number; down: number } | null
  tick: number
  side: string
  pending?: string
  book: { bids: number[][]; asks: number[][] } | null
}

const bookOf = (raw: RawInput['book']): SealBook | null =>
  raw && {
    bids: raw.bids.map(([price, qty]) => ({ price: price!, qty: qty! })),
    asks: raw.asks.map(([price, qty]) => ({ price: price!, qty: qty! })),
  }

const inputOf = (raw: RawInput): SealInput => ({
  last: raw.last,
  limit: raw.limit,
  tick: raw.tick,
  book: bookOf(raw.book),
  side: raw.side as SealSide,
  ...(raw.pending ? { pending: raw.pending as SealPendingReason } : {}),
})

describe('封板判定对金样例', () => {
  it.each(vectors.verdicts.map((item) => [item.name, item] as const))('%s', (_, item) => {
    expect(sealVerdict(inputOf(item.input as RawInput))).toEqual(item.expected)
  })

  it('金样例里跟 TSP 不一样的几条都写了依据', () => {
    for (const item of vectors.verdicts)
      if (!item.tsp.agrees) expect(item.basis, item.name).toMatch(/跟 TSP 不同|只作对照/)
  })
})

describe('前后两次快照对金样例', () => {
  it.each(vectors.changes.map((item) => [item.name, item] as const))('%s', (_, item) => {
    let track = SEAL_TRACK_START
    const events: SealEvent[] = []
    for (const point of item.points as SealPoint[]) {
      const step = sealChange(track, point)
      track = step.track
      if (step.event) events.push(step.event)
    }
    expect(events).toEqual(item.events)
  })

  it('骤减的线可以传进来', () => {
    const start = sealChange(SEAL_TRACK_START, { time: 0, status: 'real', side: 'up', amount: 100 }).track
    expect(sealChange(start, { time: 1, status: 'real', side: 'up', amount: 70 }, 0.8).event?.kind).toBe('drop')
    expect(sealChange(start, { time: 1, status: 'real', side: 'up', amount: 70 }).event).toBeNull()
  })
})

describe('涨跌停价来自规则表', () => {
  const stock = (patch: Partial<Instrument>): Instrument =>
    ({
      ref: '600001.XSHG',
      code: '600001',
      venue: 'XSHG',
      board: 'main',
      tickSize: 0.01,
      precision: 2,
      ...patch,
    }) as Instrument
  // 2026-12-07 星期一 10:00 北京时间。
  const time = Date.parse('2026-12-07T02:00:00Z')

  it('主板 10%、创业板 20%、主板风险警示随日期变（2026-07-06 起 10%）', () => {
    expect(sealLimits(stock({}), time, 10).limit).toEqual({ up: 11, down: 9 })
    expect(sealLimits(stock({ flags: ['delist_risk'] }), time, 2).limit).toEqual({ up: 2.2, down: 1.8 })
    const before = Date.parse('2026-06-01T02:00:00Z')
    expect(sealLimits(stock({ flags: ['delist_risk'] }), before, 2).limit).toEqual({ up: 2.1, down: 1.9 })
    expect(sealLimits(stock({ ref: '300001.XSHE', venue: 'XSHE', board: 'chinext' }), time, 10).limit).toEqual({
      up: 12,
      down: 8,
    })
  })

  it('新股头几天不设涨跌幅：没有板价', () => {
    expect(sealLimits(stock({ listedOn: '2026-12-07' }), time, 10).limit).toBeNull()
  })
})

describe('封单额的分钟走势', () => {
  it('每分钟留最后一次，没封死是 0，取不到的跳过', () => {
    const minute = 60_000
    const base = 1_765_000_020_000 - (1_765_000_020_000 % minute)
    const points: SealPoint[] = [
      { time: base, status: 'real', side: 'up', amount: 100 },
      { time: base + 30_000, status: 'real', side: 'up', amount: 90 },
      { time: base + minute, status: 'pending', side: 'up', amount: null },
      { time: base + 2 * minute, status: 'fake', side: 'up', amount: 0 },
      { time: base + 2 * minute + 10_000, status: 'real', side: 'up', amount: 40 },
    ]
    expect(sealTrail(points)).toEqual([
      { minute: base, amount: 90 },
      { minute: base + 2 * minute, amount: 40 },
    ])
  })
})

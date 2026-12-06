// SPDX-License-Identifier: AGPL-3.0-only
// 封板盘口（#2768）对金样例：cn-seal.vectors.json 由 scripts/vectors/cn_seal.py 写出，判定那一组同一份输入也跑过 TSP 的 DepthService（记在 tsp 里），
// 我们的结论（expected）逐条写了依据；比较那一组照口径手算。这里只认 expected。
import { describe, expect, it } from 'vite-plus/test'
import {
  SEAL_TRACK_START,
  sealChange,
  sealLimits,
  emptySealHistory,
  recordSeal,
  sealRow,
  sealVerdict,
  type SealBook,
  type SealEvent,
  type SealInput,
  type SealPendingReason,
  type SealPoint,
  type SealVerdict,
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

describe('一只票当天的记录与数据集的一行', () => {
  const minute = 60_000
  const base = Date.parse('2026-12-07T02:00:00Z')
  const real = (amount: number): SealVerdict => ({
    status: 'real',
    side: 'up',
    price: 10,
    against: 0,
    qty: amount / 10,
    amount,
  })
  const fake: SealVerdict = { status: 'fake', side: 'up', price: 10, against: 500, qty: 0, amount: 0 }
  const pending: SealVerdict = { status: 'pending', side: 'up', reason: 'not_fetched' }

  it('走势每分钟留最后一次，没封死记 0，取不到的跳过；事带时刻', () => {
    let history = emptySealHistory()
    for (const [time, verdict] of [
      [base, real(100)],
      [base + 30_000, real(90)],
      [base + minute, pending],
      [base + 2 * minute, fake],
      [base + 2 * minute + 10_000, real(40)],
    ] as const)
      history = recordSeal(history, time, verdict)
    expect(history.trail).toEqual([
      { minute: base, amount: 90 },
      { minute: base + 2 * minute, amount: 40 },
    ])
    expect(history.events.map((event) => [event.time - base, event.kind])).toEqual([
      [0, 'seal'],
      [2 * minute, 'open'],
      [2 * minute + 10_000, 'reseal'],
    ])
    const row = sealRow({ symbol: '600001.XSHG', name: 'A', streak: 2, sealAmount: 3e8 }, 'up', history, null)
    expect(row).toMatchObject({
      symbol: '600001.XSHG',
      status: 'real',
      reason: null,
      amount: 40,
      qty: 4,
      limitPrice: 10,
      lastEvent: 'reseal',
      lastEventAt: base + 2 * minute + 10_000,
      opens: 1,
      drops: 0,
      eventCount: 3,
      poolSealAmount: 3e8,
    })
    expect(JSON.parse(String(row.trail))).toEqual([
      [base, 90],
      [base + 2 * minute, 40],
    ])
  })

  it('整张表的原因盖过记录；没有记录是「还没取到」', () => {
    const history = recordSeal(emptySealHistory(), base, real(100))
    expect(sealRow({ symbol: 'x' }, 'down', history, 'historical')).toMatchObject({
      status: 'pending',
      reason: 'historical',
      side: 'down',
      events: null,
      trail: null,
      eventCount: 0,
    })
    expect(sealRow({ symbol: 'x' }, 'up', null, null)).toMatchObject({ status: 'pending', reason: 'not_fetched' })
  })

  it('事最多带最近 30 件，总数照实写', () => {
    let history = emptySealHistory()
    for (let index = 0; index < 40; index++)
      history = recordSeal(history, base + index * 10_000, index % 2 ? fake : real(100))
    expect(history.events).toHaveLength(30)
    expect(history.eventCount).toBe(40)
  })
})

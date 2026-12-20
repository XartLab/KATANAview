// SPDX-License-Identifier: AGPL-3.0-only
// 封板盘口对金样例：seal.vectors.json 的判定那一组同一份输入也跑过 TSP 的 DepthService（记在 tsp 里），只认 expected。
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import {
  ashareSealEvents,
  ashareSealVerdict,
  createSealTracker,
  nativeModulePath,
  type AshareSealInput,
  type AshareSealPoint,
} from './index.ts'

type RawInput = {
  last: number | null
  limit: { up: number; down: number } | null
  tick: number
  side: string
  pending?: string
  book: { bids: number[][]; asks: number[][] } | null
}
type Vectors = {
  verdicts: {
    name: string
    input: RawInput
    expected: Record<string, unknown>
    basis: string
    tsp: { agrees: boolean }
  }[]
  changes: { name: string; points: AshareSealPoint[]; events: Record<string, unknown>[] }[]
}

const vectors = JSON.parse(readFileSync(new URL('./seal.vectors.json', import.meta.url), 'utf8')) as Vectors

const levels = (pairs: number[][]) => pairs.map(([price, qty]) => ({ price: price!, qty: qty! }))
const inputOf = (raw: RawInput): AshareSealInput => ({
  last: raw.last,
  ...(raw.limit ? { limitUp: raw.limit.up, limitDown: raw.limit.down } : {}),
  tick: raw.tick,
  book: raw.book && { bids: levels(raw.book.bids), asks: levels(raw.book.asks) },
  side: raw.side as AshareSealInput['side'],
  ...(raw.pending ? { pending: raw.pending as AshareSealInput['pending'] } : {}),
})
const defined = (value: object) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined))

describe.skipIf(!existsSync(nativeModulePath()))('封板盘口（原生模块）', () => {
  it.each(vectors.verdicts.map((item) => [item.name, item] as const))('判定：%s', (_, item) => {
    expect(defined(ashareSealVerdict(inputOf(item.input)))).toEqual(item.expected)
  })

  it('跟 TSP 不一样的几条都写了依据', () => {
    for (const item of vectors.verdicts)
      if (!item.tsp.agrees) expect(item.basis, item.name).toMatch(/跟 TSP 不同|只作对照/)
  })

  it.each(vectors.changes.map((item) => [item.name, item] as const))('前后比较：%s', (_, item) => {
    expect(ashareSealEvents(item.points).map(defined)).toEqual(item.events.map(defined))
  })

  it('骤减的线可以传进来', () => {
    const points: AshareSealPoint[] = [
      { time: 0, status: 'real', side: 'up', amount: 100 },
      { time: 1, status: 'real', side: 'up', amount: 70 },
    ]
    expect(ashareSealEvents(points, 0.8).at(-1)?.kind).toBe('drop')
    expect(ashareSealEvents(points)).toHaveLength(1)
  })

  it('记录：走势每分钟留最后一次，重复的快照不记，没取到不动取到盘口的时刻', () => {
    const tracker = createSealTracker()
    const book = { bids: [{ price: 11, qty: 1000 }], asks: [] }
    const input: AshareSealInput = { last: 11, limitUp: 11, limitDown: 9, tick: 0.01, book, side: 'up' }
    expect(tracker.observe('a', 60_000, input)).toBe(true)
    expect(tracker.observe('a', 60_000, input)).toBe(false)
    tracker.missing('a', 70_000, 'up')
    const state = tracker.state('a')!
    expect(state.at).toBe(60_000)
    expect(state.verdict?.reason).toBe('not_fetched')
    expect(state.trail).toEqual([{ minute: 60_000, amount: 11_000 }])
    expect(state.events.map((event) => event.kind)).toEqual(['seal'])
    expect(tracker.state('b') ?? null).toBeNull()
  })
})

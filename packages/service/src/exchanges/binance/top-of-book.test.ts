// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import type { Trade } from '@katanaview/market/datafeed'
import { futuresRoutes } from '../../dev/binance-test-support.ts'
import { AFTER_WAIT_MS, createPairing, quoteFromRaw } from './top-of-book.ts'
import { tradeFromRaw } from './trades.ts'

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as Record<string, any>
const spotFrames = read('spot-book-ticker.json').frames as { stream: string; data: any }[]
const futures = read('futures-force-order.json')

describe('bookTicker 解析', () => {
  it('永续（2026-10-17 实录）：带撮合时间 T', () => {
    expect(quoteFromRaw(futuresRoutes.bookTicker.data)).toEqual({
      quote: { bid: 81624.7, bidSize: 8.882, ask: 81624.8, askSize: 7.139 },
      time: 1792234084758,
    })
  })

  it('现货（2026-10-26 实录）：没有时间字段', () => {
    const first = spotFrames.find((frame) => frame.stream.endsWith('@bookTicker'))!
    expect(quoteFromRaw(first.data)).toMatchObject({ time: null, quote: { bid: 80666.93, ask: 80666.94 } })
  })

  it('全市场 !bookTicker 同一个形状；缺字段或价格不正的丢掉，不猜', () => {
    expect(quoteFromRaw(futures.bookTickerAll.data)).toMatchObject({ quote: { bid: 3100.1, ask: 3100.2 } })
    for (const bad of futures.bookTickerMissing) expect(quoteFromRaw(bad)).toBeNull()
    expect(quoteFromRaw(null)).toBeNull()
  })
})

const q = (bid: number, ask: number): NonNullable<Trade['before']> => ({ bid, bidSize: 1, ask, askSize: 1 })
const trade = (id: number, time: number): Trade => ({ id: String(id), time, price: 100, amount: 1, side: 'buy' })

function rig(perp: boolean) {
  let clock = 1_000_000
  const out: Trade[][] = []
  const pairing = createPairing<Trade>({ perp, emit: (batch) => out.push(batch), now: () => clock })
  return { pairing, out, flat: () => out.flat(), advance: (ms: number) => (clock += ms) }
}

describe('成交前后的买一卖一', () => {
  it('现货按到达顺序：成交前最后一次更新是 before，成交后第一次更新是 after；成交一等到 after 就放出', () => {
    const { pairing, flat } = rig(false)
    pairing.book(true)
    pairing.quote(q(1, 2), null)
    pairing.trade(trade(1, 10))
    expect(flat()).toHaveLength(0)
    pairing.quote(q(1, 3), null)
    expect(flat()).toEqual([{ ...trade(1, 10), before: q(1, 2), after: q(1, 3) }])
  })

  it('同一张单扫出的几笔（中间没有更新）before、after 相同', () => {
    const { pairing, flat } = rig(false)
    pairing.book(true)
    pairing.quote(q(1, 2), null)
    pairing.trade(trade(1, 10))
    pairing.trade(trade(2, 10))
    pairing.quote(q(1, 4), null)
    expect(flat().map((item) => [item.before, item.after])).toEqual([
      [q(1, 2), q(1, 4)],
      [q(1, 2), q(1, 4)],
    ])
  })

  it('永续按交易所时间：买一卖一比成交先到也能认出 after；同一毫秒的更新算成交之后', () => {
    const { pairing, flat } = rig(true)
    pairing.book(true)
    pairing.quote(q(1, 2), 100)
    pairing.quote(q(1, 3), 205) // 这笔成交（200 毫秒）引起的更新，先到了
    pairing.quote(q(1, 4), 300)
    pairing.trade(trade(1, 200))
    expect(flat()).toEqual([{ ...trade(1, 200), before: q(1, 2), after: q(1, 3) }])
    pairing.trade(trade(2, 300))
    expect(flat()[1]).toMatchObject({ before: q(1, 3), after: q(1, 4) })
  })

  it('等不到下一次更新：超时放出，只有 before，没有 after', () => {
    const { pairing, flat, advance } = rig(false)
    pairing.book(true)
    pairing.quote(q(1, 2), null)
    pairing.trade(trade(1, 10))
    expect(flat()).toHaveLength(0)
    advance(AFTER_WAIT_MS + 1)
    pairing.quote(q(9, 10), null)
    expect(flat()).toHaveLength(1)
    expect(flat()[0]).toMatchObject({ before: q(1, 2) })
    expect(flat()[0]).not.toHaveProperty('after')
  })

  it('买一卖一流没连上：成交原样放出，不带前后，也不等', () => {
    const { pairing, flat } = rig(false)
    pairing.trade(trade(1, 10))
    expect(flat()).toEqual([trade(1, 10)])
    expect(flat()[0]).not.toHaveProperty('before')
  })

  it('买一卖一流断了：旧盘口作废，等着的成交不带 after 先放出', () => {
    const { pairing, flat } = rig(false)
    pairing.book(true)
    pairing.quote(q(1, 2), null)
    pairing.trade(trade(1, 10))
    pairing.book(false)
    expect(flat()).toEqual([{ ...trade(1, 10), before: q(1, 2) }])
    pairing.book(true)
    pairing.trade(trade(2, 20))
    pairing.quote(q(5, 6), null)
    expect(flat()[1]).not.toHaveProperty('before')
    expect(flat()[1]).toMatchObject({ after: q(5, 6) })
  })

  it('用现货实录的帧按到达顺序回放：每笔的 before 都是它前面最近一次更新，after 是后面第一次', () => {
    const { pairing, flat } = rig(false)
    pairing.book(true)
    const expected: { id: string; before?: Trade['before']; after?: Trade['after'] }[] = []
    let last: Trade['before']
    const open: string[] = []
    const lastBefore = new Map<string, Trade['before']>()
    for (const frame of spotFrames) {
      if (frame.stream.endsWith('@bookTicker')) {
        const found = quoteFromRaw(frame.data)!
        pairing.quote(found.quote, null)
        for (const id of open.splice(0)) expected.push({ id, before: lastBefore.get(id), after: found.quote })
        last = found.quote
      } else {
        const found = tradeFromRaw(frame.data)!
        pairing.trade(found)
        open.push(found.id)
        lastBefore.set(found.id, last)
      }
    }
    const done = flat().filter((item) => 'after' in item)
    expect(done.length).toBeGreaterThan(0)
    expect(done).toHaveLength(expected.length)
    for (const [i, item] of done.entries()) {
      expect(item.id).toBe(expected[i].id)
      expect(item.after).toEqual(expected[i].after)
      expect(item.before).toEqual(expected[i].before)
    }
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { createPnlMeter } from './engine-budget.ts'

// 随机对账（#3198）：随机走一串成交，一边照引擎的样子推帧给 createPnlMeter，一边只按现金流记账
//（收支、手续费、资金费，加净仓位按现价的市值），两边从第一帧起的变化必须一样。现金流那边不知道什么是均价、平仓、反手。
// 种子固定；失败信息里有种子和步数，照着就能重放。

type Frame = Parameters<ReturnType<typeof createPnlMeter>>[0]
type Fill = Frame['fills'][number]
const SPECS = [
  { instrumentId: 'BTC-USDT-SWAP.OKX', multiplier: 0.01, tick: 0.1, price: 67000 },
  { instrumentId: 'ETH-USDT-SWAP.OKX', multiplier: 0.1, tick: 0.01, price: 3500 },
  { instrumentId: 'SOL-USDT-SWAP.OKX', multiplier: 1, tick: 0.01, price: 150 },
]
const instruments = SPECS.map((spec) => ({
  instrumentId: spec.instrumentId,
  multiplier: String(spec.multiplier),
  priceIncrement: String(spec.tick),
}))
const text = (value: number) => value.toFixed(10)

function random(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function walk(seed: number, steps: number, lagging = false) {
  const next = random(seed)
  const chance = (share: number) => next() < share
  const books = SPECS.map((spec) => ({ ...spec, net: 0, average: 0, realized: 0, openedAt: 0, fills: [] as Fill[] }))
  let clock = 1_790_000_000_000
  let cash = 0
  /** 重启把均价取整到价位，引擎自己报的盈亏就跟着差这么多，两边最多差出这个数。 */
  let slack = 1e-6
  let trades = 0

  const trade = (book: (typeof books)[number]) => {
    const buy = chance(0.5)
    const sign = buy ? 1 : -1
    // 一半的反向单正好平光，其余随便：加仓、部分平仓、反手都会出现
    const exact = book.net * sign < 0 && chance(0.5)
    const total = exact ? Math.abs(book.net) : Math.ceil(next() * 500)
    const parts = chance(0.4) && total > 2 ? [Math.floor(total / 3), total - Math.floor(total / 3)] : [total]
    clock += 1
    for (const lots of parts) {
      const price = Math.round((book.price * (1 + (next() - 0.5) * 0.002)) / book.tick) * book.tick
      const quantity = lots / 100
      const fee = quantity * price * book.multiplier * 0.0005
      cash -= sign * quantity * price * book.multiplier + fee
      const closing = book.net * sign < 0 ? Math.min(lots, Math.abs(book.net)) : 0
      book.realized += (closing / 100) * (price - book.average) * -sign * book.multiplier - fee * (closing / lots)
      book.net += sign * closing
      const opening = lots - closing
      if (book.net === 0) book.fills = []
      if (opening > 0) {
        if (book.net === 0) Object.assign(book, { realized: 0, average: 0, openedAt: clock })
        book.average = (book.average * Math.abs(book.net) + price * opening) / (Math.abs(book.net) + opening)
        book.realized -= fee * (opening / lots)
        book.net += sign * opening
      }
      trades += 1
      const fill: Fill = {
        strategyId: 'a',
        instrumentId: book.instrumentId,
        tradeId: `T-${String(trades).padStart(6, '0')}`,
        orderSide: buy ? 'BUY' : 'SELL',
        lastQty: text(quantity),
        lastPx: text(price),
        commission: text(fee),
        tsEvent: clock,
      }
      book.fills.push(fill)
      history.push(fill)
    }
  }
  let history: Fill[] = []
  /** 这一帧还没带上的成交（比持仓快照晚一帧到）。 */
  let late = new Set<string>()
  const shuffle = (at: number) => random(at)()
  const frame = (): Frame => ({
    instruments,
    // 帧里的先后不作数，只看时间；同一刻的是同一张单的分批，先后照引擎（按成交号）
    fills: history
      .filter((fill) => !late.has(fill.tradeId))
      .map((fill) => ({ fill, at: shuffle(fill.tsEvent!) }))
      .sort((a, b) => a.at - b.at || a.fill.tradeId.localeCompare(b.fill.tradeId))
      .map(({ fill }) => fill),
    positions: books
      .filter((book) => book.net !== 0)
      .map((book) => ({
        strategyId: 'a',
        instrumentId: book.instrumentId,
        positionSide: book.net > 0 ? 'LONG' : 'SHORT',
        quantity: text(Math.abs(book.net) / 100),
        avgPxOpen: text(book.average),
        realizedPnl: text(book.realized),
        unrealizedPnl: text((book.net / 100) * (book.price - book.average) * book.multiplier),
        tsOpened: book.openedAt,
      })),
  })
  const equity = () => cash + books.reduce((sum, book) => sum + (book.net / 100) * book.price * book.multiplier, 0)

  // 量之前先走几步：第一帧可能已经有仓位
  for (let i = 0; i < seed % 4; i += 1) trade(books[i % 3]!)
  let sent = history.map((fill) => fill.tradeId)
  const meter = createPnlMeter('a')
  const start = { meter: Number(meter(frame()).pnl), equity: equity() }
  const check = (step: number) => {
    const measured = Number(meter(frame()).pnl) - start.meter
    const expected = equity() - start.equity
    expect(
      Math.abs(measured - expected),
      `种子 ${seed} 第 ${step} 步：算出 ${measured}，现金流 ${expected}`,
    ).toBeLessThan(slack)
  }
  for (let step = 1; step <= steps; step += 1) {
    for (const book of books)
      book.price = Math.round((book.price * (1 + (next() - 0.5) * 0.01)) / book.tick) * book.tick
    for (const book of books) if (chance(0.5)) trade(book)
    // 资金费只记在仓位上，成交里没有：收过就推一帧，不然平掉以后没处看
    if (!lagging && chance(0.1))
      for (const book of books) {
        const funding = (book.net / 100) * book.price * book.multiplier * 0.0001
        cash -= funding
        if (book.net !== 0) book.realized -= funding
      }
    else if (chance(0.3)) continue // 跳帧：几步的成交攒到一帧里
    if (lagging) {
      // 上一帧欠的这一帧到，这一帧新的又欠着；欠着时只推不比，下面补齐了再比
      const known = new Set(sent)
      late = new Set(history.filter((fill) => !known.has(fill.tradeId)).map((fill) => fill.tradeId))
      sent = history.map((fill) => fill.tradeId)
      meter(frame())
      if (chance(0.6)) continue
      late = new Set()
    }
    check(step)
    if (!chance(0.1)) continue
    // 引擎重启：平掉的成交丢掉，均价取整到价位，开仓时刻换掉，已实现盈亏有时从 0 重新记；
    // 有时先推一帧还没恢复仓位的
    clock += 1000
    history = books.flatMap((book) => (book.net === 0 ? [] : book.fills))
    if (chance(0.5)) meter({ instruments, positions: [], fills: [] })
    const reset = chance(0.5)
    for (const book of books) {
      if (book.net === 0) continue
      const kept = Math.round(book.average / book.tick) * book.tick
      slack += (Math.abs(kept - book.average) * Math.abs(book.net) * book.multiplier) / 100
      Object.assign(book, { average: kept, openedAt: clock, realized: reset ? 0 : book.realized })
    }
    check(step)
  }
  return trades
}

it('随机成交序列：累计盈亏跟只记现金流的账一样', () => {
  let trades = 0
  for (let seed = 1; seed <= 60; seed += 1) trades += walk(seed, 60)
  expect(trades).toBeGreaterThan(5000)
})

it('成交比持仓快照晚到一帧：补齐以后，累计盈亏还是跟现金流的账一样', () => {
  let trades = 0
  for (let seed = 440; seed < 500; seed += 1) trades += walk(seed, 60, true)
  expect(trades).toBeGreaterThan(5000)
})

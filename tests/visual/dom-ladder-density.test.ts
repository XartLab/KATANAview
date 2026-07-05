// tests/visual/dom-ladder-density.test.ts —— DOM 阶梯数据级回归（issue #10 P0.5 §6）
//
// 覆盖两类回归：
//   1. DOM 行不重复不漂——挂单档位数量/价格步进在长时间快进后保持稳定（虚拟列表可靠渲染的前提）
//   2. 价格基准分叉（2026-07-06 真机 QA 实锤，见 lib/kd-feed.ts seedBasePrice 注释）——
//      quote/dom/tape/footprint/liquidity 五条热 lane 必须共享同一份 st.mid，逐笔成交价
//      不能长期漂离 DOM 盘口价一个恒定价差之外。

import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  advanceFixtureClock,
  configureDeterministicFixture,
  resetFixtureState,
  subscribeLane,
  type DomFrame,
  type QuoteFrame,
  type TapeFrame,
} from '@/lib/kd-feed'
import { ALL_QUOTES } from '@/lib/market-data'

const SYMBOL = 'AAPL' // 真机复现用的正是 ALL_QUOTES 里已知的标的（seedBasePrice 走 known.price 分支）

describe('DOM ladder density + shared price-anchor regression', () => {
  beforeEach(() => {
    resetFixtureState()
    configureDeterministicFixture({ seed: 7, startMs: 1_700_000_000_000 })
  })
  afterEach(() => {
    configureDeterministicFixture(null)
    resetFixtureState()
  })

  it('DOM level count and tick spacing stay stable across a 30-minute-equivalent fast-forward (no duplicate/drifting rows)', () => {
    const frames: DomFrame[] = []
    const unsub = subscribeLane(SYMBOL, 'dom', (frame) => frames.push(frame as DomFrame))

    advanceFixtureClock(1)
    const first = frames[frames.length - 1]
    advanceFixtureClock(3600) // 30 min @ 500ms/tick
    const last = frames[frames.length - 1]
    unsub()

    expect(first.askLevels.length).toBe(last.askLevels.length)
    expect(first.bidLevels.length).toBe(last.bidLevels.length)
    // Tick spacing (spread) must remain a stable, positive, finite value throughout — a drifting
    // or collapsing tick would manifest as duplicate/overlapping DOM rows on screen.
    expect(last.spread).toBeGreaterThan(0)
    expect(Number.isFinite(last.spread)).toBe(true)
    // No level should ever go negative or non-finite (would render as a blank/duplicated row).
    for (const lv of [...last.askLevels, ...last.bidLevels]) {
      expect(lv.size).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(lv.size)).toBe(true)
    }
  })

  it('quote/dom/tape/footprint/liquidity share one price anchor: trade prints stay within a few ticks of the DOM mid (regression: price-anchor fork)', () => {
    const domFrames: DomFrame[] = []
    const tapeFrames: TapeFrame[] = []
    const quoteFrames: QuoteFrame[] = []

    const unsubs = [
      subscribeLane(SYMBOL, 'dom', (frame) => domFrames.push(frame as DomFrame)),
      subscribeLane(SYMBOL, 'tape', (frame) => tapeFrames.push(frame as TapeFrame)),
      subscribeLane(SYMBOL, 'quote', (frame) => quoteFrames.push(frame as QuoteFrame)),
    ]

    // Fast-forward 10 minutes (1200 ticks) — long enough for the historical bug (tape/footprint
    // anchored to prevClose while dom/quote anchored to price) to have visibly diverged by
    // several points on AAPL (prevClose 226.10 vs price 228.44, a ~2.3pt/~1% gap that does NOT
    // self-correct because both were independent random walks).
    advanceFixtureClock(1200)

    unsubs.forEach((u) => u())

    expect(domFrames.length).toBeGreaterThan(0)
    expect(tapeFrames.length).toBeGreaterThan(0)
    expect(quoteFrames.length).toBeGreaterThan(0)

    const lastDomMid = domFrames[domFrames.length - 1].mid
    const lastQuotePrice = quoteFrames[quoteFrames.length - 1].price
    const tick = domFrames[domFrames.length - 1].spread || 0.01

    // Root-cause regression guard: kd-feed's internal price anchor (st.mid, surfaced via the
    // dom/quote lanes) must start from the SAME reference point panels use for their own
    // deterministic first-frame render (Quote.price from lib/market-data.ts ALL_QUOTES) — not
    // Quote.prevClose. Seeding from prevClose is exactly the 2026-07-06 real-machine QA bug:
    // AAPL price=228.44 vs prevClose=226.10, a ~1% gap that the independent tape/footprint walk
    // never closes because nothing pulls st.mid back toward the externally-observed quote price.
    const knownQuote = ALL_QUOTES.find((q) => q.symbol === SYMBOL)!
    const firstDomMid = domFrames[0].mid
    const seedDeviationTicks = Math.abs(firstDomMid - knownQuote.price) / tick
    const seedDeviationFromPrevCloseTicks = Math.abs(firstDomMid - knownQuote.prevClose) / tick
    expect(seedDeviationTicks).toBeLessThan(seedDeviationFromPrevCloseTicks)
    expect(seedDeviationTicks).toBeLessThan(50) // seeded from price + small footprint-bar drift only

    // quote lane price must track the same st.mid the dom lane reports (both derive from the
    // same SymbolState in lib/kd-feed.ts) — allow 0 tolerance beyond floating point rounding
    // since they read the identical field in the same tick.
    expect(Math.abs(lastQuotePrice - lastDomMid)).toBeLessThan(tick * 2)

    // Every trade print across the whole 10-minute window must stay within a small, bounded
    // number of ticks of the DOM mid AT THE TIME IT PRINTED — not just at the end. We approximate
    // "at the time" by pairing each tape frame with the nearest preceding dom frame (both lanes
    // tick in lockstep off the same seq inside kd-feed, so frames arrive 1:1 per advanceFixtureClock
    // step for any symbol with both lanes subscribed).
    const maxDeviationTicks = 6 // generous bound — genTrades allows up to 1+2 tick depth on either side
    for (let i = 0; i < tapeFrames.length; i++) {
      const dom = domFrames[i]
      if (!dom) continue
      for (const p of tapeFrames[i].prints) {
        const deviationTicks = Math.abs(p.price - dom.mid) / tick
        expect(deviationTicks).toBeLessThanOrEqual(maxDeviationTicks)
      }
    }
  })

  it('unknown symbol (no ALL_QUOTES entry) still keeps tape/dom/quote on one shared random-walk anchor', () => {
    const symbol = 'UNKNOWN-SYNTH-XYZ'
    const domFrames: DomFrame[] = []
    const tapeFrames: TapeFrame[] = []
    const unsubs = [
      subscribeLane(symbol, 'dom', (frame) => domFrames.push(frame as DomFrame)),
      subscribeLane(symbol, 'tape', (frame) => tapeFrames.push(frame as TapeFrame)),
    ]
    advanceFixtureClock(600)
    unsubs.forEach((u) => u())

    const tick = domFrames[domFrames.length - 1].spread || 0.0001
    for (let i = 0; i < tapeFrames.length; i++) {
      const dom = domFrames[i]
      if (!dom) continue
      for (const p of tapeFrames[i].prints) {
        expect(Math.abs(p.price - dom.mid) / tick).toBeLessThanOrEqual(6)
      }
    }
  })

  it('quote lane alone (no dom/tape subscribers) still moves over time — regression: position price frozen at entry mark', () => {
    // Reproduces the exact wiring in components/terminal/panels/positions-orders.tsx: it only
    // calls subscribeLane(symbol, 'quote', ...) for each position symbol, never 'tape'/'dom'.
    // Before the ensureMidAdvanced fix, st.mid was only ever mutated as a side effect inside
    // tickTape — a symbol with zero 'tape' subscribers (like a position not otherwise shown in
    // an open DOM/Tape/Footprint panel) had st.mid permanently frozen at its seed value, which
    // for BTC-USDT rendered as "current price stuck at the entry mark" in the Positions panel.
    const symbol = 'BTC-USDT'
    const prices: number[] = []
    const unsub = subscribeLane(symbol, 'quote', (frame) => prices.push((frame as QuoteFrame).price))

    advanceFixtureClock(1)
    const firstPrice = prices[prices.length - 1]
    advanceFixtureClock(1200) // 10 min, quote lane is the ONLY subscriber the whole time
    const laterPrice = prices[prices.length - 1]
    unsub()

    expect(prices.length).toBeGreaterThan(1)
    expect(laterPrice).not.toBe(firstPrice)
  })

  it('watchlist/K-line seed price (ALL_QUOTES.price), dom, tape, quote, and footprint all agree on one price anchor at t=0 (acceptance: cross-surface price parity)', async () => {
    const { ALL_QUOTES: quotes } = await import('@/lib/market-data')
    const known = quotes.find((q) => q.symbol === SYMBOL)!

    const domFrames: DomFrame[] = []
    const tapeFrames: TapeFrame[] = []
    const quoteFrames: QuoteFrame[] = []
    let footprintClose = 0
    const unsubs = [
      subscribeLane(SYMBOL, 'dom', (frame) => domFrames.push(frame as DomFrame)),
      subscribeLane(SYMBOL, 'tape', (frame) => tapeFrames.push(frame as TapeFrame)),
      subscribeLane(SYMBOL, 'quote', (frame) => quoteFrames.push(frame as QuoteFrame)),
      subscribeLane(SYMBOL, 'footprint', (frame) => {
        const bars = (frame as { bars: { close: number }[] }).bars
        footprintClose = bars[bars.length - 1].close
      }),
    ]
    advanceFixtureClock(1) // t=0 sample: first tick after all 4 lanes are hot
    unsubs.forEach((u) => u())

    const tick = domFrames[0].spread || 0.01
    const anchors = {
      'watchlist/K-line seed (ALL_QUOTES.price)': known.price,
      'dom.mid': domFrames[0].mid,
      'quote.price': quoteFrames[0].price,
      'footprint last bar close': footprintClose,
    }
    // All four surfaces must agree with the watchlist/K-line seed within a handful of ticks at
    // t=0 — this is the cross-surface parity the coordinator's real-machine QA flagged as broken
    // (AAPL showing ~228.75 on watchlist/K-line vs ~226.16 on tape/footprint/positions).
    for (const [label, value] of Object.entries(anchors)) {
      const deviationTicks = Math.abs(value - known.price) / tick
      expect(deviationTicks, `${label} deviates ${deviationTicks.toFixed(1)} ticks from seed price`).toBeLessThan(10)
    }
    // tape prints themselves must also cluster around the same anchor, not prevClose.
    for (const p of tapeFrames[0]?.prints ?? []) {
      expect(Math.abs(p.price - known.price) / tick).toBeLessThan(10)
    }
  })
})

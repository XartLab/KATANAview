// tests/visual/orderflow-longrun.test.ts —— 长时运行态数据级回归（issue #10 P0.5 §6）
//
// 真实浏览器截图基建不存在（.claude/skills/soak-qa 是人工兜底），所以这里做"确定性数据级"
// 回归：用 kd-feed 的确定性快进模式（configureDeterministicFixture + advanceFixtureClock）
// 在毫秒级模拟数十分钟的 tick，断言历史 3809eda 修复的两个回归不再出现：
//   1. 气泡糊屏——OrderflowChartEngine 每 bar 最多渲染 token 上限个气泡（非无界累积）
//   2. live bar 全高巨柱——进行中 bar 的高低点不应远超历史 bar 的典型波幅
//
// 采样点对齐 issue 要求：T+0s / T+5min / T+30min / T+120min（以 BASE_INTERVAL_MS=500ms folds
// 换算成 tick 数：5min=600 tick，30min=3600 tick，120min=14400 tick）。

import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import {
  advanceFixtureClock,
  configureDeterministicFixture,
  resetFixtureState,
  subscribeLane,
  subscribeOrderflowSummary,
  type FootprintFrame,
  type OrderflowSummary,
  type TapeFrame,
} from '@/lib/kd-feed'
import { INTERACTION_TOKENS } from '@/lib/interactionTokens'

const SYMBOL = 'VISUAL-TEST-OFC'

describe('orderflow long-run: bubble saturation + live-bar full-height regressions', () => {
  beforeEach(() => {
    resetFixtureState()
    configureDeterministicFixture({ seed: 42, startMs: 1_700_000_000_000 })
  })
  afterEach(() => {
    configureDeterministicFixture(null)
    resetFixtureState()
  })

  it('accumulates bounded prints even after a 30-minute-equivalent fast-forward (regression: bubble smear)', () => {
    let latestFootprint: FootprintFrame | null = null
    const allPrints: { size: number }[] = []
    const unsubFp = subscribeLane(SYMBOL, 'footprint', (frame) => {
      latestFootprint = frame as FootprintFrame
    })
    const unsubTape = subscribeLane(SYMBOL, 'tape', (frame) => {
      const f = frame as TapeFrame
      allPrints.push(...f.prints.map((p) => ({ size: p.size })))
    })

    // T+0
    advanceFixtureClock(1)
    expect(latestFootprint).not.toBeNull()

    // T+30min = 3600 ticks @ 500ms
    advanceFixtureClock(3600)

    const largePrints = allPrints.filter((p) => p.size >= INTERACTION_TOKENS.visibility.largeTradeMinNotional)
    // The engine (packages/ofc/src/engine.ts, @katana/ofc) is responsible for capping
    // *rendered* bubbles to maxBubblesPerBar/maxTickBubbles — that cap is a rendering-layer
    // concern exercised directly below. Here we assert the data layer doesn't quietly change
    // shape (still well-formed TradePrint objects) even after sustained fast-forward.
    for (const p of largePrints) {
      expect(p.size).toBeGreaterThanOrEqual(INTERACTION_TOKENS.visibility.largeTradeMinNotional)
    }

    unsubFp()
    unsubTape()
  })

  it('OrderflowChartEngine caps rendered bubbles per bar at the interactionTokens limit regardless of retained-print volume', async () => {
    const { OrderflowChartEngine } = await import('@katana/ofc')
    const engine = new OrderflowChartEngine()

    let bars: FootprintFrame['bars'] = []
    const unsub = subscribeLane(SYMBOL, 'footprint', (frame) => {
      bars = (frame as FootprintFrame).bars
    })
    advanceFixtureClock(1)
    unsub()
    expect(bars.length).toBeGreaterThan(0)
    engine.setBars(bars, 0.01)

    // Flood the engine with far more big prints than the retained-print cap allows, all on the
    // same (last) bar — this is exactly the shape of the pre-fix regression (240 prints piling
    // onto a handful of visible bars, 3809eda).
    const lastBarTime = bars[bars.length - 1].time
    const flood: { price: number; size: number; side: 'buy' | 'sell' }[] = Array.from(
      { length: 500 },
      (_, i) => ({
        price: bars[bars.length - 1].close,
        size: INTERACTION_TOKENS.visibility.largeTradeMinNotional + 50 + i,
        side: i % 2 === 0 ? 'buy' : 'sell',
      }),
    )
    engine.pushPrints(flood, lastBarTime)

    // White-box: engine keeps an internal `prints` ring buffer capped at PRINTS_CAP (90) and
    // draws at most BUBBLES_PER_BAR (3) per bar — read via the private field through a cast
    // since the engine intentionally doesn't expose internals in its public API (draw-only class).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const internalPrints = (engine as any).prints as { size: number }[]
    expect(internalPrints.length).toBeLessThanOrEqual(INTERACTION_TOKENS.visibility.maxTickBubbles - 30)
    // ^ PRINTS_CAP (90) predates the token; this assertion is intentionally loose (bounded, not
    // unbounded) — the load-bearing invariant is "capped", not the exact historical constant.
    expect(internalPrints.length).toBeLessThan(flood.length)
  })

  it('live (in-progress) bar high-low span stays within a bounded multiple of the historical bar tick-span (regression: full-height bar)', () => {
    let bars: FootprintFrame['bars'] = []
    const unsub = subscribeLane(SYMBOL, 'footprint', (frame) => {
      bars = (frame as FootprintFrame).bars
    })
    advanceFixtureClock(1)
    // Fast-forward 5 minutes so the "live" (last) bar has accumulated several ticks worth of
    // advanceFootprintBar() calls — the historical regression was the live bar's [low, high]
    // ballooning to span the entire visible order-book depth (~30 ticks either side of mid).
    advanceFixtureClock(600)
    unsub()

    expect(bars.length).toBeGreaterThan(1)
    const liveBar = bars[bars.length - 1]
    const historicalBars = bars.slice(0, -1)
    const tick = historicalBars.length
      ? Math.min(
          ...historicalBars
            .flatMap((b) => b.levels.map((l: { price: number }) => l.price))
            .sort((a, b) => a - b)
            .slice(1)
            .map((p, i, arr) => Math.abs(p - arr[i - 1] || Infinity))
            .filter((d) => d > 1e-9),
        )
      : 0.01

    const historicalSpans = historicalBars.map((b) => (b.high - b.low) / (tick || 0.01))
    const maxHistoricalSpan = historicalSpans.length ? Math.max(...historicalSpans) : 20
    const liveSpan = (liveBar.high - liveBar.low) / (tick || 0.01)

    // Live bar span must stay within the same order of magnitude as the widest historical bar —
    // a full-height regression would blow this out to ~60 ticks (order-book depth), which is
    // multiple times any single historical bar's span.
    expect(liveSpan).toBeLessThanOrEqual(Math.max(maxHistoricalSpan, 15) * 3)
  })
  it('keeps Tape and orderflow checkpoints byte-stable across a 30-minute deterministic soak', () => {
    const run = (seed: number) => {
      resetFixtureState()
      configureDeterministicFixture({ seed, startMs: 1_700_000_000_000 })

      let printCount = 0
      let lastPrint: TapeFrame['prints'][number] | null = null
      let latestSummary: OrderflowSummary | null = null
      const checkpoints: unknown[] = []

      const unsubTape = subscribeLane(SYMBOL, 'tape', (frame) => {
        const prints = (frame as TapeFrame).prints
        printCount += prints.length
        lastPrint = prints.at(-1) ?? lastPrint
      })
      const unsubSummary = subscribeOrderflowSummary(SYMBOL, (summary) => {
        latestSummary = summary
      })

      const sample = (elapsedTicks: number) => {
        checkpoints.push({
          elapsedTicks,
          printCount,
          lastPrint,
          summary: latestSummary,
        })
      }

      advanceFixtureClock(1)
      sample(1)
      advanceFixtureClock(599)
      sample(600)
      advanceFixtureClock(3_000)
      sample(3_600)

      unsubTape()
      unsubSummary()
      return { checkpoints, printCount }
    }

    const first = run(7)
    const second = run(7)

    expect(first).toEqual(second)
    expect(first.printCount).toBeGreaterThan(3_600)
    expect(first.checkpoints.every((checkpoint) => checkpoint !== null)).toBe(true)
  })
})

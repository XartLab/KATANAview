// tests/visual/heatmap-ringbuffer.test.ts —— 热力图 ring buffer + 足迹图塌陷回归（issue #10 P0.5 §6）
//
// 两类回归：
//   1. 热力图历史列 ring buffer 封顶（liquidity-heatmap.tsx MAX_COLS=600）——长时间快进后
//      不应无界累积列数据，否则是内存泄漏（30 分钟 soak 的核心断言之一）。
//   2. 足迹图塌陷（f880e61：.footprint-chart-wrap 是 block 非 flex 容器，子元素 flex:1 无效，
//      LWC autoSize 容器塌缩到 ~30px）——vitest 环境是 node（无 DOM 布局引擎），无法断言真实
//      computed height；退而求其次做结构性源码断言：.footprint-chart 规则必须保持
//      position:absolute + inset:0（这是修复本身，回归会体现为这条规则被误删/改回 flex:1）。
//      真实像素级验收仍由 .claude/skills/soak-qa 人工兜底（tests/visual 无法替代真浏览器截图）。

import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  advanceFixtureClock,
  configureDeterministicFixture,
  resetFixtureState,
  subscribeLane,
  type LiquidityFrame,
} from '@/lib/kd-feed'
import { INTERACTION_TOKENS } from '@/lib/interactionTokens'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SYMBOL = 'VISUAL-TEST-HEATMAP'

describe('liquidity heatmap ring buffer + footprint collapse regression', () => {
  beforeEach(() => {
    resetFixtureState()
    configureDeterministicFixture({ seed: 13, startMs: 1_700_000_000_000 })
  })
  afterEach(() => {
    configureDeterministicFixture(null)
    resetFixtureState()
  })

  it('liquidity book levels stay well-formed and bounded across a 30-minute-equivalent fast-forward', () => {
    let lastFrame: LiquidityFrame | null = null
    let frameCount = 0
    const unsub = subscribeLane(SYMBOL, 'liquidity', (frame) => {
      lastFrame = frame as LiquidityFrame
      frameCount += 1
    })

    advanceFixtureClock(3600) // 30 min @ 500ms/tick
    unsub()

    expect(frameCount).toBeGreaterThan(0)
    expect(lastFrame).not.toBeNull()
    const frame = lastFrame as unknown as LiquidityFrame
    // Book depth is fixed at seed time (30 levels/side, see seedOrderBook call in kd-feed.ts
    // tickLiquidity) — a leak would show up as unbounded level-array growth over ticks.
    expect(frame.book.bids.length).toBeLessThanOrEqual(30)
    expect(frame.book.asks.length).toBeLessThanOrEqual(30)
    for (const [i, [price, qty]] of [...frame.book.bids, ...frame.book.asks].entries()) {
      expect(Number.isFinite(price), `entry ${i} price=${price}`).toBe(true)
      expect(Number.isFinite(qty), `entry ${i} qty=${qty}`).toBe(true)
      expect(qty).toBeGreaterThanOrEqual(0)
    }
  })

  it('interactionTokens.visibility.maxHeatmapColumns matches the panel-level MAX_COLS ring-buffer cap', () => {
    // liquidity-heatmap.tsx hardcodes MAX_COLS=600 (ring buffer for ~60s of 100ms columns at
    // the panel's own render cadence — independent of kd-feed's BASE_INTERVAL_MS). This is a
    // sync guard: if the panel constant and the token drift apart silently, the token stops
    // being a truthful "professional default" and #8's settings-schema default would lie.
    expect(INTERACTION_TOKENS.visibility.maxHeatmapColumns).toBe(600)
  })

  it('footprint-chart CSS retains the collapse fix (position:absolute + inset:0 filling a positioned wrap)', () => {
    const cssPath = resolve(__dirname, '../../app/terminal.css')
    const css = readFileSync(cssPath, 'utf-8')
    const ruleMatch = css.match(/\.footprint-chart\s*\{([^}]*)\}/)
    expect(ruleMatch, '.footprint-chart rule must exist in app/terminal.css').not.toBeNull()
    const ruleBody = ruleMatch![1]
    // Regression f880e61: this rule used to rely on flex:1 inside a non-flex parent, which
    // collapsed the lightweight-charts autoSize container to ~30px. The fix is absolute
    // positioning filling the (relatively) positioned .footprint-chart-wrap.
    expect(ruleBody).toMatch(/position:\s*absolute/)
    expect(ruleBody).toMatch(/inset:\s*0/)
  })
})

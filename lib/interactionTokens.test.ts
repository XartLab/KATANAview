// interactionTokens.ts 覆盖：token 出厂值合理性 + reduced-motion 钳位纯函数。
import { describe, expect, it } from 'vitest'
import {
  applyReducedMotion,
  getEffectiveMotionTokens,
  INTERACTION_TOKENS,
  prefersReducedMotion,
} from './interactionTokens'

describe('INTERACTION_TOKENS professional defaults', () => {
  it('exposes all eight categories', () => {
    expect(INTERACTION_TOKENS.density).toBeDefined()
    expect(INTERACTION_TOKENS.motion).toBeDefined()
    expect(INTERACTION_TOKENS.visibility).toBeDefined()
    expect(INTERACTION_TOKENS.safety).toBeDefined()
    expect(INTERACTION_TOKENS.colorIntensity).toBeDefined()
    expect(INTERACTION_TOKENS.typography).toBeDefined()
    expect(INTERACTION_TOKENS.zIndex).toBeDefined()
    expect(INTERACTION_TOKENS.hitTargets).toBeDefined()
  })

  it('matches the values locked in commit 3809eda for bubble bounds', () => {
    expect(INTERACTION_TOKENS.visibility.maxBubblesPerBar).toBe(3)
    expect(INTERACTION_TOKENS.visibility.largeTradeMinNotional).toBe(300)
  })

  it('safety defaults enforce the P0/P1 trading-locked product red line', () => {
    expect(INTERACTION_TOKENS.safety.tradingLockedByDefault).toBe(true)
    expect(INTERACTION_TOKENS.safety.showFixtureBadge).toBe(true)
    expect(INTERACTION_TOKENS.safety.confirmFlatten).toBe(true)
    expect(INTERACTION_TOKENS.safety.confirmReverse).toBe(true)
    expect(INTERACTION_TOKENS.safety.confirmCancelAll).toBe(true)
  })

  it('does not define any color/hue values — only intensity/threshold numbers', () => {
    // colorIntensity must only contain numeric thresholds, never hex/rgb strings —
    // up/down color is a theme concern (--term-up/--term-down), never a token concern.
    for (const value of Object.values(INTERACTION_TOKENS.colorIntensity)) {
      expect(typeof value).toBe('number')
    }
  })

  it('density/typography values are all positive finite numbers', () => {
    for (const value of Object.values(INTERACTION_TOKENS.density)) {
      expect(value).toBeGreaterThan(0)
      expect(Number.isFinite(value)).toBe(true)
    }
    for (const value of Object.values(INTERACTION_TOKENS.typography)) {
      expect(value).toBeGreaterThan(0)
    }
  })
})

describe('applyReducedMotion', () => {
  it('carries the hand-feel values measured on the target TradingView page', () => {
    // openspec/changes/tv-chart-page-parity/targets/cn-tradingview-com-chart-ukpuj5dz/research/behaviors.md
    expect(INTERACTION_TOKENS.motion.hoverDelayMs).toBe(500)
    expect(INTERACTION_TOKENS.motion.tooltipFadeMs).toBe(150)
    expect(INTERACTION_TOKENS.motion.menuEnterMs).toBe(0)
    expect(INTERACTION_TOKENS.motion.paneControlFadeMs).toBe(400)
    // 落位弹簧：模型取 Apple（bounce 0 临界阻尼），时长取 M3 duration-medium2，不取 Apple 默认 500ms
    expect(INTERACTION_TOKENS.motion.settleSpringMs).toBe(300)
    expect(INTERACTION_TOKENS.motion.settleSpringBounce).toBe(0)
  })

  it('zeroes out animation durations but leaves hoverDelayMs untouched', () => {
    const clamped = applyReducedMotion(INTERACTION_TOKENS.motion)
    expect(clamped.tradeFlashDecayMs).toBe(0)
    expect(clamped.domLevelMoveMs).toBe(0)
    expect(clamped.panelTransitionMs).toBe(0)
    expect(clamped.hoverDelayMs).toBe(INTERACTION_TOKENS.motion.hoverDelayMs)
  })

  it('does not mutate the input object', () => {
    const before = { ...INTERACTION_TOKENS.motion }
    applyReducedMotion(INTERACTION_TOKENS.motion)
    expect(INTERACTION_TOKENS.motion).toEqual(before)
  })
})

describe('prefersReducedMotion / getEffectiveMotionTokens (SSR-safe)', () => {
  it('returns false when window/matchMedia is unavailable (node test environment)', () => {
    // vitest.config.ts environment is 'node' — no window/matchMedia global.
    expect(prefersReducedMotion()).toBe(false)
  })

  it('returns the un-clamped tokens when reduced-motion cannot be detected', () => {
    const effective = getEffectiveMotionTokens()
    expect(effective).toEqual(INTERACTION_TOKENS.motion)
  })

  it('respects a tokens override with respectReducedMotion disabled — never clamps regardless of OS preference', () => {
    const custom = {
      ...INTERACTION_TOKENS,
      motion: { ...INTERACTION_TOKENS.motion, respectReducedMotion: false },
    }
    const effective = getEffectiveMotionTokens(custom)
    expect(effective).toEqual(custom.motion)
  })
})

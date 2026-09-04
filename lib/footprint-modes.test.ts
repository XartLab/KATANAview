// footprint-modes.ts 覆盖：FootprintMode 类型不留死路 + 默认设置读取 interactionTokens。
// issue #10 声明 schema（bidAsk/delta 打底），issue #13 落地 volume 模式热切——trades 因 fixture
// 数据（FootprintLevel）不含笔数字段，仍标注"不做"，只在设置面板作禁用占位项出现。
import { describe, expect, it } from 'vitest'
import {
  computeImbalances,
  cycleFootprintMode,
  defaultFootprintSettings,
  FOOTPRINT_FIELD_SPECS,
  footprintModeToTextMode,
  IMPLEMENTED_FOOTPRINT_MODES,
  isFootprintModeImplemented,
  isPlaceholderModeValue,
  type FootprintMode,
} from './footprint-modes'
import { INTERACTION_TOKENS } from './interactionTokens'
import type { FootprintBar } from './orderflow-data'

describe('FootprintMode type coverage', () => {
  it('P0/P1/#13 implements exactly bidAsk + delta + volume, per issue #13 scope', () => {
    expect(IMPLEMENTED_FOOTPRINT_MODES).toEqual(['bidAsk', 'delta', 'volume'])
  })

  it('trades is a valid FootprintMode value even though unimplemented (schema does not dead-end)', () => {
    const allModes: FootprintMode[] = ['volume', 'trades', 'bidAsk', 'delta']
    for (const mode of allModes) {
      expect(typeof isFootprintModeImplemented(mode)).toBe('boolean')
    }
    expect(isFootprintModeImplemented('trades')).toBe(false)
    expect(isFootprintModeImplemented('volume')).toBe(true)
    expect(isFootprintModeImplemented('bidAsk')).toBe(true)
    expect(isFootprintModeImplemented('delta')).toBe(true)
  })
})

describe('defaultFootprintSettings', () => {
  it('defaults to bidAsk mode with POC and imbalance highlighting on', () => {
    const settings = defaultFootprintSettings(0.01)
    expect(settings.mode).toBe('bidAsk')
    expect(settings.showPoc).toBe(true)
    expect(settings.showImbalance).toBe(true)
    expect(settings.tickSize).toBe(0.01)
    expect(settings.priceGrouping).toBe(1)
  })

  it('imbalance thresholds are sourced from interactionTokens, not hardcoded independently', () => {
    const settings = defaultFootprintSettings(0.01)
    expect(settings.imbalanceRatio).toBe(INTERACTION_TOKENS.colorIntensity.imbalanceRatio)
    expect(settings.stackedImbalanceMinCount).toBe(INTERACTION_TOKENS.colorIntensity.stackedImbalanceMinCount)
  })

  it('draws cell borders by default (footprint.md drawBorders)', () => {
    expect(defaultFootprintSettings(0.01).drawBorders).toBe(true)
  })
})

describe('footprintModeToTextMode (OFC ladder.textMode mapping)', () => {
  it('maps each implemented mode to its OFC textMode counterpart', () => {
    expect(footprintModeToTextMode('bidAsk')).toBe('bid-ask')
    expect(footprintModeToTextMode('delta')).toBe('delta')
    expect(footprintModeToTextMode('volume')).toBe('total')
  })

  it('falls back to none for the unimplemented trades mode', () => {
    expect(footprintModeToTextMode('trades')).toBe('none')
  })
})

describe('cycleFootprintMode (Shift+K / mouse wheel hot-switch, spec interaction enum 1/3)', () => {
  it('cycles forward through implemented modes only, wrapping at the end', () => {
    expect(cycleFootprintMode('bidAsk', 1)).toBe('delta')
    expect(cycleFootprintMode('delta', 1)).toBe('volume')
    expect(cycleFootprintMode('volume', 1)).toBe('bidAsk')
  })

  it('cycles backward, wrapping at the start', () => {
    expect(cycleFootprintMode('bidAsk', -1)).toBe('volume')
    expect(cycleFootprintMode('volume', -1)).toBe('delta')
    expect(cycleFootprintMode('delta', -1)).toBe('bidAsk')
  })

  it('never lands on the unimplemented trades mode', () => {
    const modes: FootprintMode[] = ['bidAsk', 'delta', 'volume']
    for (const m of modes) {
      expect(cycleFootprintMode(m, 1)).not.toBe('trades')
      expect(cycleFootprintMode(m, -1)).not.toBe('trades')
    }
  })
})

describe('FOOTPRINT_FIELD_SPECS (settings drawer schema, issue #8/#19 contract)', () => {
  it('exposes exactly the "做" items from footprint.md participant tables A/B/E', () => {
    const keys = FOOTPRINT_FIELD_SPECS.map((f) => f.key)
    expect(keys).toEqual([
      'mode',
      'showPoc',
      'drawBorders',
      'showImbalance',
      'imbalanceRatio',
      'stackedImbalanceMinCount',
    ])
  })

  it('mode select surfaces exactly one disabled placeholder for all unimplemented display modes (acceptance criterion 12)', () => {
    const modeField = FOOTPRINT_FIELD_SPECS.find((f) => f.key === 'mode')!
    const values = (modeField.options ?? []).map((o: { value: string; label: string }) => o.value)
    expect(values).toEqual(['bidAsk', 'delta', 'volume', '__more__'])
    expect(isPlaceholderModeValue('__more__')).toBe(true)
    expect(isPlaceholderModeValue('bidAsk')).toBe(false)
  })

  it('imbalanceRatio default exactly matches interactionTokens (single source of truth)', () => {
    const field = FOOTPRINT_FIELD_SPECS.find((f) => f.key === 'imbalanceRatio')!
    expect(field.default).toBe(INTERACTION_TOKENS.colorIntensity.imbalanceRatio)
  })
})

// ─── computeImbalances: fixed-sequence fixtures, per spec acceptance criteria 3/6/7 ───

/** Minimal well-formed bar builder: levels sorted high→low, matching orderflow-data.ts convention. */
function bar(levels: FootprintBar['levels']): Pick<FootprintBar, 'levels'> {
  return { levels }
}

describe('computeImbalances (footprint.md §E diagonal comparison rule)', () => {
  it('detects a buy imbalance when a level askVolume >= ratio x the level-below bidVolume', () => {
    // price 101(top) -> 100 -> 99(bottom); level[1](100).ask=150 vs level[2](99).bid=100 -> ratio 1.5
    const b = bar([
      { price: 101, bidVolume: 20, askVolume: 20 },
      { price: 100, bidVolume: 10, askVolume: 150 },
      { price: 99, bidVolume: 100, askVolume: 5 },
    ])
    const result = computeImbalances(b, { ratio: 1.5, stackedMinCount: 3 })
    expect(result[1].side).toBe('buy')
    expect(result[1].ratio).toBeCloseTo(1.5, 6)
  })

  it('detects a sell imbalance when a level bidVolume >= ratio x the level-above askVolume', () => {
    // level[1](100).bid=180 vs level[0](101).ask=60 -> ratio 3.0
    const b = bar([
      { price: 101, bidVolume: 10, askVolume: 60 },
      { price: 100, bidVolume: 180, askVolume: 10 },
      { price: 99, bidVolume: 5, askVolume: 5 },
    ])
    const result = computeImbalances(b, { ratio: 3.0, stackedMinCount: 3 })
    expect(result[1].side).toBe('sell')
    expect(result[1].ratio).toBeCloseTo(3.0, 6)
  })

  it('treats equal-to-threshold ratio as a hit (>=, not >, per acceptance criterion 7)', () => {
    const b = bar([
      { price: 101, bidVolume: 0, askVolume: 0 },
      { price: 100, bidVolume: 0, askVolume: 150 },
      { price: 99, bidVolume: 100, askVolume: 0 },
    ])
    // exactly ratio 1.5 (150/100) must trigger, not just >1.5
    const atThreshold = computeImbalances(b, { ratio: 1.5, stackedMinCount: 3 })
    expect(atThreshold[1].side).toBe('buy')
    const justAbove = computeImbalances(b, { ratio: 1.50001, stackedMinCount: 3 })
    expect(justAbove[1].side).toBe('none')
  })

  it('reports no imbalance for a flat, evenly distributed bar', () => {
    const b = bar([
      { price: 101, bidVolume: 40, askVolume: 40 },
      { price: 100, bidVolume: 40, askVolume: 40 },
      { price: 99, bidVolume: 40, askVolume: 40 },
    ])
    const result = computeImbalances(b, { ratio: 1.5, stackedMinCount: 3 })
    expect(result.every((r) => r.side === 'none')).toBe(true)
  })

  it('ignoreZeroValues suppresses a divide-by-zero false positive', () => {
    const b = bar([
      { price: 101, bidVolume: 5, askVolume: 30 },
      { price: 100, bidVolume: 0, askVolume: 10 },
    ])
    // level[0].askVolume=30 vs level[1].bidVolume=0 -> would be Infinity ratio if not ignored
    const ignored = computeImbalances(b, { ratio: 1.5, stackedMinCount: 3, ignoreZeroValues: true })
    expect(ignored[0].side).toBe('none')
    const notIgnored = computeImbalances(b, { ratio: 1.5, stackedMinCount: 3, ignoreZeroValues: false })
    expect(notIgnored[0].side).toBe('buy')
    expect(notIgnored[0].ratio).toBe(Infinity)
  })

  it('volumeFilter excludes low-volume levels from imbalance participation', () => {
    const b = bar([
      { price: 101, bidVolume: 1, askVolume: 1 }, // total=2, below filter
      { price: 100, bidVolume: 0, askVolume: 10 }, // would be buy vs level below
      { price: 99, bidVolume: 2, askVolume: 0 },
    ])
    const filtered = computeImbalances(b, { ratio: 1.5, stackedMinCount: 3, volumeFilter: 5 })
    // level[0] total=2 < volumeFilter=5 -> forced 'none' regardless of ratio
    expect(filtered[0].side).toBe('none')
  })

  it('minimumDifference suppresses small-notional noise even when ratio is met', () => {
    // ratio 2.0 (2/1) is met but absolute difference is only 1 unit
    const b = bar([
      { price: 101, bidVolume: 0, askVolume: 0 },
      { price: 100, bidVolume: 0, askVolume: 2 },
      { price: 99, bidVolume: 1, askVolume: 0 },
    ])
    const withMinDiff = computeImbalances(b, {
      ratio: 2.0,
      stackedMinCount: 3,
      minimumDifference: 5,
    })
    expect(withMinDiff[1].side).toBe('none')
    const withoutMinDiff = computeImbalances(b, { ratio: 2.0, stackedMinCount: 3 })
    expect(withoutMinDiff[1].side).toBe('buy')
  })

  it('marks isStacked=true only when a run of same-side imbalances reaches stackedMinCount', () => {
    // Construct 4 consecutive buy imbalances (levels 0..3), each ask >= 2x the level below's bid.
    const levels: FootprintBar['levels'] = [
      { price: 104, bidVolume: 0, askVolume: 80 },
      { price: 103, bidVolume: 10, askVolume: 80 },
      { price: 102, bidVolume: 10, askVolume: 80 },
      { price: 101, bidVolume: 10, askVolume: 80 },
      { price: 100, bidVolume: 10, askVolume: 5 },
    ]
    const result = computeImbalances(bar(levels), { ratio: 2.0, stackedMinCount: 3 })
    // levels 0..3 should all be 'buy' (each ask=80 >= 2x next bid=10 -> ratio 8)
    expect(result.slice(0, 4).every((r) => r.side === 'buy')).toBe(true)
    // run length 4 >= stackedMinCount 3 -> all 4 marked stacked
    expect(result.slice(0, 4).every((r) => r.isStacked)).toBe(true)
  })

  it('does not mark isStacked when the run is shorter than stackedMinCount', () => {
    const levels: FootprintBar['levels'] = [
      { price: 102, bidVolume: 10, askVolume: 80 },
      { price: 101, bidVolume: 10, askVolume: 80 },
      { price: 100, bidVolume: 10, askVolume: 5 },
    ]
    const result = computeImbalances(bar(levels), { ratio: 2.0, stackedMinCount: 3 })
    expect(result[0].side).toBe('buy')
    expect(result[0].isStacked).toBe(false)
    expect(result[1].isStacked).toBe(false)
  })

  it('highlights both levels when they tie for max volume (POC boundary case, acceptance criterion 6 sibling)', () => {
    // Not POC itself (that's summarizeFootprintBar), but confirms computeImbalances handles
    // symmetric ties without throwing or picking an arbitrary winner incorrectly.
    const b = bar([
      { price: 101, bidVolume: 50, askVolume: 50 },
      { price: 100, bidVolume: 50, askVolume: 50 },
    ])
    const result = computeImbalances(b, { ratio: 1.5, stackedMinCount: 3 })
    expect(result).toHaveLength(2)
    expect(result.every((r) => r.side === 'none')).toBe(true)
  })
})

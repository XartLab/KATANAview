// footprint-modes.ts 覆盖：FootprintMode 类型不留死路 + 默认设置读取 interactionTokens。
import { describe, expect, it } from 'vitest'
import {
  defaultFootprintSettings,
  IMPLEMENTED_FOOTPRINT_MODES,
  isFootprintModeImplemented,
  type FootprintMode,
} from './footprint-modes'
import { INTERACTION_TOKENS } from './interactionTokens'

describe('FootprintMode type coverage', () => {
  it('P0/P1 implements exactly bidAsk + delta, per issue #10 scope', () => {
    expect(IMPLEMENTED_FOOTPRINT_MODES).toEqual(['bidAsk', 'delta'])
  })

  it('volume/trades are valid FootprintMode values even though unimplemented (schema does not dead-end)', () => {
    const allModes: FootprintMode[] = ['volume', 'trades', 'bidAsk', 'delta']
    for (const mode of allModes) {
      expect(typeof isFootprintModeImplemented(mode)).toBe('boolean')
    }
    expect(isFootprintModeImplemented('volume')).toBe(false)
    expect(isFootprintModeImplemented('trades')).toBe(false)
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
})

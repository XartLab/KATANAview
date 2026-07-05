// orderflow-chart-settings.ts 覆盖：issue #8 第二个试点面板（OFC 大单气泡阈值 / 每 bar 上限）——
// 出厂默认取 interactionTokens，config 缺字段/非法类型/越界值一律落回默认，实例互不影响。
import { describe, expect, it } from 'vitest'
import {
  defaultOrderflowChartSettings,
  ORDERFLOW_CHART_FIELD_SPECS,
  readOrderflowChartSettings,
  type OrderflowChartSettings,
} from './orderflow-chart-settings'
import { INTERACTION_TOKENS } from './interactionTokens'

describe('defaultOrderflowChartSettings', () => {
  it('sources both defaults from interactionTokens.visibility, not independently hardcoded', () => {
    const settings = defaultOrderflowChartSettings()
    expect(settings.largeTradeMinNotional).toBe(INTERACTION_TOKENS.visibility.largeTradeMinNotional)
    expect(settings.maxBubblesPerBar).toBe(INTERACTION_TOKENS.visibility.maxBubblesPerBar)
  })
})

describe('readOrderflowChartSettings (pure config merge)', () => {
  it('returns defaults when config is undefined', () => {
    expect(readOrderflowChartSettings(undefined)).toEqual(defaultOrderflowChartSettings())
  })

  it('returns defaults when config is an empty object', () => {
    expect(readOrderflowChartSettings({})).toEqual(defaultOrderflowChartSettings())
  })

  it('applies a valid override for largeTradeMinNotional only, leaving maxBubblesPerBar at default', () => {
    const result = readOrderflowChartSettings({ largeTradeMinNotional: 600 })
    expect(result.largeTradeMinNotional).toBe(600)
    expect(result.maxBubblesPerBar).toBe(INTERACTION_TOKENS.visibility.maxBubblesPerBar)
  })

  it('applies a valid override for maxBubblesPerBar only, leaving largeTradeMinNotional at default', () => {
    const result = readOrderflowChartSettings({ maxBubblesPerBar: 5 })
    expect(result.maxBubblesPerBar).toBe(5)
    expect(result.largeTradeMinNotional).toBe(INTERACTION_TOKENS.visibility.largeTradeMinNotional)
  })

  it('two independent config objects (simulating two panel instances) never leak into each other', () => {
    const instanceA = readOrderflowChartSettings({ largeTradeMinNotional: 300 })
    const instanceB = readOrderflowChartSettings({ largeTradeMinNotional: 600 })
    expect(instanceA.largeTradeMinNotional).toBe(300)
    expect(instanceB.largeTradeMinNotional).toBe(600)
  })

  it('falls back to default for non-numeric largeTradeMinNotional', () => {
    const result = readOrderflowChartSettings({ largeTradeMinNotional: 'lots' as unknown as number })
    expect(result.largeTradeMinNotional).toBe(INTERACTION_TOKENS.visibility.largeTradeMinNotional)
  })

  it('falls back to default for negative largeTradeMinNotional', () => {
    const result = readOrderflowChartSettings({ largeTradeMinNotional: -50 })
    expect(result.largeTradeMinNotional).toBe(INTERACTION_TOKENS.visibility.largeTradeMinNotional)
  })

  it('falls back to default for NaN/Infinity largeTradeMinNotional', () => {
    expect(readOrderflowChartSettings({ largeTradeMinNotional: NaN }).largeTradeMinNotional).toBe(
      INTERACTION_TOKENS.visibility.largeTradeMinNotional,
    )
    expect(readOrderflowChartSettings({ largeTradeMinNotional: Infinity }).largeTradeMinNotional).toBe(
      INTERACTION_TOKENS.visibility.largeTradeMinNotional,
    )
  })

  it('falls back to default for maxBubblesPerBar below 1', () => {
    expect(readOrderflowChartSettings({ maxBubblesPerBar: 0 }).maxBubblesPerBar).toBe(
      INTERACTION_TOKENS.visibility.maxBubblesPerBar,
    )
    expect(readOrderflowChartSettings({ maxBubblesPerBar: -3 }).maxBubblesPerBar).toBe(
      INTERACTION_TOKENS.visibility.maxBubblesPerBar,
    )
  })

  it('floors a fractional maxBubblesPerBar (integer count of bubbles)', () => {
    expect(readOrderflowChartSettings({ maxBubblesPerBar: 4.9 }).maxBubblesPerBar).toBe(4)
  })

  it('ignores unrelated keys in config without throwing', () => {
    const result = readOrderflowChartSettings({ unrelatedKey: 'noop' } as unknown as Partial<OrderflowChartSettings>)
    expect(result).toEqual(defaultOrderflowChartSettings())
  })
})

describe('ORDERFLOW_CHART_FIELD_SPECS (settings drawer schema, issue #8 contract)', () => {
  it('declares exactly the two pilot fields as number kind', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    expect(keys).toEqual(['largeTradeMinNotional', 'maxBubblesPerBar'])
    for (const field of ORDERFLOW_CHART_FIELD_SPECS) {
      expect(field.kind).toBe('number')
      expect(field.label).toBeTruthy()
    }
  })

  it('field defaults match interactionTokens (single source of truth)', () => {
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f.default]))
    expect(byKey.largeTradeMinNotional).toBe(INTERACTION_TOKENS.visibility.largeTradeMinNotional)
    expect(byKey.maxBubblesPerBar).toBe(INTERACTION_TOKENS.visibility.maxBubblesPerBar)
  })
})

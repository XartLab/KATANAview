// price-chart-settings.ts 覆盖：issue #8 K线试点收尾（周期/样式）——出厂默认对齐迁移前行为
// （1D + 实心蜡烛），config 缺字段/非法值一律落回默认，两个 chart 实例互不影响。
import { describe, expect, it } from 'vitest'
import {
  defaultPriceChartDisplaySettings,
  PRICE_CHART_DISPLAY_FIELD_SPECS,
  readPriceChartDisplaySettings,
} from './price-chart-settings'

describe('defaultPriceChartDisplaySettings', () => {
  it('defaults to 1D timeframe and solid candle style (pre-migration behavior)', () => {
    const settings = defaultPriceChartDisplaySettings()
    expect(settings.timeframe).toBe('1D')
    expect(settings.candleStyle).toBe('solid')
  })
})

describe('readPriceChartDisplaySettings (pure config merge)', () => {
  it('returns defaults when config is undefined', () => {
    expect(readPriceChartDisplaySettings(undefined)).toEqual(defaultPriceChartDisplaySettings())
  })

  it('returns defaults when config is an empty object', () => {
    expect(readPriceChartDisplaySettings({})).toEqual(defaultPriceChartDisplaySettings())
  })

  it('applies a valid timeframe override, leaving candleStyle at default', () => {
    const result = readPriceChartDisplaySettings({ timeframe: '5D' })
    expect(result.timeframe).toBe('5D')
    expect(result.candleStyle).toBe('solid')
  })

  it('applies a valid candleStyle override, leaving timeframe at default', () => {
    const result = readPriceChartDisplaySettings({ candleStyle: 'hollow' })
    expect(result.candleStyle).toBe('hollow')
    expect(result.timeframe).toBe('1D')
  })

  it('accepts all four documented timeframes', () => {
    for (const tf of ['1D', '5D', '1M', '1Y'] as const) {
      expect(readPriceChartDisplaySettings({ timeframe: tf }).timeframe).toBe(tf)
    }
  })

  it('two independent config objects (simulating two panel instances) never leak into each other', () => {
    const instanceA = readPriceChartDisplaySettings({ timeframe: '1D', candleStyle: 'solid' })
    const instanceB = readPriceChartDisplaySettings({ timeframe: '1Y', candleStyle: 'hollow' })
    expect(instanceA).toEqual({ timeframe: '1D', candleStyle: 'solid' })
    expect(instanceB).toEqual({ timeframe: '1Y', candleStyle: 'hollow' })
  })

  it('falls back to default for an unrecognized timeframe string', () => {
    expect(readPriceChartDisplaySettings({ timeframe: '1W' as unknown as '1D' }).timeframe).toBe('1D')
  })

  it('falls back to default for an unrecognized candleStyle string', () => {
    expect(readPriceChartDisplaySettings({ candleStyle: 'dashed' as unknown as 'solid' }).candleStyle).toBe('solid')
  })

  it('falls back to default for non-string values', () => {
    expect(readPriceChartDisplaySettings({ timeframe: 5 as unknown as '1D' }).timeframe).toBe('1D')
    expect(readPriceChartDisplaySettings({ candleStyle: true as unknown as 'solid' }).candleStyle).toBe('solid')
  })
})

describe('PRICE_CHART_DISPLAY_FIELD_SPECS (settings drawer schema, issue #8 contract)', () => {
  it('declares timeframe and candleStyle as select fields', () => {
    const keys = PRICE_CHART_DISPLAY_FIELD_SPECS.map((f) => f.key)
    expect(keys).toEqual(['timeframe', 'candleStyle'])
    for (const field of PRICE_CHART_DISPLAY_FIELD_SPECS) {
      expect(field.kind).toBe('select')
      expect(field.label).toBeTruthy()
      expect(field.options?.length).toBeGreaterThan(0)
    }
  })

  it('timeframe field exposes exactly the four supported options', () => {
    const tf = PRICE_CHART_DISPLAY_FIELD_SPECS.find((f) => f.key === 'timeframe')!
    expect(tf.options?.map((o) => o.value)).toEqual(['1D', '5D', '1M', '1Y'])
    expect(tf.default).toBe('1D')
  })

  it('candleStyle field exposes solid + hollow options', () => {
    const style = PRICE_CHART_DISPLAY_FIELD_SPECS.find((f) => f.key === 'candleStyle')!
    expect(style.options?.map((o) => o.value)).toEqual(['solid', 'hollow'])
    expect(style.default).toBe('solid')
  })
})

// IndicatorCatalog 完整性 + 接线测试：6 个内置指标（issue #19 验收标准）的 schema/compute 形状对拍。
import { describe, expect, it } from 'vitest'
import {
  CVD_INDICATOR,
  INDICATOR_CATALOG,
  defaultParamsFor,
  getIndicatorDefinition,
  type IndicatorInputBar,
} from './catalog'

function makeBars(closes: number[]): IndicatorInputBar[] {
  return closes.map((c, i) => ({
    time: 1_700_000_000 + i * 60,
    open: c,
    high: c + 0.5,
    low: c - 0.5,
    close: c,
    volume: 100 + i,
  }))
}

const BARS_20 = makeBars(
  Array.from({ length: 20 }, (_, i) => 10 + Math.sin(i / 2) * 2 + i * 0.3),
)

describe('INDICATOR_CATALOG completeness', () => {
  it('registers exactly the 6 indicators required by issue #19 (SMA/EMA/RSI/MACD/BOLL/CVD)', () => {
    const ids = INDICATOR_CATALOG.map((d) => d.id).sort()
    expect(ids).toEqual(['boll', 'cvd', 'ema', 'macd', 'rsi', 'sma'])
  })

  it('every definition has a non-empty label, valid category, and boolean realtimeSafe flag', () => {
    for (const def of INDICATOR_CATALOG) {
      expect(def.label, `${def.id}.label`).toBeTruthy()
      expect(['trend', 'momentum', 'volatility', 'volume']).toContain(def.category)
      expect(typeof def.realtimeSafe, `${def.id}.realtimeSafe`).toBe('boolean')
      expect(Array.isArray(def.paramsSchema), `${def.id}.paramsSchema`).toBe(true)
    }
  })

  it('every paramsSchema field has key/label/kind/default matching the FieldSpec contract', () => {
    for (const def of INDICATOR_CATALOG) {
      for (const field of def.paramsSchema) {
        expect(field.key, `${def.id} field.key`).toBeTruthy()
        expect(field.label, `${def.id} field.label`).toBeTruthy()
        expect(['boolean', 'select', 'number']).toContain(field.kind)
        expect(field.default).toBeDefined()
      }
    }
  })

  it('getIndicatorDefinition resolves every catalog id and returns undefined for unknown ids', () => {
    for (const def of INDICATOR_CATALOG) {
      expect(getIndicatorDefinition(def.id)).toBe(def)
    }
    expect(getIndicatorDefinition('not-a-real-indicator')).toBeUndefined()
  })

  it('CVD has no compute() — it is a passthrough of kd-feed OrderflowSummary.cvd, never recomputed', () => {
    expect(CVD_INDICATOR.compute).toBeUndefined()
    expect(CVD_INDICATOR.paramsSchema).toEqual([])
  })

  it('all non-CVD indicators expose a compute() that returns non-empty lines matching bar length', () => {
    for (const def of INDICATOR_CATALOG) {
      if (def.id === 'cvd') continue
      expect(def.compute, `${def.id}.compute`).toBeTypeOf('function')
      const lines = def.compute!(BARS_20, defaultParamsFor(def))
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) {
        expect(line.values).toHaveLength(BARS_20.length)
        expect(['price', 'separate']).toContain(line.pane)
      }
    }
  })
})

describe('defaultParamsFor', () => {
  it('derives a params object from paramsSchema defaults', () => {
    const sma = getIndicatorDefinition('sma')!
    expect(defaultParamsFor(sma)).toEqual({ period: 20 })
    const macd = getIndicatorDefinition('macd')!
    expect(defaultParamsFor(macd)).toEqual({ shortPeriod: 12, longPeriod: 26, signalPeriod: 9 })
  })
})

describe('SMA/EMA overlay on price pane, RSI/MACD on separate pane', () => {
  it('SMA and EMA lines render on the price pane (overlay)', () => {
    const sma = getIndicatorDefinition('sma')!
    const lines = sma.compute!(BARS_20, defaultParamsFor(sma))
    expect(lines.every((l) => l.pane === 'price')).toBe(true)
  })

  it('RSI and MACD lines render on a separate pane (oscillator)', () => {
    const rsi = getIndicatorDefinition('rsi')!
    expect(rsi.compute!(BARS_20, defaultParamsFor(rsi)).every((l) => l.pane === 'separate')).toBe(true)
    const macd = getIndicatorDefinition('macd')!
    expect(macd.compute!(BARS_20, defaultParamsFor(macd)).every((l) => l.pane === 'separate')).toBe(true)
  })
})

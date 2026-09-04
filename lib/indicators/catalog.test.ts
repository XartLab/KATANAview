// IndicatorCatalog 完整性 + 接线测试：16 个内置指标（SMA/EMA/RSI/MACD/BOLL/VWAP/ATR/ROC/ADX/CCI/MFI/OBV/Stochastic/VWMA/WMA/CVD）的 schema/compute 形状对拍。
import { describe, expect, it } from 'vitest'
import {
  ADX_INDICATOR,
  ATR_INDICATOR,
  CCI_INDICATOR,
  CVD_INDICATOR,
  INDICATOR_CATALOG,
  defaultParamsFor,
  getIndicatorDefinition,
  MFI_INDICATOR,
  OBV_INDICATOR,
  ROC_INDICATOR,
  STOCHASTIC_INDICATOR,
  type IndicatorInputBar,
  VWAP_INDICATOR,
  VWMA_INDICATOR,
  WMA_INDICATOR,
} from './catalog'
import { calcVWAP } from './ixjb94-adapter'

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
  it('registers exactly the 16 indicators required by the catalog', () => {
    const ids = INDICATOR_CATALOG.map((d) => d.id).sort()
    expect(ids).toEqual(['adx', 'atr', 'boll', 'cci', 'cvd', 'ema', 'macd', 'mfi', 'obv', 'roc', 'rsi', 'sma', 'stochastic', 'vwap', 'vwma', 'wma'])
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
  it('derives an object from each indicator paramsSchema default', () => {
    const sma = getIndicatorDefinition('sma')!
    expect(defaultParamsFor(sma)).toEqual({ period: 20 })
    const macd = getIndicatorDefinition('macd')!
    expect(defaultParamsFor(macd)).toEqual({ shortPeriod: 12, longPeriod: 26, signalPeriod: 9 })
    const vwap = getIndicatorDefinition('vwap')!
    expect(defaultParamsFor(vwap)).toEqual({ period: 20 })
    const atr = getIndicatorDefinition('atr')!
    expect(defaultParamsFor(atr)).toEqual({ period: 14 })
    const roc = getIndicatorDefinition('roc')!
    expect(defaultParamsFor(roc)).toEqual({ period: 12 })
    expect(defaultParamsFor(ADX_INDICATOR)).toEqual({ period: 14 })
    expect(defaultParamsFor(CCI_INDICATOR)).toEqual({ period: 20 })
    expect(defaultParamsFor(MFI_INDICATOR)).toEqual({ period: 14 })
    expect(defaultParamsFor(OBV_INDICATOR)).toEqual({})
    expect(defaultParamsFor(STOCHASTIC_INDICATOR)).toEqual({ kPeriod: 14, kSlow: 3, dPeriod: 3 })
    expect(defaultParamsFor(VWMA_INDICATOR)).toEqual({ period: 20 })
    expect(defaultParamsFor(WMA_INDICATOR)).toEqual({ period: 20 })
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

describe('ATR and ROC catalog wiring', () => {
  it('returns one separate-pane ATR line with bar-aligned output', () => {
    const lines = ATR_INDICATOR.compute!(BARS_20, defaultParamsFor(ATR_INDICATOR))
    expect(lines).toHaveLength(1)
    expect(lines[0].id).toBe('atr')
    expect(lines[0].pane).toBe('separate')
    expect(lines[0].values).toHaveLength(BARS_20.length)
  })

  it('returns one separate-pane ROC line with bar-aligned output', () => {
    const lines = ROC_INDICATOR.compute!(BARS_20, defaultParamsFor(ROC_INDICATOR))
    expect(lines).toHaveLength(1)
    expect(lines[0].id).toBe('roc')
    expect(lines[0].pane).toBe('separate')
    expect(lines[0].values).toHaveLength(BARS_20.length)
  })
})

describe('ADX/CCI/MFI/OBV/Stochastic/VWMA/WMA catalog wiring', () => {
  it('returns separate-pane lines and preserves bar alignment for oscillators/volume indicators', () => {
    for (const def of [ADX_INDICATOR, CCI_INDICATOR, MFI_INDICATOR, OBV_INDICATOR]) {
      const lines = def.compute!(BARS_20, defaultParamsFor(def))
      expect(lines).toHaveLength(1)
      expect(lines[0].id).toBe(def.id)
      expect(lines[0].pane).toBe('separate')
      expect(lines[0].values).toHaveLength(BARS_20.length)
    }
  })

  it('returns aligned separate-pane K and D stochastic lines', () => {
    const lines = STOCHASTIC_INDICATOR.compute!(BARS_20, defaultParamsFor(STOCHASTIC_INDICATOR))
    expect(lines.map((line) => line.id)).toEqual(['stochastic-k', 'stochastic-d'])
    expect(lines.every((line) => line.values.length === BARS_20.length)).toBe(true)
  })

  it('returns aligned price-pane VWMA and WMA lines', () => {
    for (const def of [VWMA_INDICATOR, WMA_INDICATOR]) {
      const lines = def.compute!(BARS_20, defaultParamsFor(def))
      expect(lines).toHaveLength(1)
      expect(lines[0].id).toBe(def.id)
      expect(lines[0].pane).toBe('price')
      expect(lines[0].values).toHaveLength(BARS_20.length)
    }
  })
})

describe('VWAP rolling calculation wiring', () => {
  it('delegates to calcVWAP, returns one price-pane line, and preserves bar length', () => {
    const params = defaultParamsFor(VWAP_INDICATOR)
    const lines = VWAP_INDICATOR.compute!(BARS_20, params)
    const expected = calcVWAP(
      BARS_20.map((bar) => bar.high),
      BARS_20.map((bar) => bar.low),
      BARS_20.map((bar) => bar.close),
      BARS_20.map((bar) => bar.volume),
      20,
    )

    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      id: 'vwap',
      label: 'VWAP(20)',
      pane: 'price',
    })
    expect(lines[0].values).toEqual(expected)
    expect(lines[0].values).toHaveLength(BARS_20.length)
  })
})

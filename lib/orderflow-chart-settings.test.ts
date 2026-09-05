// orderflow-chart-settings.ts 覆盖：issue #8 第二个试点面板（OFC 大单气泡阈值 / 每 bar 上限）——
// 出厂默认取 interactionTokens，config 缺字段/非法类型/越界值一律落回默认，实例互不影响。
import { describe, expect, it } from 'vitest'
import {
  CLUSTER_KINDS,
  clusterScalingOption,
  defaultOrderflowChartSettings,
  HEAT_SCHEME_LABELS,
  HEATMAP_VISIBILITY_DEFAULT,
  heatmapVisibilityToAlphaMax,
  HYBRID_SCALING_WEIGHT,
  ORDERFLOW_CHART_FIELD_SPECS,
  readOrderflowChartSettings,
  type OrderflowChartSettings,
} from './orderflow-chart-settings'
import { INTERACTION_TOKENS } from './interactionTokens'
import { HEAT_SCHEMES, OFC_DEFAULT_OPTIONS } from '@katana/ofc'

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

describe('Footprint 面板设置（PRD footprint-panel.md §2.1–§2.4）', () => {
  it('defaults: bidAsk / visibleRange / naked POC on / grouping 1', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.clusterKind).toBe('bidAsk')
    expect(s.cellShape).toBe('advanced')
    expect(s.footprintColors).toBe('default')
    expect(s.colorIntensity).toBe(100)
    expect(s.fontSize).toBe('default')
    expect(s.volumeUnit).toBe('usd')
    expect(s.volumeColoring).toBe('mono')
    expect(s.clusterScaling).toBe('datapoint')
    expect(s.showNakedPoc).toBe(false)
    expect(s.footprintPriceGrouping).toBe(0) // 0 = 自动按格高合并
    expect(s.showHeatmap).toBe(true)
    expect(s.showDeltaPane).toBe(false)
    expect(s.showCvdPane).toBe(false)
    expect(s.showVolumePane).toBe(false)
    expect(s.showSignals).toBe(false)
  })

  it('accepts each of the four cluster kinds and three scalings; rejects unknown strings', () => {
    for (const k of CLUSTER_KINDS) expect(readOrderflowChartSettings({ clusterKind: k }).clusterKind).toBe(k)
    expect(readOrderflowChartSettings({ clusterKind: 'table' }).clusterKind).toBe('bidAsk') // v2 无 Table 模式
    expect(readOrderflowChartSettings({ cellShape: 'basic' }).cellShape).toBe('basic')
    expect(readOrderflowChartSettings({ footprintColors: 'sapphire' }).footprintColors).toBe('sapphire')
    expect(readOrderflowChartSettings({ colorIntensity: '125' as unknown as number }).colorIntensity).toBe(125)
    expect(readOrderflowChartSettings({ colorIntensity: 90 }).colorIntensity).toBe(100)
    expect(readOrderflowChartSettings({ volumeUnit: 'coin' }).volumeUnit).toBe('coin')
    expect(readOrderflowChartSettings({ clusterScaling: 'visibleRange' }).clusterScaling).toBe('visibleRange')
    expect(readOrderflowChartSettings({ clusterScaling: 'hybrid' }).clusterScaling).toBe('hybrid')
    expect(readOrderflowChartSettings({ clusterScaling: 'global' }).clusterScaling).toBe('datapoint')
  })

  it('showNakedPoc: only booleans override; grouping: floors, rejects <1 / non-finite', () => {
    expect(readOrderflowChartSettings({ showNakedPoc: true }).showNakedPoc).toBe(true)
    expect(readOrderflowChartSettings({ showNakedPoc: 'no' }).showNakedPoc).toBe(false)
    expect(readOrderflowChartSettings({ footprintPriceGrouping: 3.7 }).footprintPriceGrouping).toBe(3)
    expect(readOrderflowChartSettings({ footprintPriceGrouping: 1 }).footprintPriceGrouping).toBe(1)
    expect(readOrderflowChartSettings({ footprintPriceGrouping: -2 }).footprintPriceGrouping).toBe(0)
    expect(readOrderflowChartSettings({ footprintPriceGrouping: NaN }).footprintPriceGrouping).toBe(0)
  })

  it('sub-pane / signal toggles: only booleans override', () => {
    expect(readOrderflowChartSettings({ showCvdPane: true }).showCvdPane).toBe(true)
    expect(readOrderflowChartSettings({ showVolumePane: true }).showVolumePane).toBe(true)
    expect(readOrderflowChartSettings({ showSignals: 'off' }).showSignals).toBe(false)
  })

  it('clusterScalingOption expands hybrid into the engine {hybrid: weight} form', () => {
    expect(clusterScalingOption('visibleRange')).toBe('visibleRange')
    expect(clusterScalingOption('datapoint')).toBe('datapoint')
    expect(clusterScalingOption('hybrid')).toEqual({ hybrid: HYBRID_SCALING_WEIGHT })
  })
})

describe('订单簿热图设置（CERE-334 / PRD orderbook-heatmap.md §3）', () => {
  it('defaults: viridis / visibility mirrors OFC_DEFAULT_OPTIONS.heatmapAlphaMax / labels on / big-order labels off', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.heatmapColorScheme).toBe('viridis')
    expect(s.heatmapVisibility).toBe(HEATMAP_VISIBILITY_DEFAULT)
    expect(HEATMAP_VISIBILITY_DEFAULT).toBe(Math.round(OFC_DEFAULT_OPTIONS.heatmapAlphaMax * 100))
    expect(s.heatmapLabels).toBe(true)
    expect(s.bigOrderLabelMinNotional).toBe(0)
  })

  it('heatmapColorScheme: all 12 engine keys accepted, Charting Library aliases normalized, unknown → default', () => {
    for (const scheme of HEAT_SCHEMES) expect(readOrderflowChartSettings({ heatmapColorScheme: scheme }).heatmapColorScheme).toBe(scheme)
    expect(readOrderflowChartSettings({ heatmapColorScheme: 'red-green' }).heatmapColorScheme).toBe('rg')
    expect(readOrderflowChartSettings({ heatmapColorScheme: 'blue-yellow' }).heatmapColorScheme).toBe('by')
    expect(readOrderflowChartSettings({ heatmapColorScheme: 'rainbow' }).heatmapColorScheme).toBe('viridis')
    expect(readOrderflowChartSettings({ heatmapColorScheme: 7 }).heatmapColorScheme).toBe('viridis')
  })

  it('heatmapVisibility: clamps to 0..100 and rounds; non-finite → default; 0 maps to alphaMax 0 (layer off)', () => {
    expect(readOrderflowChartSettings({ heatmapVisibility: 0 }).heatmapVisibility).toBe(0)
    expect(readOrderflowChartSettings({ heatmapVisibility: 100 }).heatmapVisibility).toBe(100)
    expect(readOrderflowChartSettings({ heatmapVisibility: 140 }).heatmapVisibility).toBe(100)
    expect(readOrderflowChartSettings({ heatmapVisibility: -5 }).heatmapVisibility).toBe(0)
    expect(readOrderflowChartSettings({ heatmapVisibility: 33.6 }).heatmapVisibility).toBe(34)
    expect(readOrderflowChartSettings({ heatmapVisibility: NaN }).heatmapVisibility).toBe(HEATMAP_VISIBILITY_DEFAULT)
    expect(readOrderflowChartSettings({ heatmapVisibility: '50' }).heatmapVisibility).toBe(HEATMAP_VISIBILITY_DEFAULT)
    expect(heatmapVisibilityToAlphaMax(0)).toBe(0)
    expect(heatmapVisibilityToAlphaMax(78)).toBeCloseTo(0.78, 9)
    expect(heatmapVisibilityToAlphaMax(100)).toBe(1)
    expect(heatmapVisibilityToAlphaMax(250)).toBe(1)
    expect(heatmapVisibilityToAlphaMax(NaN)).toBeCloseTo(HEATMAP_VISIBILITY_DEFAULT / 100, 9)
  })

  it('heatmapLabels: only booleans; bigOrderLabelMinNotional: finite ≥ 0 else default', () => {
    expect(readOrderflowChartSettings({ heatmapLabels: false }).heatmapLabels).toBe(false)
    expect(readOrderflowChartSettings({ heatmapLabels: 'yes' }).heatmapLabels).toBe(true)
    expect(readOrderflowChartSettings({ bigOrderLabelMinNotional: 250_000 }).bigOrderLabelMinNotional).toBe(250_000)
    expect(readOrderflowChartSettings({ bigOrderLabelMinNotional: -1 }).bigOrderLabelMinNotional).toBe(0)
    expect(readOrderflowChartSettings({ bigOrderLabelMinNotional: Infinity }).bigOrderLabelMinNotional).toBe(0)
  })

  it('scheme select options cover exactly the engine key set with a label each', () => {
    const field = ORDERFLOW_CHART_FIELD_SPECS.find((f) => f.key === 'heatmapColorScheme')!
    expect(field.kind).toBe('select')
    expect(field.default).toBe('viridis')
    expect(field.options!.map((o) => o.value)).toEqual([...HEAT_SCHEMES])
    for (const o of field.options!) expect(o.label).toBe(HEAT_SCHEME_LABELS[o.value as keyof typeof HEAT_SCHEME_LABELS])
  })
})

describe('ORDERFLOW_CHART_FIELD_SPECS (settings drawer schema, issue #8 contract)', () => {
  it('declares the two pilot bubble fields plus the four PRD footprint fields', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    expect(keys).toEqual([
      'largeTradeMinNotional',
      'maxBubblesPerBar',
      'clusterKind',
      'cellShape',
      'footprintColors',
      'colorIntensity',
      'fontSize',
      'volumeUnit',
      'volumeColoring',
      'clusterScaling',
      'showNakedPoc',
      'footprintPriceGrouping',
      'showHeatmap',
      'heatmapVisibility',
      'heatmapColorScheme',
      'heatmapLabels',
      'bigOrderLabelMinNotional',
      'showDeltaPane',
      'showCvdPane',
      'showVolumePane',
      'showSignals',
    ])
    const kinds = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f.kind]))
    expect(kinds.largeTradeMinNotional).toBe('number')
    expect(kinds.maxBubblesPerBar).toBe('number')
    expect(kinds.clusterKind).toBe('select')
    expect(kinds.clusterScaling).toBe('select')
    expect(kinds.showNakedPoc).toBe('boolean')
    expect(kinds.footprintPriceGrouping).toBe('number')
    for (const field of ORDERFLOW_CHART_FIELD_SPECS) expect(field.label).toBeTruthy()
    // select 选项与 readOrderflowChartSettings 接受的值集一致（抽屉里选得到的都存得下）
    const kindOpts = ORDERFLOW_CHART_FIELD_SPECS.find((f) => f.key === 'clusterKind')!.options!.map((o) => o.value)
    expect(kindOpts).toEqual([...CLUSTER_KINDS])
  })

  it('field defaults match interactionTokens (single source of truth)', () => {
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f.default]))
    expect(byKey.largeTradeMinNotional).toBe(INTERACTION_TOKENS.visibility.largeTradeMinNotional)
    expect(byKey.maxBubblesPerBar).toBe(INTERACTION_TOKENS.visibility.maxBubblesPerBar)
  })
})

// orderflow-chart-settings.ts 覆盖：issue #8 第二个试点面板（OFC 大单气泡阈值 / 每 bar 上限）——
// 出厂默认取 interactionTokens，config 缺字段/非法类型/越界值一律落回默认，实例互不影响。
import { describe, expect, it } from 'vitest'
import {
  CHART_TYPE_LABELS,
  CHART_TYPE_OPTIONS,
  CLUSTER_KINDS,
  CLUSTER_SEARCH_NUMBER_FIELDS,
  CLUSTER_SEARCH_SLOT_COLORS,
  CLUSTER_SEARCH_SLOTS,
  CLUSTER_SEARCH_STYLE_OPTIONS,
  clusterScalingOption,
  clusterSearchRulesFromSettings,
  csKey,
  CVD_RESETS,
  DELTA_STRIP_STYLES,
  CUSTOM_COLOR_PRESETS,
  defaultOrderflowChartSettings,
  DEPTH_PROFILE_BRIGHTNESS_LABELS,
  DEPTH_PROFILE_LENGTH_RANGE,
  DEPTH_PROFILE_SOURCE_LABELS,
  depthUnitFromSymbol,
  HEATMAP_GROUP_KEYS,
  HEAT_SCHEME_LABELS,
  HEATMAP_VISIBILITY_DEFAULT,
  heatmapVisibilityToAlphaMax,
  HYBRID_SCALING_WEIGHT,
  IMBALANCE_COLOR_PRESETS,
  IMBALANCE_MAX_AGES,
  IMBALANCE_MAX_FILLED_RAYS_RANGE,
  IMBALANCE_MIN_ROWS,
  IMBALANCE_MODES,
  IMBALANCE_RATIO_PRESETS,
  IMBALANCE_RATIO_RANGE,
  IMBALANCE_RAY_LINE_STYLES,
  IMBALANCE_RAY_LINE_WIDTHS,
  imbalanceMaxAgeOption,
  imbalanceRatioOption,
  LARGE_TRADE_SCALE_RANGE,
  ORDERFLOW_CHART_FIELD_SPECS,
  TOOLTIP_MODE_OPTIONS,
  POC_MARKERS,
  PROFILE_BAR_OPTIONS,
  PROFILE_TYPE_OPTIONS,
  PROFILE_WIDTH_PCT_RANGE,
  readOrderflowChartSettings,
  SESSION_VA_RANGES,
  SIGNAL_MARKER_SETTING_KEYS,
  signalMarkersFromSettings,
  STATS_ROW_SETTING_KEYS,
  statsRowsFromSettings,
  TICK_COLUMN_WIDTH_RANGE,
  TICK_GROUPING_RANGE,
  TICK_HEATMAP_GROUP_KEYS,
  TICK_ROW_HEIGHT_RANGE,
  VALUE_AREA_PCT_RANGE,
  VOLUME_COLOR_MODES,
  VOLUME_MA_PERIOD_RANGE,
  VRVP_RANGES,
  VRVP_TYPES,
  clusterSearchSlotDefaults,
  clusterSearchSlotOf,
  SETTINGS_TAB_META,
  SETTINGS_TABS,
  settingsFieldLabel,
  settingsGroupOf,
  settingsTabOf,
  settingsTabSections,
  type OrderflowChartSettings,
  type SettingsTab,
} from './orderflow-chart-settings'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FieldSpec } from './panel-spec'

/** 设置抽屉 Large Trades 组（CERE-346）：两项历史气泡键 + 七项新键，连续排在 schema 最前 */
const LARGE_TRADE_KEYS = [
  'largeTradeMinNotional',
  'maxBubblesPerBar',
  'largeTradeStyle',
  'largeTradeShape',
  'largeTradeBubbleScale',
  'largeTradeNotionalMin',
  'largeTradeNotionalMax',
  'largeTradeShowLabels',
  'largeTradeWhaleThreshold',
]
import { INTERACTION_TOKENS } from './interactionTokens'
import { CHART_TYPES, CLUSTER_KIND_ORDER, CLUSTER_SEARCH_MAX_RULES, CLUSTER_SEARCH_STYLES, DEFAULT_SIGNAL_MARKERS, DEFAULT_STAT_ROWS, DELTA_STRIP_STYLES as ENGINE_DELTA_STRIP_STYLES, DEPTH_PROFILE_BRIGHTNESS, DEPTH_PROFILE_SOURCES, FOOTPRINT_COLOR_MODES, HEAT_SCHEMES, IMBALANCE_MAX_AGE_ALL, NUMBER_FORMATS, OFC_DEFAULT_OPTIONS, POC_MARKERS as OFC_POC_MARKERS, PROFILE_BARS, PROFILE_TYPES, PROFILE_WIDTH_PCT_DEFAULT, PROFILE_WIDTH_PCT_MAX, PROFILE_WIDTH_PCT_MIN, RAY_LINE_STYLES, RAY_LINE_WIDTH_MAX, RAY_LINE_WIDTH_MIN, SESSION_VA_RANGES as OFC_SESSION_VA_RANGES, STAT_ROW_KEYS, STAT_ROW_LABELS, TICK_COLUMN_WIDTH_DEFAULT, TICK_COLUMN_WIDTH_MAX, TICK_COLUMN_WIDTH_MIN, TICK_GROUPING_MAX, TICK_ROW_HEIGHT_MAX, TICK_ROW_HEIGHT_MIN, TOOLTIP_MODES } from '@katana/ofc'

/** 设置抽屉 Statistic 组（CERE-345）：面板开关 + 十二行勾选，连续排在 schema 最后 */
const STATS_KEYS = ['showStatsPane', ...STAT_ROW_KEYS.map((k) => STATS_ROW_SETTING_KEYS[k])]
/** 设置抽屉 Signals 组（CERE-337）：六种标签开关 + 五槽 Cluster Search × 10 键 = 56 项，连续排在 schema 最后 */
const SIGNALS_KEYS = [
  ...SIGNAL_MARKER_SETTING_KEYS,
  ...CLUSTER_SEARCH_SLOTS.flatMap((slot) => [csKey(slot, 'Enabled'), ...CLUSTER_SEARCH_NUMBER_FIELDS.map((f) => csKey(slot, f)), csKey(slot, 'Color'), csKey(slot, 'Style')]),
]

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
    expect(s.footprintTickSize).toBe(0) // 0 = 自动（交易所 tick × 行高合并）
    expect(s.showHeatmap).toBe(true)
    expect(s.showDeltaPane).toBe(false)
    expect(s.showCvdPane).toBe(false)
    expect(s.showSignals).toBe(false)
    // CERE-347 Volume 叠加 / VRVP：默认关，参数镜像 OFC_DEFAULT_OPTIONS
    expect(s.showVolumeOverlay).toBe(false)
    expect(s.volumeColorMode).toBe('classic')
    expect(s.volumeMaPeriod).toBe(20)
    expect(s.showVolumeMa).toBe(true)
    expect(s.showClimax).toBe(true)
    expect(s.volumeMinFilter).toBe(0)
    expect(s.showVolumeProfile).toBe(false)
    expect(s.vrvpType).toBe('volume')
    expect(s.valueAreaPct).toBe(70)
    expect(s.vrvpRange).toBe('visible')
    expect(s.showVrvpPocLine).toBe(true)
    expect(s.volumeProfileWidth).toBe(80)
    expect('showVolumePane' in s).toBe(false) // v1 Volume 子面板已删除
  })

  it('CLUSTER_KINDS 与引擎 CLUSTER_KIND_ORDER 完全一致（快捷键 1–7 顺序；CERE-329）', () => {
    expect([...CLUSTER_KINDS]).toEqual([...CLUSTER_KIND_ORDER])
    expect(CLUSTER_KINDS).toHaveLength(7)
  })

  it('accepts each of the seven cluster kinds and three scalings; rejects unknown strings', () => {
    for (const k of CLUSTER_KINDS) expect(readOrderflowChartSettings({ clusterKind: k }).clusterKind).toBe(k)
    expect(readOrderflowChartSettings({ clusterKind: 'table' }).clusterKind).toBe('table') // CERE-329：ATAS Table 回来了
    expect(readOrderflowChartSettings({ clusterKind: 'heatmap' }).clusterKind).toBe('bidAsk')
    expect(readOrderflowChartSettings({ cellShape: 'basic' }).cellShape).toBe('basic')
    expect(readOrderflowChartSettings({ footprintColors: 'sapphire' }).footprintColors).toBe('sapphire')
    expect(readOrderflowChartSettings({ colorIntensity: '125' as unknown as number }).colorIntensity).toBe(125)
    expect(readOrderflowChartSettings({ colorIntensity: 90 }).colorIntensity).toBe(100)
    expect(readOrderflowChartSettings({ volumeUnit: 'coin' }).volumeUnit).toBe('coin')
    expect(readOrderflowChartSettings({ clusterScaling: 'visibleRange' }).clusterScaling).toBe('visibleRange')
    expect(readOrderflowChartSettings({ clusterScaling: 'hybrid' }).clusterScaling).toBe('hybrid')
    expect(readOrderflowChartSettings({ clusterScaling: 'global' }).clusterScaling).toBe('datapoint')
  })

  it('showNakedPoc: only booleans override; tick: rejects negative / non-finite', () => {
    expect(readOrderflowChartSettings({ showNakedPoc: true }).showNakedPoc).toBe(true)
    expect(readOrderflowChartSettings({ showNakedPoc: 'no' }).showNakedPoc).toBe(false)
    expect(readOrderflowChartSettings({ footprintTickSize: 10 }).footprintTickSize).toBe(10)
    expect(readOrderflowChartSettings({ footprintTickSize: 0.5 }).footprintTickSize).toBe(0.5)
    expect(readOrderflowChartSettings({ footprintTickSize: -2 }).footprintTickSize).toBe(0)
    expect(readOrderflowChartSettings({ footprintTickSize: NaN }).footprintTickSize).toBe(0)
  })

  it('sub-pane / signal toggles: only booleans override', () => {
    expect(readOrderflowChartSettings({ showCvdPane: true }).showCvdPane).toBe(true)
    expect(readOrderflowChartSettings({ showSignals: 'off' }).showSignals).toBe(false)
    // 旧 config 里残留的 showVolumePane 被忽略，不落到结果里
    const legacy = readOrderflowChartSettings({ showVolumePane: true } as Record<string, unknown>)
    expect('showVolumePane' in legacy).toBe(false)
    expect(legacy).toEqual(defaultOrderflowChartSettings())
  })

  it('clusterScalingOption expands hybrid into the engine {hybrid: weight} form', () => {
    expect(clusterScalingOption('visibleRange')).toBe('visibleRange')
    expect(clusterScalingOption('datapoint')).toBe('datapoint')
    expect(clusterScalingOption('hybrid')).toEqual({ hybrid: HYBRID_SCALING_WEIGHT })
  })
})

describe('Large Trades 设置（PRD large-trades.md / CERE-346）', () => {
  it('defaults: flat / circle / 100% / 自动窗口（0）/ 标签开 / whale 自动（0）', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.largeTradeStyle).toBe('flat')
    expect(s.largeTradeShape).toBe('circle')
    expect(s.largeTradeBubbleScale).toBe(LARGE_TRADE_SCALE_RANGE.default)
    expect(s.largeTradeNotionalMin).toBe(0)
    expect(s.largeTradeNotionalMax).toBe(0)
    expect(s.largeTradeShowLabels).toBe(true)
    expect(s.largeTradeWhaleThreshold).toBe(0)
  })

  it('style / shape: only the enum values override; unknown strings fall back', () => {
    expect(readOrderflowChartSettings({ largeTradeStyle: '3d' }).largeTradeStyle).toBe('3d')
    expect(readOrderflowChartSettings({ largeTradeStyle: 'neon' }).largeTradeStyle).toBe('flat')
    for (const shape of ['circle', 'square', 'triangle'] as const) {
      expect(readOrderflowChartSettings({ largeTradeShape: shape }).largeTradeShape).toBe(shape)
    }
    expect(readOrderflowChartSettings({ largeTradeShape: 'star' }).largeTradeShape).toBe('circle')
  })

  it('bubbleScale: rounded within 50–200; out-of-range / non-numeric fall back to 100', () => {
    expect(readOrderflowChartSettings({ largeTradeBubbleScale: 150 }).largeTradeBubbleScale).toBe(150)
    expect(readOrderflowChartSettings({ largeTradeBubbleScale: 74.6 }).largeTradeBubbleScale).toBe(75)
    expect(readOrderflowChartSettings({ largeTradeBubbleScale: 49 }).largeTradeBubbleScale).toBe(100)
    expect(readOrderflowChartSettings({ largeTradeBubbleScale: 201 }).largeTradeBubbleScale).toBe(100)
    expect(readOrderflowChartSettings({ largeTradeBubbleScale: NaN }).largeTradeBubbleScale).toBe(100)
    expect(readOrderflowChartSettings({ largeTradeBubbleScale: '150' as unknown as number }).largeTradeBubbleScale).toBe(100)
  })

  it('notional window / whale threshold: finite ≥ 0 kept as-is (0 = auto); negative / non-finite fall back to 0', () => {
    expect(readOrderflowChartSettings({ largeTradeNotionalMin: 25_000 }).largeTradeNotionalMin).toBe(25_000)
    expect(readOrderflowChartSettings({ largeTradeNotionalMax: 1e6 }).largeTradeNotionalMax).toBe(1e6)
    expect(readOrderflowChartSettings({ largeTradeWhaleThreshold: 5e5 }).largeTradeWhaleThreshold).toBe(5e5)
    expect(readOrderflowChartSettings({ largeTradeNotionalMin: -1 }).largeTradeNotionalMin).toBe(0)
    expect(readOrderflowChartSettings({ largeTradeNotionalMax: Infinity }).largeTradeNotionalMax).toBe(0)
    expect(readOrderflowChartSettings({ largeTradeWhaleThreshold: 'big' as unknown as number }).largeTradeWhaleThreshold).toBe(0)
  })

  it('showLabels: only booleans override', () => {
    expect(readOrderflowChartSettings({ largeTradeShowLabels: false }).largeTradeShowLabels).toBe(false)
    expect(readOrderflowChartSettings({ largeTradeShowLabels: 'no' as unknown as boolean }).largeTradeShowLabels).toBe(true)
  })

  it('FieldSpecs: the nine Large Trades fields lead the schema as one labelled group; select options match the accepted value sets', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    expect(keys.slice(0, LARGE_TRADE_KEYS.length)).toEqual(LARGE_TRADE_KEYS)
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of LARGE_TRADE_KEYS) expect(byKey[k].label.startsWith('Large Trades · ')).toBe(true)
    expect(byKey.largeTradeStyle.options!.map((o) => o.value)).toEqual(['flat', '3d'])
    expect(byKey.largeTradeShape.options!.map((o) => o.value)).toEqual(['circle', 'square', 'triangle'])
    expect(byKey.largeTradeBubbleScale).toMatchObject({ kind: 'number', default: LARGE_TRADE_SCALE_RANGE.default })
    expect(byKey.largeTradeNotionalMin).toMatchObject({ kind: 'number', default: 0 })
    expect(byKey.largeTradeNotionalMax).toMatchObject({ kind: 'number', default: 0 })
    expect(byKey.largeTradeShowLabels).toMatchObject({ kind: 'boolean', default: true })
    expect(byKey.largeTradeWhaleThreshold).toMatchObject({ kind: 'number', default: 0 })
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

describe('Heatmap 组：Depth Profile / Wall Signals / Magnifier（CERE-338 / PRD orderbook-heatmap.md §3）', () => {
  it('defaults mirror engine OFC_DEFAULT_OPTIONS: profile off / heatmap / normal / 100, walls off / auto, magnifier on', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.showDepthProfile).toBe(OFC_DEFAULT_OPTIONS.showDepthProfile)
    expect(s.depthProfileSource).toBe(OFC_DEFAULT_OPTIONS.depthProfileSource)
    expect(s.depthProfileBrightness).toBe(OFC_DEFAULT_OPTIONS.depthProfileBrightness)
    expect(s.depthProfileLength).toBe(OFC_DEFAULT_OPTIONS.depthProfileLength)
    expect(s.showWallSignals).toBe(OFC_DEFAULT_OPTIONS.showWallSignals)
    expect(s.wallMinNotional).toBe(OFC_DEFAULT_OPTIONS.wallMinNotional)
    expect(s.showHeatmapMagnifier).toBe(OFC_DEFAULT_OPTIONS.showHeatmapMagnifier)
    expect([s.showDepthProfile, s.depthProfileSource, s.depthProfileBrightness, s.depthProfileLength, s.showWallSignals, s.wallMinNotional, s.showHeatmapMagnifier]).toEqual([
      false,
      'heatmap',
      'normal',
      100,
      false,
      0,
      true,
    ])
    expect(DEPTH_PROFILE_LENGTH_RANGE).toEqual({ min: 30, max: 200, default: 100 })
  })

  it('enums: every engine source / brightness accepted, unknown → default; booleans only booleans', () => {
    for (const src of DEPTH_PROFILE_SOURCES) expect(readOrderflowChartSettings({ depthProfileSource: src }).depthProfileSource).toBe(src)
    expect(readOrderflowChartSettings({ depthProfileSource: 'exchange' }).depthProfileSource).toBe('heatmap')
    for (const b of DEPTH_PROFILE_BRIGHTNESS) expect(readOrderflowChartSettings({ depthProfileBrightness: b }).depthProfileBrightness).toBe(b)
    expect(readOrderflowChartSettings({ depthProfileBrightness: 'neon' }).depthProfileBrightness).toBe('normal')
    expect(readOrderflowChartSettings({ showDepthProfile: true }).showDepthProfile).toBe(true)
    expect(readOrderflowChartSettings({ showDepthProfile: 'yes' }).showDepthProfile).toBe(false)
    expect(readOrderflowChartSettings({ showWallSignals: true }).showWallSignals).toBe(true)
    expect(readOrderflowChartSettings({ showWallSignals: 1 }).showWallSignals).toBe(false)
    expect(readOrderflowChartSettings({ showHeatmapMagnifier: false }).showHeatmapMagnifier).toBe(false)
    expect(readOrderflowChartSettings({ showHeatmapMagnifier: 'off' }).showHeatmapMagnifier).toBe(true)
  })

  it('depthProfileLength clamps 30..200 and rounds; wallMinNotional finite ≥ 0 else default (0 = auto)', () => {
    expect(readOrderflowChartSettings({ depthProfileLength: 10 }).depthProfileLength).toBe(30)
    expect(readOrderflowChartSettings({ depthProfileLength: 250 }).depthProfileLength).toBe(200)
    expect(readOrderflowChartSettings({ depthProfileLength: 149.6 }).depthProfileLength).toBe(150)
    expect(readOrderflowChartSettings({ depthProfileLength: NaN }).depthProfileLength).toBe(100)
    expect(readOrderflowChartSettings({ depthProfileLength: '80' }).depthProfileLength).toBe(100)
    expect(readOrderflowChartSettings({ wallMinNotional: 12_400_000 }).wallMinNotional).toBe(12_400_000)
    expect(readOrderflowChartSettings({ wallMinNotional: -1 }).wallMinNotional).toBe(0)
    expect(readOrderflowChartSettings({ wallMinNotional: Infinity }).wallMinNotional).toBe(0)
    expect(readOrderflowChartSettings({ wallMinNotional: 'big' }).wallMinNotional).toBe(0)
  })

  it('FieldSpecs: the seven Heatmap · keys sit contiguously right after bigOrderLabelMinNotional; select options = engine value sets', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const start = keys.indexOf('bigOrderLabelMinNotional') + 1
    expect(start).toBeGreaterThan(0)
    expect(keys.slice(start, start + HEATMAP_GROUP_KEYS.length)).toEqual([...HEATMAP_GROUP_KEYS])
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of HEATMAP_GROUP_KEYS) expect(byKey[k].label.startsWith('Heatmap · ')).toBe(true)
    expect(byKey.showDepthProfile).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.depthProfileSource.options!.map((o) => o.value)).toEqual([...DEPTH_PROFILE_SOURCES])
    for (const o of byKey.depthProfileSource.options!) expect(o.label).toBe(DEPTH_PROFILE_SOURCE_LABELS[o.value as keyof typeof DEPTH_PROFILE_SOURCE_LABELS])
    expect(byKey.depthProfileBrightness.options!.map((o) => o.value)).toEqual([...DEPTH_PROFILE_BRIGHTNESS])
    for (const o of byKey.depthProfileBrightness.options!) expect(o.label).toBe(DEPTH_PROFILE_BRIGHTNESS_LABELS[o.value as keyof typeof DEPTH_PROFILE_BRIGHTNESS_LABELS])
    expect(byKey.depthProfileLength).toMatchObject({ kind: 'number', default: 100 })
    expect(byKey.showWallSignals).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.wallMinNotional).toMatchObject({ kind: 'number', default: 0 })
    expect(byKey.showHeatmapMagnifier).toMatchObject({ kind: 'boolean', default: true })
  })

  it('depthUnitFromSymbol: strips the quote currency (BTCUSDT / BTC-PERP / ETH/USDT / SOLUSDC.P); stock tickers → no unit', () => {
    expect(depthUnitFromSymbol('BTCUSDT')).toBe('BTC')
    expect(depthUnitFromSymbol('btcusd')).toBe('BTC')
    expect(depthUnitFromSymbol('BTC-PERP')).toBe('BTC')
    expect(depthUnitFromSymbol('ETH/USDT')).toBe('ETH')
    expect(depthUnitFromSymbol('SOLUSDC.P')).toBe('SOL')
    expect(depthUnitFromSymbol('BINANCE:ETHUSDT')).toBe('ETH')
    expect(depthUnitFromSymbol('AAPL')).toBe('')
    expect(depthUnitFromSymbol('USD')).toBe('')
    expect(depthUnitFromSymbol('')).toBe('')
  })
})

describe('Volume 叠加 / VRVP 设置（CERE-347）', () => {
  it('enums: accepts every listed value, rejects unknown strings', () => {
    for (const m of VOLUME_COLOR_MODES) expect(readOrderflowChartSettings({ volumeColorMode: m }).volumeColorMode).toBe(m)
    expect(readOrderflowChartSettings({ volumeColorMode: 'rainbow' }).volumeColorMode).toBe('classic')
    for (const t of VRVP_TYPES) expect(readOrderflowChartSettings({ vrvpType: t }).vrvpType).toBe(t)
    expect(readOrderflowChartSettings({ vrvpType: 'time' }).vrvpType).toBe('volume')
    for (const r of VRVP_RANGES) expect(readOrderflowChartSettings({ vrvpRange: r }).vrvpRange).toBe(r)
    expect(readOrderflowChartSettings({ vrvpRange: 'all' }).vrvpRange).toBe('visible')
  })

  it('booleans: only booleans override', () => {
    expect(readOrderflowChartSettings({ showVolumeOverlay: true }).showVolumeOverlay).toBe(true)
    expect(readOrderflowChartSettings({ showVolumeOverlay: 'yes' }).showVolumeOverlay).toBe(false)
    expect(readOrderflowChartSettings({ showVolumeMa: false }).showVolumeMa).toBe(false)
    expect(readOrderflowChartSettings({ showClimax: false }).showClimax).toBe(false)
    expect(readOrderflowChartSettings({ showVolumeProfile: true }).showVolumeProfile).toBe(true)
    expect(readOrderflowChartSettings({ showVrvpPocLine: false }).showVrvpPocLine).toBe(false)
  })

  it('numbers: MA 周期钳到 2–200 取整；VA% 钳到 1–100；最小量过滤 ≥ 0；宽度 20–400', () => {
    expect(VOLUME_MA_PERIOD_RANGE).toEqual({ min: 2, max: 200, default: 20 })
    expect(readOrderflowChartSettings({ volumeMaPeriod: 1 }).volumeMaPeriod).toBe(2)
    expect(readOrderflowChartSettings({ volumeMaPeriod: 500 }).volumeMaPeriod).toBe(200)
    expect(readOrderflowChartSettings({ volumeMaPeriod: 20.6 }).volumeMaPeriod).toBe(21)
    expect(readOrderflowChartSettings({ volumeMaPeriod: NaN }).volumeMaPeriod).toBe(20)
    expect(readOrderflowChartSettings({ volumeMaPeriod: '50' as unknown as number }).volumeMaPeriod).toBe(20)
    expect(VALUE_AREA_PCT_RANGE).toEqual({ min: 1, max: 100, default: 70 })
    expect(readOrderflowChartSettings({ valueAreaPct: 0 }).valueAreaPct).toBe(1)
    expect(readOrderflowChartSettings({ valueAreaPct: 150 }).valueAreaPct).toBe(100)
    expect(readOrderflowChartSettings({ valueAreaPct: 68.5 }).valueAreaPct).toBe(68.5)
    expect(readOrderflowChartSettings({ volumeMinFilter: -5 }).volumeMinFilter).toBe(0)
    expect(readOrderflowChartSettings({ volumeMinFilter: 250 }).volumeMinFilter).toBe(250)
    expect(readOrderflowChartSettings({ volumeProfileWidth: 10 }).volumeProfileWidth).toBe(20)
    expect(readOrderflowChartSettings({ volumeProfileWidth: 1000 }).volumeProfileWidth).toBe(400)
    expect(readOrderflowChartSettings({ volumeProfileWidth: 120 }).volumeProfileWidth).toBe(120)
  })

  it('select field options match the accepted value sets', () => {
    const opt = (key: string) => ORDERFLOW_CHART_FIELD_SPECS.find((f) => f.key === key)!.options!.map((o) => o.value)
    expect(opt('volumeColorMode')).toEqual([...VOLUME_COLOR_MODES])
    expect(opt('vrvpType')).toEqual([...VRVP_TYPES])
    expect(opt('vrvpRange')).toEqual([...VRVP_RANGES])
  })
})

describe('Delta strip 设置（delta-histogram.md §2 / CERE-333）', () => {
  it('defaults: bars / 累计线关 / never；showDeltaPane 仍是开关键且默认关；引擎默认高 72', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.deltaStripStyle).toBe('bars')
    expect(s.showCumulativeLine).toBe(false)
    expect(s.cumulativeReset).toBe('never')
    expect(s.showDeltaPane).toBe(false)
    expect(OFC_DEFAULT_OPTIONS.deltaStripStyle).toBe('bars')
    expect(OFC_DEFAULT_OPTIONS.showCumulativeLine).toBe(false)
    expect(OFC_DEFAULT_OPTIONS.cumulativeReset).toBe('never')
    expect(OFC_DEFAULT_OPTIONS.deltaPaneHeight).toBe(72)
  })

  it('DELTA_STRIP_STYLES 与引擎导出一致；style / reset 只接受枚举值，未知字符串落回默认', () => {
    expect([...DELTA_STRIP_STYLES]).toEqual([...ENGINE_DELTA_STRIP_STYLES])
    for (const st of DELTA_STRIP_STYLES) expect(readOrderflowChartSettings({ deltaStripStyle: st }).deltaStripStyle).toBe(st)
    expect(readOrderflowChartSettings({ deltaStripStyle: 'line' }).deltaStripStyle).toBe('bars')
    for (const r of CVD_RESETS) expect(readOrderflowChartSettings({ cumulativeReset: r }).cumulativeReset).toBe(r)
    expect(readOrderflowChartSettings({ cumulativeReset: 'weekly' }).cumulativeReset).toBe('never')
  })

  it('showCumulativeLine: only booleans override', () => {
    expect(readOrderflowChartSettings({ showCumulativeLine: true }).showCumulativeLine).toBe(true)
    expect(readOrderflowChartSettings({ showCumulativeLine: 'yes' as unknown as boolean }).showCumulativeLine).toBe(false)
  })

  it('FieldSpecs: 三项以 "Delta · " 前缀连成一组；select 选项与接受值集一致', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const di = keys.indexOf('deltaStripStyle')
    expect(keys.slice(di, di + 3)).toEqual(['deltaStripStyle', 'showCumulativeLine', 'cumulativeReset']) // POC 组（CERE-331）排在其后
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of ['showDeltaPane', 'deltaStripStyle', 'showCumulativeLine', 'cumulativeReset']) expect(byKey[k].label.startsWith('Delta · ')).toBe(true)
    expect(byKey.deltaStripStyle).toMatchObject({ kind: 'select', default: 'bars' })
    expect(byKey.deltaStripStyle.options!.map((o) => o.value)).toEqual([...DELTA_STRIP_STYLES])
    expect(byKey.showCumulativeLine).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.cumulativeReset).toMatchObject({ kind: 'select', default: 'never' })
    expect(byKey.cumulativeReset.options!.map((o) => o.value)).toEqual([...CVD_RESETS])
  })
})

describe('POC 组设置（CERE-331 / PRD footprint-panel.md §7 + §9）', () => {
  it('defaults: marker both / VA off / Session VA off (session) / developing POC off / naked POC off — mirror OFC_DEFAULT_OPTIONS', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.pocMarker).toBe('both')
    expect(s.showValueArea).toBe(false)
    expect(s.sessionValueArea).toBe(false)
    expect(s.sessionValueAreaRange).toBe('session')
    expect(s.developingPoc).toBe(false)
    expect(s.showNakedPoc).toBe(false)
    expect(s.pocMarker).toBe(OFC_DEFAULT_OPTIONS.pocMarker)
    expect(s.showValueArea).toBe(OFC_DEFAULT_OPTIONS.showValueArea)
    expect(s.sessionValueArea).toBe(OFC_DEFAULT_OPTIONS.sessionValueArea)
    expect(s.sessionValueAreaRange).toBe(OFC_DEFAULT_OPTIONS.sessionValueAreaRange)
    expect(s.developingPoc).toBe(OFC_DEFAULT_OPTIONS.developingPoc)
  })

  it('enum sets match the engine (POC_MARKERS / SESSION_VA_RANGES)', () => {
    expect([...POC_MARKERS]).toEqual([...OFC_POC_MARKERS])
    expect([...SESSION_VA_RANGES]).toEqual([...OFC_SESSION_VA_RANGES])
  })

  it('pocMarker / sessionValueAreaRange: every listed value accepted, unknown strings fall back; booleans only booleans', () => {
    for (const m of POC_MARKERS) expect(readOrderflowChartSettings({ pocMarker: m }).pocMarker).toBe(m)
    expect(readOrderflowChartSettings({ pocMarker: 'neon' }).pocMarker).toBe('both')
    expect(readOrderflowChartSettings({ pocMarker: 1 }).pocMarker).toBe('both')
    for (const r of SESSION_VA_RANGES) expect(readOrderflowChartSettings({ sessionValueAreaRange: r }).sessionValueAreaRange).toBe(r)
    expect(readOrderflowChartSettings({ sessionValueAreaRange: 'fixed' }).sessionValueAreaRange).toBe('session')
    expect(readOrderflowChartSettings({ showValueArea: true }).showValueArea).toBe(true)
    expect(readOrderflowChartSettings({ showValueArea: 'yes' }).showValueArea).toBe(false)
    expect(readOrderflowChartSettings({ sessionValueArea: true }).sessionValueArea).toBe(true)
    expect(readOrderflowChartSettings({ developingPoc: true }).developingPoc).toBe(true)
    expect(readOrderflowChartSettings({ developingPoc: 1 }).developingPoc).toBe(false)
  })

  it('FieldSpecs: the six POC fields close the schema as one "POC ·" group; showNakedPoc keeps its persisted key; select options match the value sets', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const POC_KEYS = ['pocMarker', 'showValueArea', 'sessionValueArea', 'sessionValueAreaRange', 'developingPoc', 'showNakedPoc']
    const pi = keys.indexOf('pocMarker')
    expect(keys.slice(pi, pi + POC_KEYS.length)).toEqual(POC_KEYS) // Imbalance 组（CERE-344）排在其后
    expect(keys.filter((k) => k === 'showNakedPoc')).toHaveLength(1)
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of POC_KEYS) expect(byKey[k].label.startsWith('POC · ')).toBe(true)
    expect(byKey.pocMarker).toMatchObject({ kind: 'select', default: 'both' })
    expect(byKey.pocMarker.options!.map((o) => o.value)).toEqual([...POC_MARKERS])
    expect(byKey.sessionValueAreaRange.options!.map((o) => o.value).sort()).toEqual([...SESSION_VA_RANGES].sort())
    expect(byKey.showValueArea).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.sessionValueArea).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.developingPoc).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.showNakedPoc).toMatchObject({ kind: 'boolean', default: false })
  })
})

describe('底部统计行设置（CERE-345 / ATAS Cluster Statistic）', () => {
  it('defaults: 面板开；默认行 = 引擎 DEFAULT_STAT_ROWS（Volume / Delta / Delta%）', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.showStatsPane).toBe(true)
    expect(statsRowsFromSettings(s)).toEqual([...DEFAULT_STAT_ROWS])
    expect(STAT_ROW_KEYS).toHaveLength(12)
    for (const k of STAT_ROW_KEYS) expect(s[STATS_ROW_SETTING_KEYS[k]]).toBe(DEFAULT_STAT_ROWS.includes(k))
  })

  it('booleans only override; statsRowsFromSettings 按 STAT_ROW_KEYS 规范序合成', () => {
    expect(readOrderflowChartSettings({ showStatsPane: false }).showStatsPane).toBe(false)
    expect(readOrderflowChartSettings({ showStatsPane: 'no' as unknown as boolean }).showStatsPane).toBe(true)
    expect(readOrderflowChartSettings({ statsRowVwap: true }).statsRowVwap).toBe(true)
    expect(readOrderflowChartSettings({ statsRowVolume: 0 as unknown as boolean }).statsRowVolume).toBe(true)
    const picked = readOrderflowChartSettings({ statsRowVolume: false, statsRowDelta: false, statsRowDeltaPct: false, statsRowVwap: true, statsRowBid: true })
    expect(statsRowsFromSettings(picked)).toEqual(['bid', 'vwap'])
    const all = readOrderflowChartSettings(Object.fromEntries(STAT_ROW_KEYS.map((k) => [STATS_ROW_SETTING_KEYS[k], true])))
    expect(statsRowsFromSettings(all)).toEqual([...STAT_ROW_KEYS])
    const none = readOrderflowChartSettings(Object.fromEntries(STAT_ROW_KEYS.map((k) => [STATS_ROW_SETTING_KEYS[k], false])))
    expect(statsRowsFromSettings(none)).toEqual([])
  })

  it('FieldSpecs：Statistic 组 13 个布尔项收尾 schema，标签带 "Statistic · " 前缀，默认与引擎默认行一致', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const si = keys.indexOf('showStatsPane')
    expect(keys.slice(si, si + STATS_KEYS.length)).toEqual(STATS_KEYS) // Tooltip 组（CERE-336）、Signals 组（CERE-337）排在其后
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of STATS_KEYS) {
      expect(byKey[k].kind).toBe('boolean')
      expect(byKey[k].label.startsWith('Statistic · ')).toBe(true)
    }
    expect(byKey.showStatsPane.default).toBe(true)
    for (const k of STAT_ROW_KEYS) {
      expect(byKey[STATS_ROW_SETTING_KEYS[k]].default).toBe(DEFAULT_STAT_ROWS.includes(k))
      expect(byKey[STATS_ROW_SETTING_KEYS[k]].label).toContain(STAT_ROW_LABELS[k])
    }
  })
})

describe('ORDERFLOW_CHART_FIELD_SPECS (settings drawer schema, issue #8 contract)', () => {
  it('declares the Large Trades group plus the PRD footprint / heatmap / pane / signal fields', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    expect(keys).toEqual([
      ...LARGE_TRADE_KEYS,
      'clusterKind',
      'cellShape',
      'footprintColors',
      'colorIntensity',
      'fontSize',
      'volumeUnit',
      'volumeColoring',
      'clusterScaling',
      // General 组新增（CERE-330）：紧跟 TapeDelta General 六项 + Cluster Scaling 之后，抽屉里连成一组
      'colorMode',
      'customColorUp',
      'customColorDown',
      'maxVolumeFilter',
      'minTextWidth',
      'numberFormat',
      'footprintTickSize',
      'showHeatmap',
      'heatmapVisibility',
      'heatmapColorScheme',
      'heatmapLabels',
      'bigOrderLabelMinNotional',
      // Heatmap 组（CERE-338）：Depth Profile / Wall Signals / Magnifier，紧随热图基础项之后
      ...HEATMAP_GROUP_KEYS,
      'showDeltaPane',
      'showCvdPane',
      'showSignals',
      'cvdStyle',
      'cvdSource',
      'cvdReset',
      'cvdShowDeltaHistogram',
      'cvdShowDivergence',
      'cvdDivergenceKinds',
      'cvdReliableSegments',
      // Volume 组（CERE-347）
      'showVolumeOverlay',
      'volumeColorMode',
      'volumeMaPeriod',
      'showVolumeMa',
      'showClimax',
      'volumeMinFilter',
      // VRVP 组（CERE-347）
      'showVolumeProfile',
      'vrvpType',
      'valueAreaPct',
      'vrvpRange',
      'showVrvpPocLine',
      'volumeProfileWidth',
      // Delta strip 组（CERE-333）
      'deltaStripStyle',
      'showCumulativeLine',
      'cumulativeReset',
      // POC 组（CERE-331）：showNakedPoc 从 Footprint 组归到这里（持久化键不变）
      'pocMarker',
      'showValueArea',
      'sessionValueArea',
      'sessionValueAreaRange',
      'developingPoc',
      'showNakedPoc',
      // Imbalance 组（CERE-344）
      'showImbalance',
      'imbalanceMode',
      'imbalanceRatio',
      'minRowsInStack',
      'imbalanceMaxAge',
      'imbalanceMinVolume',
      'imbalanceMinDifference',
      'imbalanceOnlyStacked',
      'imbalanceCellHighlights',
      'imbalanceStackBracket',
      'imbalanceBuyColor',
      'imbalanceSellColor',
      // Imbalance 组 Display 层 3 Retest Ray（CERE-335）：紧接 CERE-344 十二项之后
      'imbalanceRetestRay',
      'imbalanceKeepFilledRays',
      'imbalanceOriginBox',
      'imbalanceMaxFilledRays',
      'imbalanceRayLineWidth',
      'imbalanceRayLineStyle',
      // Statistic 组（CERE-345）
      ...STATS_KEYS,
      // Tooltip 组（CERE-336）
      'tooltipMode',
      // Side profile 组（CERE-332）
      'showProfile',
      'profileBar',
      'profileType',
      'profileWidthPct',
      // Signals 组（CERE-337）
      ...SIGNALS_KEYS,
      // Tick Heatmap 组（CERE-342）：排在最末
      ...TICK_HEATMAP_GROUP_KEYS,
    ])
    const kinds = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f.kind]))
    expect(kinds.largeTradeMinNotional).toBe('number')
    expect(kinds.maxBubblesPerBar).toBe('number')
    expect(kinds.clusterKind).toBe('select')
    expect(kinds.clusterScaling).toBe('select')
    expect(kinds.showNakedPoc).toBe('boolean')
    expect(kinds.footprintTickSize).toBe('number')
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

describe('Tick Heatmap 组（CERE-342：chart-type 菜单 Tick · Heatmap + Smart DOM 风格列宽 / 行高 / tick 聚合）', () => {
  it('默认 footprint、列宽 4、行高 / 聚合自动 —— 镜像 @katana/ofc OFC_DEFAULT_OPTIONS；枚举 / 区间与引擎常量一致', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.chartType).toBe('footprint')
    expect(s.chartType).toBe(OFC_DEFAULT_OPTIONS.chartType)
    expect(s.tickColumnWidth).toBe(OFC_DEFAULT_OPTIONS.tickColumnWidth)
    expect(s.tickRowHeight).toBe(OFC_DEFAULT_OPTIONS.tickRowHeight)
    expect(s.tickPriceGrouping).toBe(OFC_DEFAULT_OPTIONS.tickPriceGrouping)
    expect([...CHART_TYPE_OPTIONS]).toEqual([...CHART_TYPES])
    expect(TICK_COLUMN_WIDTH_RANGE).toEqual({ min: TICK_COLUMN_WIDTH_MIN, max: TICK_COLUMN_WIDTH_MAX, default: TICK_COLUMN_WIDTH_DEFAULT })
    expect(TICK_ROW_HEIGHT_RANGE).toEqual({ min: TICK_ROW_HEIGHT_MIN, max: TICK_ROW_HEIGHT_MAX, auto: 0 })
    expect(TICK_GROUPING_RANGE).toEqual({ min: 1, max: TICK_GROUPING_MAX, auto: 0 })
    for (const c of CHART_TYPE_OPTIONS) expect(CHART_TYPE_LABELS[c].short).toBeTruthy()
    expect(CHART_TYPE_LABELS.tickHeatmap.label).toContain('Tick · Heatmap')
  })

  it('readOrderflowChartSettings：主图类型只认枚举；列宽钳 2–12 取整；行高 / 聚合 0 = 自动、负数 = 自动、越界钳位、非法回默认', () => {
    expect(readOrderflowChartSettings({ chartType: 'tickHeatmap' }).chartType).toBe('tickHeatmap')
    expect(readOrderflowChartSettings({ chartType: 'candle' }).chartType).toBe('candle')
    expect(readOrderflowChartSettings({ chartType: 'heatmap' }).chartType).toBe('footprint')
    expect(readOrderflowChartSettings({ tickColumnWidth: 8 }).tickColumnWidth).toBe(8)
    expect(readOrderflowChartSettings({ tickColumnWidth: 1 }).tickColumnWidth).toBe(2)
    expect(readOrderflowChartSettings({ tickColumnWidth: 99 }).tickColumnWidth).toBe(12)
    expect(readOrderflowChartSettings({ tickColumnWidth: 5.4 }).tickColumnWidth).toBe(5)
    expect(readOrderflowChartSettings({ tickColumnWidth: 'wide' as unknown as number }).tickColumnWidth).toBe(4)
    expect(readOrderflowChartSettings({ tickRowHeight: 0 }).tickRowHeight).toBe(0)
    expect(readOrderflowChartSettings({ tickRowHeight: -5 }).tickRowHeight).toBe(0)
    expect(readOrderflowChartSettings({ tickRowHeight: 6 }).tickRowHeight).toBe(6)
    expect(readOrderflowChartSettings({ tickRowHeight: 1 }).tickRowHeight).toBe(2)
    expect(readOrderflowChartSettings({ tickRowHeight: 100 }).tickRowHeight).toBe(40)
    expect(readOrderflowChartSettings({ tickRowHeight: NaN }).tickRowHeight).toBe(0)
    expect(readOrderflowChartSettings({ tickPriceGrouping: 5 }).tickPriceGrouping).toBe(5)
    expect(readOrderflowChartSettings({ tickPriceGrouping: 0.4 }).tickPriceGrouping).toBe(0)
    expect(readOrderflowChartSettings({ tickPriceGrouping: 2.6 }).tickPriceGrouping).toBe(3)
    expect(readOrderflowChartSettings({ tickPriceGrouping: 1e9 }).tickPriceGrouping).toBe(TICK_GROUPING_MAX)
    expect(readOrderflowChartSettings({ tickPriceGrouping: Infinity }).tickPriceGrouping).toBe(0)
    // 两实例互不影响
    const a = readOrderflowChartSettings({ chartType: 'tickHeatmap', tickColumnWidth: 2 })
    const b = readOrderflowChartSettings({ chartType: 'footprint', tickColumnWidth: 12 })
    expect(a.chartType).toBe('tickHeatmap')
    expect(b.chartType).toBe('footprint')
    expect(a.tickColumnWidth).toBe(2)
    expect(b.tickColumnWidth).toBe(12)
  })

  it('FieldSpecs：四项以 "Tick Heatmap · " 前缀连成一组（按 indexOf 连续，排在 Signals 组之后）；主图类型选项 = 引擎 CHART_TYPES', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const ti = keys.indexOf('chartType')
    expect(ti).toBeGreaterThan(keys.indexOf('signalHvn'))
    expect(keys.slice(ti, ti + TICK_HEATMAP_GROUP_KEYS.length)).toEqual([...TICK_HEATMAP_GROUP_KEYS])
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of TICK_HEATMAP_GROUP_KEYS) expect(byKey[k].label.startsWith('Tick Heatmap · ')).toBe(true)
    expect(byKey.chartType.kind).toBe('select')
    expect(byKey.chartType.default).toBe('footprint')
    expect(byKey.chartType.options!.map((o) => o.value)).toEqual([...CHART_TYPES])
    expect(byKey.tickColumnWidth).toMatchObject({ kind: 'number', default: TICK_COLUMN_WIDTH_DEFAULT })
    expect(byKey.tickRowHeight).toMatchObject({ kind: 'number', default: 0 })
    expect(byKey.tickPriceGrouping).toMatchObject({ kind: 'number', default: 0 })
  })
})

describe('General 组（CERE-330：ATAS Color mode / Custom 双色 / Max volume filter / 最小文本宽 / 数字格式）', () => {
  it('defaults 镜像引擎 OFC_DEFAULT_OPTIONS：default / Default 色板双色 / 0 / 0 / auto', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.colorMode).toBe('default')
    expect(s.customColorUp).toBe(OFC_DEFAULT_OPTIONS.customColors.up)
    expect(s.customColorDown).toBe(OFC_DEFAULT_OPTIONS.customColors.down)
    expect(s.maxVolumeFilter).toBe(0)
    expect(s.minTextWidth).toBe(0)
    expect(s.numberFormat).toBe('auto')
  })
  it('colorMode / numberFormat 只接受引擎枚举；customColor 只接受 #rrggbb（任意合法 hex，不限预设）', () => {
    for (const m of FOOTPRINT_COLOR_MODES) expect(readOrderflowChartSettings({ colorMode: m }).colorMode).toBe(m)
    expect(readOrderflowChartSettings({ colorMode: 'rainbow' }).colorMode).toBe('default')
    for (const f of NUMBER_FORMATS) expect(readOrderflowChartSettings({ numberFormat: f }).numberFormat).toBe(f)
    expect(readOrderflowChartSettings({ numberFormat: 'm' }).numberFormat).toBe('auto')
    expect(readOrderflowChartSettings({ customColorUp: '#123abc', customColorDown: '#FFFFFF' })).toMatchObject({ customColorUp: '#123abc', customColorDown: '#FFFFFF' })
    expect(readOrderflowChartSettings({ customColorUp: 'blue' }).customColorUp).toBe(OFC_DEFAULT_OPTIONS.customColors.up)
    expect(readOrderflowChartSettings({ customColorDown: '#fff' }).customColorDown).toBe(OFC_DEFAULT_OPTIONS.customColors.down)
  })
  it('maxVolumeFilter / minTextWidth：有限且 ≥ 0 原样，负数 / NaN / 非数字落回 0', () => {
    expect(readOrderflowChartSettings({ maxVolumeFilter: 250, minTextWidth: 18 })).toMatchObject({ maxVolumeFilter: 250, minTextWidth: 18 })
    expect(readOrderflowChartSettings({ maxVolumeFilter: 0.5 }).maxVolumeFilter).toBe(0.5)
    expect(readOrderflowChartSettings({ maxVolumeFilter: -1 }).maxVolumeFilter).toBe(0)
    expect(readOrderflowChartSettings({ minTextWidth: NaN }).minTextWidth).toBe(0)
    expect(readOrderflowChartSettings({ minTextWidth: '20' as unknown as number }).minTextWidth).toBe(0)
  })
  it('抽屉 schema：六个新键都带 "General ·" 前缀且与既有 General 项连成一组；select 选项 = 引擎枚举；双色预设全为合法 hex', () => {
    const general = ORDERFLOW_CHART_FIELD_SPECS.filter((f) => f.label.startsWith('General · ')).map((f) => f.key)
    expect(general).toEqual([
      'cellShape',
      'footprintColors',
      'colorIntensity',
      'fontSize',
      'volumeUnit',
      'volumeColoring',
      'clusterScaling',
      'colorMode',
      'customColorUp',
      'customColorDown',
      'maxVolumeFilter',
      'minTextWidth',
      'numberFormat',
    ])
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const first = keys.indexOf('cellShape')
    expect(keys.slice(first, first + general.length)).toEqual(general) // 连续
    const opt = (key: string) => ORDERFLOW_CHART_FIELD_SPECS.find((f) => f.key === key)!.options!.map((o) => o.value)
    expect(opt('colorMode')).toEqual([...FOOTPRINT_COLOR_MODES])
    expect(opt('numberFormat')).toEqual([...NUMBER_FORMATS])
    expect(opt('customColorUp')).toEqual(CUSTOM_COLOR_PRESETS.map((p) => p.value))
    for (const p of CUSTOM_COLOR_PRESETS) expect(p.value).toMatch(/^#[0-9A-F]{6}$/)
    expect(CUSTOM_COLOR_PRESETS.map((p) => p.value)).toContain(OFC_DEFAULT_OPTIONS.customColors.up)
    expect(CUSTOM_COLOR_PRESETS.map((p) => p.value)).toContain(OFC_DEFAULT_OPTIONS.customColors.down)
    const kinds = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f.kind]))
    expect(kinds.maxVolumeFilter).toBe('number')
    expect(kinds.minTextWidth).toBe('number')
    expect(kinds.colorMode).toBe('select')
    // 抽屉默认值 = readOrderflowChartSettings 默认值
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f.default]))
    const s = defaultOrderflowChartSettings()
    expect(byKey.colorMode).toBe(s.colorMode)
    expect(byKey.customColorUp).toBe(s.customColorUp)
    expect(byKey.customColorDown).toBe(s.customColorDown)
    expect(byKey.maxVolumeFilter).toBe(s.maxVolumeFilter)
    expect(byKey.minTextWidth).toBe(s.minTextWidth)
    expect(byKey.numberFormat).toBe(s.numberFormat)
  })
})

describe('堆叠失衡设置（CERE-344 / PRD v2 footprint-panel.md §6 + ATAS）', () => {
  const IMBALANCE_KEYS = [
    'showImbalance',
    'imbalanceMode',
    'imbalanceRatio',
    'minRowsInStack',
    'imbalanceMaxAge',
    'imbalanceMinVolume',
    'imbalanceMinDifference',
    'imbalanceOnlyStacked',
    'imbalanceCellHighlights',
    'imbalanceStackBracket',
    'imbalanceBuyColor',
    'imbalanceSellColor',
  ]

  it('defaults（PRD §6 / §11）：开 / diagonal / 250% / 3 行 / all；ATAS 过滤 0、只看堆叠关；Highlights + Bracket 开；色跟随色板', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.showImbalance).toBe(true)
    expect(s.imbalanceMode).toBe('diagonal')
    expect(s.imbalanceRatio).toBe(250)
    expect(IMBALANCE_RATIO_RANGE).toEqual({ min: 250, max: 1000, default: 250 })
    expect(IMBALANCE_RATIO_PRESETS).toEqual({ default: 250, standard: 300, strict: 500, extreme: 1000 })
    expect(s.minRowsInStack).toBe(3)
    expect(s.imbalanceMaxAge).toBe('all')
    expect(s.imbalanceMinVolume).toBe(0)
    expect(s.imbalanceMinDifference).toBe(0)
    expect(s.imbalanceOnlyStacked).toBe(false)
    expect(s.imbalanceCellHighlights).toBe(true)
    expect(s.imbalanceStackBracket).toBe(true)
    expect(s.imbalanceBuyColor).toBe('')
    expect(s.imbalanceSellColor).toBe('')
    // 引擎默认与宿主默认同源：250% ↔ 2.5，all ↔ IMBALANCE_MAX_AGE_ALL
    expect(imbalanceRatioOption(s.imbalanceRatio)).toBe(OFC_DEFAULT_OPTIONS.imbalanceRatio)
    expect(imbalanceMaxAgeOption(s.imbalanceMaxAge)).toBe(OFC_DEFAULT_OPTIONS.imbalanceMaxAge)
    expect(s.minRowsInStack).toBe(OFC_DEFAULT_OPTIONS.stackedImbalanceMinCount)
  })

  it('mode / minRows / maxAge：只接受枚举值（select 落盘的字符串也接受），其余回默认', () => {
    for (const m of IMBALANCE_MODES) expect(readOrderflowChartSettings({ imbalanceMode: m }).imbalanceMode).toBe(m)
    expect(readOrderflowChartSettings({ imbalanceMode: 'vertical' }).imbalanceMode).toBe('diagonal')
    for (const n of IMBALANCE_MIN_ROWS) {
      expect(readOrderflowChartSettings({ minRowsInStack: n }).minRowsInStack).toBe(n)
      expect(readOrderflowChartSettings({ minRowsInStack: String(n) as unknown as number }).minRowsInStack).toBe(n)
    }
    expect(readOrderflowChartSettings({ minRowsInStack: 1 }).minRowsInStack).toBe(3)
    expect(readOrderflowChartSettings({ minRowsInStack: 7 }).minRowsInStack).toBe(3)
    expect(readOrderflowChartSettings({ minRowsInStack: null as unknown as number }).minRowsInStack).toBe(3)
    for (const a of IMBALANCE_MAX_AGES) expect(readOrderflowChartSettings({ imbalanceMaxAge: a }).imbalanceMaxAge).toBe(a)
    expect(readOrderflowChartSettings({ imbalanceMaxAge: 100 as unknown as 'all' }).imbalanceMaxAge).toBe('100')
    expect(readOrderflowChartSettings({ imbalanceMaxAge: '75' as unknown as 'all' }).imbalanceMaxAge).toBe('all')
    expect(readOrderflowChartSettings({ imbalanceMaxAge: undefined }).imbalanceMaxAge).toBe('all')
  })

  it('ratio：钳到 250–1000 并取整；min volume / min difference：有限 ≥ 0 保留，否则 0', () => {
    expect(readOrderflowChartSettings({ imbalanceRatio: 300 }).imbalanceRatio).toBe(300)
    expect(readOrderflowChartSettings({ imbalanceRatio: 100 }).imbalanceRatio).toBe(250)
    expect(readOrderflowChartSettings({ imbalanceRatio: 5000 }).imbalanceRatio).toBe(1000)
    expect(readOrderflowChartSettings({ imbalanceRatio: 333.4 }).imbalanceRatio).toBe(333)
    expect(readOrderflowChartSettings({ imbalanceRatio: NaN }).imbalanceRatio).toBe(250)
    expect(readOrderflowChartSettings({ imbalanceRatio: '500' as unknown as number }).imbalanceRatio).toBe(250)
    expect(readOrderflowChartSettings({ imbalanceMinVolume: 25 }).imbalanceMinVolume).toBe(25)
    expect(readOrderflowChartSettings({ imbalanceMinVolume: -1 }).imbalanceMinVolume).toBe(0)
    expect(readOrderflowChartSettings({ imbalanceMinDifference: 7.5 }).imbalanceMinDifference).toBe(7.5)
    expect(readOrderflowChartSettings({ imbalanceMinDifference: Infinity }).imbalanceMinDifference).toBe(0)
  })

  it('booleans：只有布尔覆盖；colors：\'\' 或 #rrggbb 接受（大小写皆可），其余回 auto', () => {
    expect(readOrderflowChartSettings({ showImbalance: false }).showImbalance).toBe(false)
    expect(readOrderflowChartSettings({ imbalanceOnlyStacked: true }).imbalanceOnlyStacked).toBe(true)
    expect(readOrderflowChartSettings({ imbalanceCellHighlights: false }).imbalanceCellHighlights).toBe(false)
    expect(readOrderflowChartSettings({ imbalanceStackBracket: 'no' as unknown as boolean }).imbalanceStackBracket).toBe(true)
    expect(readOrderflowChartSettings({ imbalanceBuyColor: '#123456' }).imbalanceBuyColor).toBe('#123456')
    expect(readOrderflowChartSettings({ imbalanceSellColor: '#ABCDEF' }).imbalanceSellColor).toBe('#ABCDEF')
    expect(readOrderflowChartSettings({ imbalanceBuyColor: '' }).imbalanceBuyColor).toBe('')
    expect(readOrderflowChartSettings({ imbalanceBuyColor: 'red' }).imbalanceBuyColor).toBe('')
    expect(readOrderflowChartSettings({ imbalanceSellColor: '#fff' }).imbalanceSellColor).toBe('')
    expect(readOrderflowChartSettings({ imbalanceSellColor: 7 as unknown as string }).imbalanceSellColor).toBe('')
  })

  it('imbalanceRatioOption / imbalanceMaxAgeOption 映射到引擎值：% → 倍数；all → IMBALANCE_MAX_AGE_ALL，其余 bar 数', () => {
    expect(imbalanceRatioOption(250)).toBe(2.5)
    expect(imbalanceRatioOption(1000)).toBe(10)
    expect(imbalanceMaxAgeOption('all')).toBe(IMBALANCE_MAX_AGE_ALL)
    expect(imbalanceMaxAgeOption('50')).toBe(50)
    expect(imbalanceMaxAgeOption('200')).toBe(200)
  })

  it('FieldSpecs：十二项 Imbalance · 前缀连成一组排在 schema 末尾；select 选项与接受值集一致', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const ii = keys.indexOf('showImbalance')
    expect(keys.slice(ii, ii + IMBALANCE_KEYS.length)).toEqual(IMBALANCE_KEYS) // Statistic 组（CERE-345）排在其后
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of IMBALANCE_KEYS) expect(byKey[k].label.startsWith('Imbalance · ')).toBe(true)
    expect(byKey.imbalanceMode.options!.map((o) => o.value)).toEqual([...IMBALANCE_MODES])
    expect(byKey.minRowsInStack.options!.map((o) => Number(o.value))).toEqual([...IMBALANCE_MIN_ROWS])
    expect(byKey.minRowsInStack.default).toBe('3')
    expect(byKey.imbalanceMaxAge.options!.map((o) => o.value)).toEqual([...IMBALANCE_MAX_AGES])
    expect(byKey.imbalanceRatio).toMatchObject({ kind: 'number', default: 250 })
    expect(byKey.imbalanceRatio.label).toContain('Standard 300')
    expect(byKey.imbalanceMinVolume).toMatchObject({ kind: 'number', default: 0 })
    expect(byKey.imbalanceMinDifference).toMatchObject({ kind: 'number', default: 0 })
    expect(byKey.imbalanceOnlyStacked).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.imbalanceCellHighlights).toMatchObject({ kind: 'boolean', default: true })
    expect(byKey.imbalanceStackBracket).toMatchObject({ kind: 'boolean', default: true })
    for (const k of ['imbalanceBuyColor', 'imbalanceSellColor']) {
      expect(byKey[k]).toMatchObject({ kind: 'select', default: '' })
      expect(byKey[k].options).toEqual(IMBALANCE_COLOR_PRESETS)
      // 抽屉里选得到的都存得下：每个预设经 read 后原样保留
      for (const o of byKey[k].options!) expect((readOrderflowChartSettings({ [k]: o.value }) as unknown as Record<string, string>)[k]).toBe(o.value)
    }
  })
})

describe('Retest Ray 设置（CERE-335 / PRD v2 footprint-panel.md §6 Display 层 3 = ATAS Imbalance lines）', () => {
  const RAY_KEYS = ['imbalanceRetestRay', 'imbalanceKeepFilledRays', 'imbalanceOriginBox', 'imbalanceMaxFilledRays', 'imbalanceRayLineWidth', 'imbalanceRayLineStyle']

  it('defaults（PRD §11 三开关关）：off / off / off / 20 / 1 / solid，镜像 OFC_DEFAULT_OPTIONS', () => {
    const s = defaultOrderflowChartSettings()
    expect(s.imbalanceRetestRay).toBe(false)
    expect(s.imbalanceKeepFilledRays).toBe(false)
    expect(s.imbalanceOriginBox).toBe(false)
    expect(s.imbalanceMaxFilledRays).toBe(20)
    expect(s.imbalanceRayLineWidth).toBe(1)
    expect(s.imbalanceRayLineStyle).toBe('solid')
    expect(s.imbalanceRetestRay).toBe(OFC_DEFAULT_OPTIONS.imbalanceRetestRay)
    expect(s.imbalanceKeepFilledRays).toBe(OFC_DEFAULT_OPTIONS.imbalanceKeepFilledRays)
    expect(s.imbalanceOriginBox).toBe(OFC_DEFAULT_OPTIONS.imbalanceOriginBox)
    expect(s.imbalanceMaxFilledRays).toBe(OFC_DEFAULT_OPTIONS.imbalanceMaxFilledRays)
    expect(s.imbalanceRayLineWidth).toBe(OFC_DEFAULT_OPTIONS.imbalanceRayLineWidth)
    expect(s.imbalanceRayLineStyle).toBe(OFC_DEFAULT_OPTIONS.imbalanceRayLineStyle)
  })

  it('枚举 / 区间与引擎一致：线型 = RAY_LINE_STYLES，线宽 = RAY_LINE_WIDTH_MIN..MAX 的整数', () => {
    expect([...IMBALANCE_RAY_LINE_STYLES]).toEqual([...RAY_LINE_STYLES])
    expect([...IMBALANCE_RAY_LINE_WIDTHS]).toEqual([RAY_LINE_WIDTH_MIN, 2, RAY_LINE_WIDTH_MAX])
    expect(IMBALANCE_MAX_FILLED_RAYS_RANGE).toEqual({ min: 0, max: 500, default: 20 })
  })

  it('read：布尔只认布尔；上限钳到 0–500 取整；线宽只接受 1/2/3（select 字符串也接受）；线型只接受枚举', () => {
    expect(readOrderflowChartSettings({ imbalanceRetestRay: true }).imbalanceRetestRay).toBe(true)
    expect(readOrderflowChartSettings({ imbalanceRetestRay: 'yes' as unknown as boolean }).imbalanceRetestRay).toBe(false)
    expect(readOrderflowChartSettings({ imbalanceKeepFilledRays: true }).imbalanceKeepFilledRays).toBe(true)
    expect(readOrderflowChartSettings({ imbalanceOriginBox: true }).imbalanceOriginBox).toBe(true)
    expect(readOrderflowChartSettings({ imbalanceOriginBox: 1 as unknown as boolean }).imbalanceOriginBox).toBe(false)
    expect(readOrderflowChartSettings({ imbalanceMaxFilledRays: 5 }).imbalanceMaxFilledRays).toBe(5)
    expect(readOrderflowChartSettings({ imbalanceMaxFilledRays: 0 }).imbalanceMaxFilledRays).toBe(0)
    expect(readOrderflowChartSettings({ imbalanceMaxFilledRays: -3 }).imbalanceMaxFilledRays).toBe(0)
    expect(readOrderflowChartSettings({ imbalanceMaxFilledRays: 9999 }).imbalanceMaxFilledRays).toBe(500)
    expect(readOrderflowChartSettings({ imbalanceMaxFilledRays: 2.6 }).imbalanceMaxFilledRays).toBe(3)
    expect(readOrderflowChartSettings({ imbalanceMaxFilledRays: NaN }).imbalanceMaxFilledRays).toBe(20)
    expect(readOrderflowChartSettings({ imbalanceMaxFilledRays: '7' as unknown as number }).imbalanceMaxFilledRays).toBe(20)
    for (const w of IMBALANCE_RAY_LINE_WIDTHS) {
      expect(readOrderflowChartSettings({ imbalanceRayLineWidth: w }).imbalanceRayLineWidth).toBe(w)
      expect(readOrderflowChartSettings({ imbalanceRayLineWidth: String(w) as unknown as number }).imbalanceRayLineWidth).toBe(w)
    }
    expect(readOrderflowChartSettings({ imbalanceRayLineWidth: 0 }).imbalanceRayLineWidth).toBe(1)
    expect(readOrderflowChartSettings({ imbalanceRayLineWidth: 4 }).imbalanceRayLineWidth).toBe(1)
    expect(readOrderflowChartSettings({ imbalanceRayLineWidth: 1.5 }).imbalanceRayLineWidth).toBe(1)
    for (const st of IMBALANCE_RAY_LINE_STYLES) expect(readOrderflowChartSettings({ imbalanceRayLineStyle: st }).imbalanceRayLineStyle).toBe(st)
    expect(readOrderflowChartSettings({ imbalanceRayLineStyle: 'dotted' }).imbalanceRayLineStyle).toBe('solid')
    expect(readOrderflowChartSettings({ imbalanceRayLineStyle: 2 }).imbalanceRayLineStyle).toBe('solid')
  })

  it('FieldSpecs：六项 Imbalance · 前缀，紧接 imbalanceSellColor 之后连续；select 选项与接受值集一致；抽屉默认 = read 默认', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const si = keys.indexOf('imbalanceSellColor')
    expect(si).toBeGreaterThan(0)
    expect(keys.slice(si + 1, si + 1 + RAY_KEYS.length)).toEqual(RAY_KEYS)
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of RAY_KEYS) expect(byKey[k].label.startsWith('Imbalance · ')).toBe(true)
    expect(byKey.imbalanceRetestRay).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.imbalanceKeepFilledRays).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.imbalanceOriginBox).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.imbalanceMaxFilledRays).toMatchObject({ kind: 'number', default: 20 })
    expect(byKey.imbalanceRayLineWidth).toMatchObject({ kind: 'select', default: '1' })
    expect(byKey.imbalanceRayLineWidth.options!.map((o) => Number(o.value))).toEqual([...IMBALANCE_RAY_LINE_WIDTHS])
    expect(byKey.imbalanceRayLineStyle).toMatchObject({ kind: 'select', default: 'solid' })
    expect(byKey.imbalanceRayLineStyle.options!.map((o) => o.value)).toEqual([...IMBALANCE_RAY_LINE_STYLES])
    // 抽屉里选得到的都存得下
    for (const o of byKey.imbalanceRayLineWidth.options!) expect(readOrderflowChartSettings({ imbalanceRayLineWidth: o.value }).imbalanceRayLineWidth).toBe(Number(o.value))
    for (const o of byKey.imbalanceRayLineStyle.options!) expect(readOrderflowChartSettings({ imbalanceRayLineStyle: o.value }).imbalanceRayLineStyle).toBe(o.value)
  })
})

describe('Tooltip 设置（CERE-336 / PRD footprint-panel.md §10）', () => {
  it('default bar；TOOLTIP_MODE_OPTIONS 与引擎 TOOLTIP_MODES 一致；只接受枚举值', () => {
    expect(defaultOrderflowChartSettings().tooltipMode).toBe('bar')
    expect([...TOOLTIP_MODE_OPTIONS]).toEqual([...TOOLTIP_MODES])
    expect(readOrderflowChartSettings({ tooltipMode: 'cell' }).tooltipMode).toBe('cell')
    expect(readOrderflowChartSettings({ tooltipMode: 'rich' }).tooltipMode).toBe('bar')
    expect(readOrderflowChartSettings({ tooltipMode: 1 }).tooltipMode).toBe('bar')
  })
  it('FieldSpec：Tooltip · 前缀的 select，选项 = bar / cell', () => {
    const f = ORDERFLOW_CHART_FIELD_SPECS.find((x) => x.key === 'tooltipMode')!
    expect(f.label.startsWith('Tooltip · ')).toBe(true)
    expect(f).toMatchObject({ kind: 'select', default: 'bar' })
    expect(f.options!.map((o) => o.value)).toEqual([...TOOLTIP_MODE_OPTIONS])
  })
})

describe('Side profile 设置（CERE-332 / PRD footprint-panel.md §8 Display → Show profile）', () => {
  it('defaults 镜像引擎 OFC_DEFAULT_OPTIONS：关 / latest / volume / 12%；枚举与引擎导出一致', () => {
    const d = defaultOrderflowChartSettings()
    expect(d.showProfile).toBe(OFC_DEFAULT_OPTIONS.showProfile)
    expect(d.profileBar).toBe(OFC_DEFAULT_OPTIONS.profileBar)
    expect(d.profileType).toBe(OFC_DEFAULT_OPTIONS.profileType)
    expect(d.profileWidthPct).toBe(OFC_DEFAULT_OPTIONS.profileWidthPct)
    expect(d).toMatchObject({ showProfile: false, profileBar: 'latest', profileType: 'volume', profileWidthPct: 12 })
    expect([...PROFILE_BAR_OPTIONS]).toEqual([...PROFILE_BARS])
    expect([...PROFILE_TYPE_OPTIONS]).toEqual([...PROFILE_TYPES])
    expect(PROFILE_WIDTH_PCT_RANGE).toEqual({ min: PROFILE_WIDTH_PCT_MIN, max: PROFILE_WIDTH_PCT_MAX, default: PROFILE_WIDTH_PCT_DEFAULT })
  })
  it('showProfile 只认布尔；profileBar / profileType 只认枚举，未知字符串落回默认', () => {
    expect(readOrderflowChartSettings({ showProfile: true }).showProfile).toBe(true)
    expect(readOrderflowChartSettings({ showProfile: 'true' }).showProfile).toBe(false)
    for (const v of PROFILE_BAR_OPTIONS) expect(readOrderflowChartSettings({ profileBar: v }).profileBar).toBe(v)
    for (const v of PROFILE_TYPE_OPTIONS) expect(readOrderflowChartSettings({ profileType: v }).profileType).toBe(v)
    expect(readOrderflowChartSettings({ profileBar: 'hover' }).profileBar).toBe('latest')
    expect(readOrderflowChartSettings({ profileType: 'vrvp' }).profileType).toBe('volume')
    expect(readOrderflowChartSettings({ profileType: 3 }).profileType).toBe('volume')
  })
  it('profileWidthPct：钳到 6–20 并取整；非数字 / NaN 落回 12', () => {
    expect(readOrderflowChartSettings({ profileWidthPct: 15.4 }).profileWidthPct).toBe(15)
    expect(readOrderflowChartSettings({ profileWidthPct: 3 }).profileWidthPct).toBe(6)
    expect(readOrderflowChartSettings({ profileWidthPct: 40 }).profileWidthPct).toBe(20)
    expect(readOrderflowChartSettings({ profileWidthPct: '12' }).profileWidthPct).toBe(12)
    expect(readOrderflowChartSettings({ profileWidthPct: Number.NaN }).profileWidthPct).toBe(12)
  })
  it('FieldSpecs：四项以 "Side profile · " 前缀连成一组（按 indexOf 连续）；select 选项与接受值集一致；两实例互不影响', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const si = keys.indexOf('showProfile')
    expect(si).toBeGreaterThan(keys.indexOf('tooltipMode'))
    expect(keys.slice(si, si + 4)).toEqual(['showProfile', 'profileBar', 'profileType', 'profileWidthPct'])
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of ['showProfile', 'profileBar', 'profileType', 'profileWidthPct']) expect(byKey[k].label.startsWith('Side profile · ')).toBe(true)
    expect(byKey.showProfile).toMatchObject({ kind: 'boolean', default: false })
    expect(byKey.profileBar).toMatchObject({ kind: 'select', default: 'latest' })
    expect(byKey.profileBar.options!.map((o) => o.value)).toEqual([...PROFILE_BAR_OPTIONS])
    expect(byKey.profileType).toMatchObject({ kind: 'select', default: 'volume' })
    expect(byKey.profileType.options!.map((o) => o.value)).toEqual([...PROFILE_TYPE_OPTIONS])
    expect(byKey.profileWidthPct).toMatchObject({ kind: 'number', default: 12 })
    for (const k of ['profileBar', 'profileType'] as const) {
      for (const o of byKey[k].options!) expect(readOrderflowChartSettings({ [k]: o.value })[k]).toBe(o.value)
    }
    const a = readOrderflowChartSettings({ showProfile: true, profileType: 'bidAsk', profileWidthPct: 18 })
    const b = readOrderflowChartSettings({ profileBar: 'active' })
    expect(a).toMatchObject({ showProfile: true, profileBar: 'latest', profileType: 'bidAsk', profileWidthPct: 18 })
    expect(b).toMatchObject({ showProfile: false, profileBar: 'active', profileType: 'volume', profileWidthPct: 12 })
  })
})

describe('Signals 组设置（CERE-337 / signal-markers.md v2 §2 + ATAS Cluster Search）', () => {
  it('defaults：六种标签全开（= 引擎 DEFAULT_SIGNAL_MARKERS）、总开关 showSignals 仍关；五槽停用、条件 0、每槽默认色互不相同、样式 fill', () => {
    const s = defaultOrderflowChartSettings()
    expect(signalMarkersFromSettings(s)).toEqual(DEFAULT_SIGNAL_MARKERS)
    expect(s.showSignals).toBe(false)
    expect(OFC_DEFAULT_OPTIONS.signalMarkers).toEqual(DEFAULT_SIGNAL_MARKERS)
    for (const slot of CLUSTER_SEARCH_SLOTS) {
      expect(s[csKey(slot, 'Enabled')]).toBe(false)
      for (const f of CLUSTER_SEARCH_NUMBER_FIELDS) expect(s[csKey(slot, f)]).toBe(0)
      expect(s[csKey(slot, 'Color')]).toBe(CLUSTER_SEARCH_SLOT_COLORS[slot])
      expect(s[csKey(slot, 'Style')]).toBe('fill')
    }
    expect(new Set(Object.values(CLUSTER_SEARCH_SLOT_COLORS)).size).toBe(5)
    expect(CLUSTER_SEARCH_SLOTS).toHaveLength(CLUSTER_SEARCH_MAX_RULES)
    expect(clusterSearchRulesFromSettings(s)).toEqual([])
  })

  it('read：开关只收布尔；条件只收有限数字（负数原样存）；色只收 #rrggbb；样式只收枚举；未知键不影响其余', () => {
    expect(readOrderflowChartSettings({ signalAbs: false, signalHvn: 'no' as unknown as boolean })).toMatchObject({ signalAbs: false, signalHvn: true })
    const r = readOrderflowChartSettings({
      clusterSearch2Enabled: true,
      clusterSearch2VolumeGte: 250,
      clusterSearch2DeltaLte: -40,
      clusterSearch2TradesGte: NaN,
      clusterSearch2TimeGte: '3' as unknown as number,
      clusterSearch2Color: '#123456',
      clusterSearch2Style: 'border',
      clusterSearch3Enabled: 'yes' as unknown as boolean,
      clusterSearch3Color: 'gold',
      clusterSearch3Style: 'glow',
    })
    expect(r).toMatchObject({
      clusterSearch2Enabled: true,
      clusterSearch2VolumeGte: 250,
      clusterSearch2DeltaLte: -40,
      clusterSearch2TradesGte: 0,
      clusterSearch2TimeGte: 0,
      clusterSearch2Color: '#123456',
      clusterSearch2Style: 'border',
      clusterSearch3Enabled: false,
      clusterSearch3Color: CLUSTER_SEARCH_SLOT_COLORS[3],
      clusterSearch3Style: 'fill',
    })
    expect(r.clusterSearch1Enabled).toBe(false)
  })

  it('clusterSearchRulesFromSettings：只取启用且有条件的槽；> 0 / Delta ≤ < 0 才生效；label = #槽号（不随停用槽重排）；五槽全启用 = 5 条', () => {
    const base = defaultOrderflowChartSettings()
    const s = readOrderflowChartSettings({
      clusterSearch1Enabled: true, // 无条件 → 不下发
      clusterSearch2Enabled: true,
      clusterSearch2VolumeGte: 100,
      clusterSearch2AskBidRatioGte: 3,
      clusterSearch2DeltaLte: 5, // Delta ≤ 只在 < 0 生效
      clusterSearch3Enabled: false,
      clusterSearch3VolumeGte: 50, // 停用 → 不下发
      clusterSearch4Enabled: true,
      clusterSearch4DeltaLte: -40,
      clusterSearch4DeltaGte: -1, // ≤ 0 不生效
      clusterSearch4TradesGte: 8,
      clusterSearch4TimeGte: 2.5,
      clusterSearch4BidAskRatioGte: 2,
      clusterSearch4Color: '#3B7DD8',
      clusterSearch4Style: 'text',
    })
    expect(clusterSearchRulesFromSettings(s)).toEqual([
      { color: CLUSTER_SEARCH_SLOT_COLORS[2], style: 'fill', label: '#2', volumeGte: 100, askBidRatioGte: 3 },
      { color: '#3B7DD8', style: 'text', label: '#4', deltaLte: -40, tradesGte: 8, timeGte: 2.5, bidAskRatioGte: 2 },
    ])
    const all = readOrderflowChartSettings(Object.fromEntries(CLUSTER_SEARCH_SLOTS.flatMap((slot) => [[csKey(slot, 'Enabled'), true], [csKey(slot, 'VolumeGte'), slot * 10]])))
    expect(clusterSearchRulesFromSettings(all).map((r) => r.label)).toEqual(['#1', '#2', '#3', '#4', '#5'])
    expect(clusterSearchRulesFromSettings(base)).toEqual([])
    expect(signalMarkersFromSettings(readOrderflowChartSettings({ signalDiv: false, signalUa: false }))).toEqual({ ...DEFAULT_SIGNAL_MARKERS, div: false, ua: false })
  })

  it('FieldSpecs：56 项以 "Signals · " 前缀连成一组（按 indexOf 定位，不假设排在最末）；样式选项 = 引擎 CLUSTER_SEARCH_STYLES；色选项全为合法 hex 且含每槽默认色', () => {
    const keys = ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key)
    const gi = keys.indexOf('signalAbs')
    expect(gi).toBeGreaterThan(keys.indexOf('tooltipMode'))
    expect(keys.slice(gi, gi + SIGNALS_KEYS.length)).toEqual(SIGNALS_KEYS)
    expect(SIGNALS_KEYS).toHaveLength(6 + 5 * 10)
    const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
    for (const k of SIGNALS_KEYS) expect(byKey[k].label.startsWith('Signals · ')).toBe(true)
    for (const k of SIGNAL_MARKER_SETTING_KEYS) expect(byKey[k]).toMatchObject({ kind: 'boolean', default: true })
    expect(CLUSTER_SEARCH_STYLE_OPTIONS.map((o) => o.value)).toEqual([...CLUSTER_SEARCH_STYLES])
    const s = defaultOrderflowChartSettings()
    for (const slot of CLUSTER_SEARCH_SLOTS) {
      expect(byKey[csKey(slot, 'Enabled')]).toMatchObject({ kind: 'boolean', default: false })
      for (const f of CLUSTER_SEARCH_NUMBER_FIELDS) expect(byKey[csKey(slot, f)]).toMatchObject({ kind: 'number', default: 0 })
      expect(byKey[csKey(slot, 'Style')]).toMatchObject({ kind: 'select', default: 'fill' })
      expect(byKey[csKey(slot, 'Style')].options!.map((o) => o.value)).toEqual([...CLUSTER_SEARCH_STYLES])
      expect(byKey[csKey(slot, 'Color')]).toMatchObject({ kind: 'select', default: CLUSTER_SEARCH_SLOT_COLORS[slot] })
      expect(byKey[csKey(slot, 'Color')].options).toEqual(CUSTOM_COLOR_PRESETS)
      expect(CUSTOM_COLOR_PRESETS.map((p) => p.value)).toContain(CLUSTER_SEARCH_SLOT_COLORS[slot])
      // 抽屉里选得到的都存得下
      for (const o of byKey[csKey(slot, 'Color')].options!) expect(readOrderflowChartSettings({ [csKey(slot, 'Color')]: o.value })[csKey(slot, 'Color')]).toBe(o.value)
      // 抽屉默认值 = readOrderflowChartSettings 默认值
      expect(byKey[csKey(slot, 'Color')].default).toBe(s[csKey(slot, 'Color')])
    }
  })
})

// ---- CERE-340 四 tab 对话框：tab 归属 / 分组 / 文案 / PRD §11 同步 ----
const PRD_FOOTPRINT_PANEL = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'docs',
  'prd',
  '高级订单流渲染',
  'FEATURE-SPECS',
  'footprint-panel.md',
)
const PRD_TABLE_BEGIN = '<!-- settings-table:begin -->'
const PRD_TABLE_END = '<!-- settings-table:end -->'

const prdCell = (s: string) => s.replace(/\|/g, '\\|')
const prdDefault = (v: FieldSpec['default']) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : typeof v === 'string' ? (v === '' ? "''" : v) : String(v))
const prdValues = (f: FieldSpec) =>
  f.kind === 'boolean' ? 'bool' : f.kind === 'number' ? 'number' : (f.options ?? []).map((o) => (o.value === '' ? "''" : o.value)).join(' / ')
const prdRow = (tab: SettingsTab, group: string, key: string, values: string, def: string, desc: string) =>
  `| ${SETTINGS_TAB_META[tab].label} | ${group} | \`${key}\` | ${values} | ${def} | ${desc} |`

/** PRD §11 表格：与对话框同序（tab → 组 → schema 序）；Cluster Search 五槽 × 10 键压成 10 行（键写 clusterSearch{n}…，逐槽不同的默认色并列） */
function prdSettingsTable(): string {
  const lines = ['| Tab | 组 | 键 | 取值 | 默认 | 说明（对话框文案） |', '|-----|----|----|------|------|--------------------|']
  for (const tab of SETTINGS_TABS) {
    const { sections, clusterSearch } = settingsTabSections(ORDERFLOW_CHART_FIELD_SPECS, tab)
    for (const s of sections) for (const f of s.fields) lines.push(prdRow(tab, s.group, f.key, prdValues(f), prdDefault(f.default), prdCell(settingsFieldLabel(f))))
    for (const f of clusterSearch.filter((x) => clusterSearchSlotOf(x.key) === 1)) {
      const suffix = f.key.slice('clusterSearch1'.length)
      const defaults = [...new Set(CLUSTER_SEARCH_SLOTS.map((slot) => prdDefault(clusterSearch.find((x) => x.key === `clusterSearch${slot}${suffix}`)!.default)))]
      const def = defaults.length === 1 ? defaults[0] : `${defaults.join(' / ')}（槽 1–5）`
      lines.push(prdRow(tab, 'Cluster Search', `clusterSearch{n}${suffix}`, prdValues(f), def, `${prdCell(settingsFieldLabel(f))}（n = 1–5）`))
    }
  }
  return lines.join('\n')
}

describe('CERE-340 四 tab 对话框：settingsTabOf / settingsGroupOf / settingsFieldLabel / settingsTabSections', () => {
  const byKey = Object.fromEntries(ORDERFLOW_CHART_FIELD_SPECS.map((f) => [f.key, f]))
  const keysOf = (tab: SettingsTab) => ORDERFLOW_CHART_FIELD_SPECS.filter((f) => settingsTabOf(f) === tab).map((f) => f.key)

  it('每个键恰好归一个 tab（按 key 与按 field 一致），四 tab 都非空，四 tab 之和 = schema', () => {
    for (const f of ORDERFLOW_CHART_FIELD_SPECS) {
      expect(SETTINGS_TABS).toContain(settingsTabOf(f))
      expect(settingsTabOf(f.key)).toBe(settingsTabOf(f))
    }
    const counts = Object.fromEntries(SETTINGS_TABS.map((t) => [t, keysOf(t).length]))
    for (const t of SETTINGS_TABS) expect(counts[t], t).toBeGreaterThan(0)
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(ORDERFLOW_CHART_FIELD_SPECS.length)
    expect(settingsTabOf('noSuchKey')).toBe('display') // 未知键兜底 Display，不抛
  })

  it('PRD §11 点名的键落在对应 tab（General 六项 / Detection 五项 / Display 视觉层 + Profile + Delta strip + POC + 信号总开关 / Signals 六开关 + Cluster Search）', () => {
    for (const k of ['footprintColors', 'colorIntensity', 'cellShape', 'fontSize', 'volumeUnit', 'volumeColoring']) expect(settingsTabOf(k), k).toBe('general')
    // §9 附加项 + 无前缀的图级项也在 General
    for (const k of ['clusterKind', 'clusterScaling', 'footprintTickSize', 'colorMode', 'numberFormat', 'tooltipMode']) expect(settingsTabOf(k), k).toBe('general')
    expect(keysOf('detection')).toEqual(['showImbalance', 'imbalanceMode', 'imbalanceRatio', 'minRowsInStack', 'imbalanceMaxAge', 'imbalanceMinVolume', 'imbalanceMinDifference', 'imbalanceOnlyStacked'])
    for (const k of [
      'imbalanceCellHighlights', 'imbalanceStackBracket', 'imbalanceRetestRay', 'imbalanceKeepFilledRays', 'imbalanceOriginBox',
      'imbalanceBuyColor', 'imbalanceSellColor', 'imbalanceMaxFilledRays', 'imbalanceRayLineWidth', 'imbalanceRayLineStyle',
      'showProfile', 'showDeltaPane', 'pocMarker', 'showNakedPoc', 'showSignals', 'showStatsPane', 'showHeatmap', 'largeTradeStyle', 'cvdStyle', 'showVolumeOverlay', 'vrvpType',
    ]) expect(settingsTabOf(k), k).toBe('display')
    expect(keysOf('signals')).toEqual(SIGNALS_KEYS)
  })

  it('settingsTabSections：组内保持 schema 顺序；General 分组序 Footprint / Colors / Text / Volume Unit / Tooltip；Display 按 TapeDelta 版式排组；Cluster Search 只在 Signals 单独抽出', () => {
    const general = settingsTabSections(ORDERFLOW_CHART_FIELD_SPECS, 'general')
    expect(general.clusterSearch).toEqual([])
    expect(general.sections.map((s) => s.group)).toEqual(['Footprint', 'Colors', 'Text', 'Volume Unit', 'Tooltip'])
    expect(general.sections[0].fields.map((f) => f.key)).toEqual(['clusterKind', 'cellShape', 'clusterScaling', 'maxVolumeFilter', 'footprintTickSize'])
    expect(general.sections[1].fields.map((f) => f.key)).toEqual(['footprintColors', 'colorIntensity', 'colorMode', 'customColorUp', 'customColorDown'])
    const detection = settingsTabSections(ORDERFLOW_CHART_FIELD_SPECS, 'detection')
    expect(detection.sections.map((s) => [s.group, s.fields.length])).toEqual([['Imbalance', 8]])
    const display = settingsTabSections(ORDERFLOW_CHART_FIELD_SPECS, 'display')
    expect(display.sections.map((s) => s.group)).toEqual(['Imbalance', 'POC', 'Side profile', 'Delta', 'Statistic', 'Signals', 'CVD', 'Volume', 'VRVP', 'Heatmap', 'Large Trades', 'Tick Heatmap']) // Tick Heatmap 组（CERE-342）追加在末
    // 开关领头：Delta / CVD 的无前缀开关与各自参数组合并，热图基础五项与 Heatmap · 组合并
    expect(display.sections.find((s) => s.group === 'Delta')!.fields.map((f) => f.key)).toEqual(['showDeltaPane', 'deltaStripStyle', 'showCumulativeLine', 'cumulativeReset'])
    expect(display.sections.find((s) => s.group === 'CVD')!.fields[0].key).toBe('showCvdPane')
    expect(display.sections.find((s) => s.group === 'Signals')!.fields.map((f) => f.key)).toEqual(['showSignals'])
    expect(display.sections.find((s) => s.group === 'Heatmap')!.fields.map((f) => f.key)).toEqual(['showHeatmap', 'heatmapVisibility', 'heatmapColorScheme', 'heatmapLabels', 'bigOrderLabelMinNotional', ...HEATMAP_GROUP_KEYS])
    expect(display.sections.find((s) => s.group === 'Imbalance')!.fields.map((f) => f.key)).toEqual([
      'imbalanceCellHighlights', 'imbalanceStackBracket', 'imbalanceBuyColor', 'imbalanceSellColor',
      'imbalanceRetestRay', 'imbalanceKeepFilledRays', 'imbalanceOriginBox', 'imbalanceMaxFilledRays', 'imbalanceRayLineWidth', 'imbalanceRayLineStyle',
    ])
    const signals = settingsTabSections(ORDERFLOW_CHART_FIELD_SPECS, 'signals')
    expect(signals.sections.map((s) => [s.group, s.fields.map((f) => f.key)])).toEqual([['Signals', [...SIGNAL_MARKER_SETTING_KEYS]]])
    expect(signals.clusterSearch.map((f) => f.key)).toEqual(SIGNALS_KEYS.slice(6))
    // 四 tab 的 sections + clusterSearch 恰好覆盖 schema 一次
    const all = SETTINGS_TABS.flatMap((t) => {
      const r = settingsTabSections(ORDERFLOW_CHART_FIELD_SPECS, t)
      return [...r.sections.flatMap((s) => s.fields), ...r.clusterSearch]
    })
    expect(all.map((f) => f.key).sort()).toEqual(ORDERFLOW_CHART_FIELD_SPECS.map((f) => f.key).sort())
  })

  it('settingsGroupOf / settingsFieldLabel：前缀即组名、文案去前缀；Statistic 行保留 "行 · X"；Cluster Search 再去掉 "Cluster Search #n · "', () => {
    expect(settingsGroupOf('largeTradeStyle')).toBe('Large Trades')
    expect(settingsGroupOf('statsRowVolume')).toBe('Statistic')
    expect(settingsGroupOf('imbalanceMode')).toBe('Imbalance')
    expect(settingsGroupOf('clusterKind')).toBe('Footprint')
    expect(settingsGroupOf('heatmapColorScheme')).toBe('Heatmap')
    expect(settingsFieldLabel(byKey.cellShape)).toBe('Cell Shape')
    expect(settingsFieldLabel(byKey.statsRowVolume)).toBe(`行 · ${STAT_ROW_LABELS.volume}`)
    expect(settingsFieldLabel(byKey.clusterKind)).toBe(byKey.clusterKind.label) // 无前缀原样
    // 括号里的 " · " 不是前缀分隔（"…细项见 Signals · 组）"）：文案原样、组按显式表、tab 兜底 Display
    expect(settingsFieldLabel(byKey.showSignals)).toBe(byKey.showSignals.label)
    expect(settingsGroupOf('showSignals')).toBe('Signals')
    expect(settingsTabOf('showSignals')).toBe('display')
    expect(settingsFieldLabel(byKey.clusterSearch3VolumeGte)).toBe('Volume ≥（档位原始量；0 = 不限）')
    expect(settingsFieldLabel(byKey.clusterSearch1Enabled)).toBe('启用')
    for (const f of ORDERFLOW_CHART_FIELD_SPECS) expect(settingsFieldLabel(f).length, f.key).toBeGreaterThan(0)
  })

  it('clusterSearchSlotOf / clusterSearchSlotDefaults：只认五槽十键；一槽默认 = 停用 + 数值 0 + 槽色 + fill', () => {
    expect(clusterSearchSlotOf('clusterSearch4DeltaLte')).toBe(4)
    expect(clusterSearchSlotOf('clusterSearch6DeltaLte')).toBeNull()
    expect(clusterSearchSlotOf('clusterSearch1Foo')).toBeNull()
    expect(clusterSearchSlotOf('signalAbs')).toBeNull()
    const d = clusterSearchSlotDefaults(2)
    expect(Object.keys(d).sort()).toEqual(SIGNALS_KEYS.filter((k) => k.startsWith('clusterSearch2')).sort())
    expect(d.clusterSearch2Enabled).toBe(false)
    for (const f of CLUSTER_SEARCH_NUMBER_FIELDS) expect(d[csKey(2, f)]).toBe(0)
    expect(d.clusterSearch2Color).toBe(CLUSTER_SEARCH_SLOT_COLORS[2])
    expect(d.clusterSearch2Style).toBe('fill')
    // 与 readOrderflowChartSettings 的出厂值一致
    const base = defaultOrderflowChartSettings() as unknown as Record<string, unknown>
    for (const [k, v] of Object.entries(d)) expect(base[k], k).toBe(v)
  })

  it('PRD footprint-panel.md §11 表格与 schema 逐键一致（不一致时期望表写到 os.tmpdir()/ofc-footprint-panel-settings-table.md，粘回标记之间即可）', () => {
    const expected = prdSettingsTable()
    const md = readFileSync(PRD_FOOTPRINT_PANEL, 'utf8').replace(/\r\n/g, '\n')
    const begin = md.indexOf(PRD_TABLE_BEGIN)
    const end = md.indexOf(PRD_TABLE_END)
    const actual = begin >= 0 && end > begin ? md.slice(begin + PRD_TABLE_BEGIN.length, end).trim() : ''
    const out = path.join(tmpdir(), 'ofc-footprint-panel-settings-table.md')
    if (actual !== expected) writeFileSync(out, `${expected}\n`, 'utf8')
    expect(begin, `缺 ${PRD_TABLE_BEGIN}（期望表已写到 ${out}）`).toBeGreaterThan(0)
    expect(end, `缺 ${PRD_TABLE_END}（期望表已写到 ${out}）`).toBeGreaterThan(begin)
    const actualRows = actual.split('\n').slice(2)
    const expectedRows = expected.split('\n').slice(2)
    // 先逐行比（缺 / 多 / 改了哪一键一眼可见），再整块比
    expect(actualRows.length, `PRD §11 行数（期望表已写到 ${out}）`).toBe(expectedRows.length)
    for (let i = 0; i < expectedRows.length; i++) expect(actualRows[i], `PRD §11 第 ${i + 1} 行（期望表已写到 ${out}）`).toBe(expectedRows[i])
    expect(actual).toBe(expected)
  })
})

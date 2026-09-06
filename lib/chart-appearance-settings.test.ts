// chart-appearance-settings.test.ts —— Chart Settings（CERE-341）纯设置层：默认 = RENDERING-SPEC §2、16 / 14 套预设、七 tab 字段清单、
// normalize（缺 / 非法 / 越界回默认，预设 id 按实际色重算）、patch（预设展开 / 直接改色 → Custom / Mode 切换 / Quick Size）、
// localStorage 读写（键 `chart_appearance_settings`，损坏回默认）、store 订阅 / Reset、映射到引擎 setTheme / setOptions。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CHART_APPEARANCE, OFC_DEFAULT_OPTIONS } from '@katana/ofc'
import {
  __resetChartAppearanceCache,
  BACKGROUND_PRESETS,
  backgroundPresetOf,
  CANDLE_PRESETS,
  candlePresetOf,
  CHART_APPEARANCE_FIELD_SPECS,
  CHART_APPEARANCE_STORAGE_KEY,
  CHART_SETTINGS_TAB_META,
  CHART_SETTINGS_TABS,
  chartAppearanceOptions,
  chartAppearanceSections,
  chartAppearanceTheme,
  defaultChartAppearance,
  getChartAppearance,
  normalizeChartAppearance,
  patchChartAppearance,
  QUICK_SIZES,
  quickSizeOf,
  readChartAppearance,
  resetChartAppearance,
  setChartAppearance,
  subscribeChartAppearance,
  updateChartAppearance,
  writeChartAppearance,
  type MinimalStorage,
} from './chart-appearance-settings'

function memoryStorage(initial: Record<string, string> = {}): MinimalStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial))
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }
}

describe('默认值 / 预设 / 字段清单', () => {
  it('默认 = RENDERING-SPEC §2：#111111 / #262635 / #9598A1 / #089981 / #F23645，字号 11/11/10，十字光标 dashed 1px off，现价线开 1px 4/4 随涨跌，水印 6% 100%', () => {
    const d = defaultChartAppearance()
    expect(d).toMatchObject({
      candlePreset: 'green-red',
      candleUp: '#089981',
      candleDown: '#F23645',
      wickUp: '',
      borderDown: '',
      candleColorMode: 'direction',
      backgroundMode: 'dark',
      backgroundPreset: 'pure-dark',
      backgroundColor: '#111111',
      backgroundGradient: false,
      gridColor: '#262635',
      gridHVisible: true,
      gridVVisible: true,
      watermarkEnabled: true,
      watermarkOpacity: 6,
      watermarkSize: 100,
      fontGeneral: 11,
      fontLegend: 11,
      fontAxis: 10,
      textColor: '#9598A1',
      crosshairColor: '#9598A1',
      crosshairStyle: 'dashed',
      crosshairWidth: 1,
      crosshairMagnet: 'off',
      timeZone: 'local',
      lastPriceLineEnabled: true,
      lastPriceLineWidth: 1,
      lastPriceLineDash: 4,
      lastPriceLineGap: 4,
      lastPriceLineColor: 'direction',
      sessionHigh: false,
      sessionLow: false,
      prevDayClose: false,
    })
    // 每次调用都是新对象（调用方可放心 mutate 副本）
    expect(defaultChartAppearance()).not.toBe(d)
  })

  it('16 套蜡烛预设 / 14 套背景预设（5 纯色 dark + 6 渐变 + 3 light），id 唯一，色值都是 #RRGGBB', () => {
    expect(CANDLE_PRESETS).toHaveLength(16)
    expect(new Set(CANDLE_PRESETS.map((p) => p.id)).size).toBe(16)
    for (const p of CANDLE_PRESETS) expect([p.up, p.down].every((c) => /^#[0-9A-F]{6}$/.test(c)), p.id).toBe(true)
    expect(CANDLE_PRESETS[0]).toEqual({ id: 'green-red', label: 'Green / Red', up: '#089981', down: '#F23645' })
    expect(CANDLE_PRESETS.find((p) => p.id === 'binance')).toMatchObject({ up: '#0ECB81', down: '#F6465D' })
    expect(BACKGROUND_PRESETS).toHaveLength(14)
    expect(new Set(BACKGROUND_PRESETS.map((p) => p.id)).size).toBe(14)
    expect(BACKGROUND_PRESETS.filter((p) => p.mode === 'dark' && !p.gradientTo)).toHaveLength(5)
    expect(BACKGROUND_PRESETS.filter((p) => p.gradientTo)).toHaveLength(6)
    expect(BACKGROUND_PRESETS.filter((p) => p.mode === 'light')).toHaveLength(3)
    expect(BACKGROUND_PRESETS.map((p) => p.id).slice(0, 5)).toEqual(['pure-dark', 'charcoal', 'navy', 'midnight', 'slate'])
  })

  it('七 tab 顺序 + 图标；每个 tab 至少一个分组；字段键唯一且（除 quickSize 外）都是设置键', () => {
    expect([...CHART_SETTINGS_TABS]).toEqual(['candles', 'background', 'text', 'crosshair', 'timeAxis', 'priceAxis', 'positions'])
    for (const t of CHART_SETTINGS_TABS) {
      expect(CHART_SETTINGS_TAB_META[t].label).toBeTruthy()
      expect(CHART_SETTINGS_TAB_META[t].icon).toBeTruthy()
      expect(chartAppearanceSections(t).length).toBeGreaterThan(0)
    }
    const keys = CHART_APPEARANCE_FIELD_SPECS.map((f) => f.key)
    expect(new Set(keys).size).toBe(keys.length)
    const d = defaultChartAppearance() as unknown as Record<string, unknown>
    for (const f of CHART_APPEARANCE_FIELD_SPECS) {
      if (f.key === 'quickSize') continue
      expect(f.key in d, f.key).toBe(true)
      expect(d[f.key], f.key).toBe(f.default)
    }
    // Candles tab 分组：Preset / Body / Wick / Border；Background：Preset / Colors / Grid / Watermark
    expect(chartAppearanceSections('candles').map((s) => s.group)).toEqual(['Preset', 'Body', 'Wick', 'Border'])
    expect(chartAppearanceSections('background').map((s) => s.group)).toEqual(['Preset', 'Colors', 'Grid', 'Watermark'])
    expect(chartAppearanceSections('text').map((s) => s.group)).toEqual(['Quick Size', 'Font Size', 'Colors'])
    expect(chartAppearanceSections('priceAxis').map((s) => s.group)).toEqual(['Last Price Line', 'Session Levels'])
    // 预设下拉 = 16 套 + Custom；背景 = 14 套 + Custom
    expect(CHART_APPEARANCE_FIELD_SPECS.find((f) => f.key === 'candlePreset')!.options).toHaveLength(17)
    expect(CHART_APPEARANCE_FIELD_SPECS.find((f) => f.key === 'backgroundPreset')!.options).toHaveLength(15)
  })
})

describe('normalize / patch', () => {
  it('normalize：非对象 / 缺字段回默认；非法色 / 枚举 / 时区回默认；数值钳区间；预设 id 按实际色重算', () => {
    expect(normalizeChartAppearance(null)).toEqual(defaultChartAppearance())
    expect(normalizeChartAppearance('x')).toEqual(defaultChartAppearance())
    const s = normalizeChartAppearance({
      candleUp: '#0ECB81',
      candleDown: '#F6465D',
      wickUp: 'red',
      borderUp: '#ABCDEF',
      candleColorMode: 'volume',
      backgroundColor: '#1E1E1E',
      gridColor: '#2E2E2E',
      textColor: '#9598A1',
      fontGeneral: 99,
      fontAxis: 1,
      crosshairWidth: 2.4,
      crosshairStyle: 'zigzag',
      timeZone: 'Mars/Olympus',
      lastPriceLineGap: -3,
      watermarkOpacity: '50',
      sessionHigh: true,
    })
    expect(s.candlePreset).toBe('binance')
    expect(s.wickUp).toBe('')
    expect(s.borderUp).toBe('#ABCDEF')
    expect(s.candleColorMode).toBe('direction')
    expect(s.backgroundPreset).toBe('charcoal')
    expect(s.fontGeneral).toBe(24)
    expect(s.fontAxis).toBe(7)
    expect(s.crosshairWidth).toBe(2)
    expect(s.crosshairStyle).toBe('dashed')
    expect(s.timeZone).toBe('local')
    expect(s.lastPriceLineGap).toBe(0)
    expect(s.watermarkOpacity).toBe(6)
    expect(s.sessionHigh).toBe(true)
    expect(normalizeChartAppearance({ timeZone: 'Asia/Tokyo', candleUp: '#123456' })).toMatchObject({ timeZone: 'Asia/Tokyo', candlePreset: 'custom' })
  })

  it('候选匹配：candlePresetOf / backgroundPresetOf 大小写不敏感，渐变预设要求 gradient 开且 to 色一致', () => {
    expect(candlePresetOf('#089981', '#f23645')).toBe('green-red')
    expect(candlePresetOf('#089981', '#000000')).toBe('custom')
    const d = defaultChartAppearance()
    expect(backgroundPresetOf(d)).toBe('pure-dark')
    expect(backgroundPresetOf({ ...d, backgroundGradient: true, backgroundGradientTo: '#1E1A2B' })).toBe('dusk')
    expect(backgroundPresetOf({ ...d, backgroundGradient: true, backgroundGradientTo: '#000000' })).toBe('custom')
    expect(backgroundPresetOf({ ...d, gridColor: '#000000' })).toBe('custom')
  })

  it('patch：选预设展开成具体色并把 wick / border 回跟随；直接改 body 色 → Custom（或匹配到别的预设）', () => {
    const d = defaultChartAppearance()
    const bybit = patchChartAppearance({ ...d, wickUp: '#111111', borderDown: '#222222' }, { candlePreset: 'bybit' })
    expect(bybit).toMatchObject({ candlePreset: 'bybit', candleUp: '#20B26C', candleDown: '#EF454A', wickUp: '', borderDown: '' })
    const custom = patchChartAppearance(bybit, { candleUp: '#123456' })
    expect(custom).toMatchObject({ candlePreset: 'custom', candleUp: '#123456', candleDown: '#EF454A' })
    const back = patchChartAppearance(custom, { candleUp: '#20B26C' })
    expect(back.candlePreset).toBe('bybit')
    // 选 Custom 本身不改色
    expect(patchChartAppearance(bybit, { candlePreset: 'custom' })).toEqual(bybit)
    // 未知预设 id 忽略
    expect(patchChartAppearance(bybit, { candlePreset: 'nope' })).toEqual(bybit)
  })

  it('patch：背景预设展开（渐变预设开 gradient）；Mode 切换选该模式第一套；直接改底色 → Custom', () => {
    const d = defaultChartAppearance()
    const ocean = patchChartAppearance(d, { backgroundPreset: 'ocean' })
    expect(ocean).toMatchObject({ backgroundPreset: 'ocean', backgroundMode: 'dark', backgroundColor: '#0B1426', backgroundGradient: true, backgroundGradientTo: '#0F2A3D', gridColor: '#1C2A44', textColor: '#8FA3C7' })
    const light = patchChartAppearance(ocean, { backgroundMode: 'light' })
    expect(light).toMatchObject({ backgroundPreset: 'pure-light', backgroundMode: 'light', backgroundColor: '#FFFFFF', backgroundGradient: false, textColor: '#131722' })
    // 同 mode 再设一次不换预设
    expect(patchChartAppearance(light, { backgroundMode: 'light' })).toEqual(light)
    const custom = patchChartAppearance(light, { backgroundColor: '#FAFAFA' })
    expect(custom).toMatchObject({ backgroundPreset: 'custom', backgroundColor: '#FAFAFA', backgroundMode: 'light' })
    expect(patchChartAppearance(d, { backgroundGradient: true }).backgroundPreset).toBe('custom')
  })

  it('patch：Quick Size 一键三档（S 9 / M 11 / L 13 / XL 15 → n, n, n−1）；quickSizeOf 反查', () => {
    const d = defaultChartAppearance()
    expect(quickSizeOf(d)).toBe('m')
    const l = patchChartAppearance(d, { quickSize: 'l' })
    expect(l).toMatchObject({ fontGeneral: 13, fontLegend: 13, fontAxis: 12 })
    expect(quickSizeOf(l)).toBe('l')
    expect(quickSizeOf(patchChartAppearance(l, { fontAxis: 9 }))).toBeNull()
    expect(QUICK_SIZES).toEqual({ s: 9, m: 11, l: 13, xl: 15 })
    // 越界值经 normalize 钳住
    expect(patchChartAppearance(d, { fontGeneral: 100 }).fontGeneral).toBe(24)
  })
})

describe('localStorage', () => {
  it('读：无 storage / 无键 / 损坏 JSON / 非法字段 → 默认或归一；写：JSON 到 `chart_appearance_settings`，setItem 抛错静默', () => {
    expect(readChartAppearance(null)).toEqual(defaultChartAppearance())
    expect(readChartAppearance(memoryStorage())).toEqual(defaultChartAppearance())
    expect(readChartAppearance(memoryStorage({ [CHART_APPEARANCE_STORAGE_KEY]: '{oops' }))).toEqual(defaultChartAppearance())
    const st = memoryStorage({ [CHART_APPEARANCE_STORAGE_KEY]: JSON.stringify({ candleUp: '#0ECB81', candleDown: '#F6465D', fontAxis: 12, timeZone: 'utc' }) })
    expect(readChartAppearance(st)).toMatchObject({ candlePreset: 'binance', fontAxis: 12, timeZone: 'utc', gridColor: '#262635' })
    const s = { ...defaultChartAppearance(), crosshairStyle: 'dotted' as const }
    writeChartAppearance(st, s)
    expect(JSON.parse(st.data.get(CHART_APPEARANCE_STORAGE_KEY)!)).toEqual(s)
    expect(() =>
      writeChartAppearance(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota')
          },
        },
        s,
      ),
    ).not.toThrow()
  })
})

describe('store', () => {
  beforeEach(() => {
    __resetChartAppearanceCache()
    vi.unstubAllGlobals()
  })

  it('无 window：get 为默认；update 走 patch 语义并通知订阅者；reset 回默认；退订后不再通知', () => {
    expect(getChartAppearance()).toEqual(defaultChartAppearance())
    expect(getChartAppearance()).toBe(getChartAppearance()) // 引用稳定
    const seen: string[] = []
    const off = subscribeChartAppearance(() => seen.push(getChartAppearance().candlePreset))
    updateChartAppearance({ candlePreset: 'binance' })
    expect(getChartAppearance().candleUp).toBe('#0ECB81')
    updateChartAppearance({ quickSize: 'xl' })
    expect(getChartAppearance().fontGeneral).toBe(15)
    resetChartAppearance()
    expect(getChartAppearance()).toEqual(defaultChartAppearance())
    expect(seen).toEqual(['binance', 'binance', 'green-red'])
    off()
    setChartAppearance({ ...defaultChartAppearance(), gridVVisible: false })
    expect(seen).toHaveLength(3)
    expect(getChartAppearance().gridVVisible).toBe(false)
  })

  it('有 window.localStorage：首次 get 懒读，set / update 落盘同一键', () => {
    const st = memoryStorage({ [CHART_APPEARANCE_STORAGE_KEY]: JSON.stringify({ crosshairMagnet: 'strong' }) })
    vi.stubGlobal('window', { localStorage: st, addEventListener: () => {}, removeEventListener: () => {} })
    expect(getChartAppearance().crosshairMagnet).toBe('strong')
    updateChartAppearance({ crosshairWidth: 3 })
    expect(JSON.parse(st.data.get(CHART_APPEARANCE_STORAGE_KEY)!)).toMatchObject({ crosshairMagnet: 'strong', crosshairWidth: 3 })
    resetChartAppearance()
    expect(JSON.parse(st.data.get(CHART_APPEARANCE_STORAGE_KEY)!)).toEqual(defaultChartAppearance())
  })
})

describe('映射到引擎', () => {
  it('setTheme 补丁：up / down / bg / grid / text / crosshair + wick · border 分调（空 = 跟随）', () => {
    const d = defaultChartAppearance()
    expect(chartAppearanceTheme(d)).toEqual({
      up: '#089981',
      down: '#F23645',
      bg: '#111111',
      grid: '#262635',
      text: '#9598A1',
      crosshair: '#9598A1',
      wickUp: '',
      wickDown: '',
      borderUp: '',
      borderDown: '',
    })
    expect(chartAppearanceTheme({ ...d, wickUp: '#123456' }).wickUp).toBe('#123456')
  })

  it('setOptions 补丁：网格 / 十字光标 / 现价线 / 字号 / 水印（文案由宿主给）/ Session levels / delta 着色 / 渐变 / 时区；默认与引擎出厂默认的差异只在 TapeDelta 值上', () => {
    const d = defaultChartAppearance()
    const o = chartAppearanceOptions(d, 'BTCUSDT · 1m')
    expect(o).toEqual({
      gridHVisible: true,
      gridVVisible: true,
      crosshairStyle: 'dashed',
      crosshairWidth: 1,
      crosshairMagnet: 'off',
      lastPriceLine: { enabled: true, width: 1, dashLen: 4, gapLen: 4, color: 'direction' },
      fontSizes: { general: 11, legend: 11, axis: 10 },
      watermark: { enabled: true, text: 'BTCUSDT · 1m', opacity: 6, size: 100 },
      sessionLevels: { high: false, low: false, prevClose: false },
      candleColorMode: 'direction',
      bgGradient: null,
      timeZone: 'local',
    })
    // 与引擎出厂默认（= 旧画法）只差：竖网格开、现价线 gap 4 + 随涨跌、水印开
    expect(o.fontSizes).toEqual(OFC_DEFAULT_OPTIONS.fontSizes)
    expect(o.crosshairStyle).toBe(DEFAULT_CHART_APPEARANCE.crosshairStyle)
    expect(o.gridVVisible).not.toBe(DEFAULT_CHART_APPEARANCE.gridVVisible)
    expect(o.lastPriceLine).not.toEqual(DEFAULT_CHART_APPEARANCE.lastPriceLine)
    const g = chartAppearanceOptions({ ...d, backgroundGradient: true, backgroundGradientTo: '#1E1A2B', sessionHigh: true, candleColorMode: 'delta', timeZone: 'utc' }, 'X')
    expect(g.bgGradient).toEqual({ from: '#111111', to: '#1E1A2B' })
    expect(g.sessionLevels).toEqual({ high: true, low: false, prevClose: false })
    expect(g.candleColorMode).toBe('delta')
    expect(g.timeZone).toBe('utc')
  })
})

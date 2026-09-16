// lib/chart-appearance-settings.ts —— Chart Settings 七 tab（CERE-341，TapeDelta Chart Settings dialog 复刻）的纯设置层：
// Candles（16 套预设 + body / wick / border 分调 + ATAS 按 delta 着色）/ Background（Dark · Light、14 套预设含 6 种渐变、网格开关、水印）/
// Text（general · legend · axis 字号 + Quick Size）/ Crosshair（色 · 线型 · 宽 · Magnet）/ Time Axis（时区）/ Price Axis（现价线、
// Session levels SH · SL · PDC）/ Positions。
//
// 图表外观是"整图"设置而非面板实例设置（Footprint Settings 那套走 PanelInstance.config / ORDERFLOW_CHART_FIELD_SPECS），
// 所以落 localStorage 键 `chart_appearance_settings`，所有 OFC 面板共用一份；本文件只有纯函数 + 一个极小的订阅式 store，
// 不依赖 React / canvas，便于单测（chart-appearance-settings.test.ts）。
// 默认值 = RENDERING-SPEC §2 "主题默认（Chart Settings，Dark）"：bg #111111 / grid #262635 / axis text #9598A1 /
// 蜡烛 #089981 · #F23645 / 十字光标 #9598A1 dashed 1px Magnet off / 现价线开 1px dash 4 gap 4 随涨跌 / 字号 11 · 11 · 10 /
// 水印 `SYMBOL · TF` 6% 100%。Reset = 回到这份默认。
// 引擎侧（packages/ofc/src/render/chart-appearance.ts）的出厂默认另有其值（= CERE-341 之前的旧画法），二者由映射函数
// chartAppearanceTheme / chartAppearanceOptions 衔接。

import {
  CANDLE_COLOR_MODES,
  CROSSHAIR_MAGNETS,
  CROSSHAIR_STYLES,
  CROSSHAIR_WIDTH_RANGE,
  DASH_RANGE,
  FONT_SIZE_RANGE,
  isHexColor,
  isValidTimeZone,
  LAST_PRICE_COLORS,
  LINE_WIDTH_RANGE,
  WATERMARK_OPACITY_RANGE,
  WATERMARK_SIZE_RANGE,
  type CandleColorMode,
  type CrosshairMagnet,
  type CrosshairStyle,
  type EngineOptions,
  type EngineTheme,
  type LastPriceColor,
} from '@katana/ofc'

export const CHART_APPEARANCE_STORAGE_KEY = 'chart_appearance_settings'

/* ---------- tab ---------- */

export const CHART_SETTINGS_TABS = ['candles', 'background', 'text', 'crosshair', 'timeAxis', 'priceAxis', 'positions'] as const
export type ChartSettingsTab = (typeof CHART_SETTINGS_TABS)[number]

export const CHART_SETTINGS_TAB_META: Record<ChartSettingsTab, { label: string; icon: string; hint: string }> = {
  candles: { label: 'Candles', icon: 'candlestick_chart', hint: '16 套涨跌色预设、body / wick / border 分调、ATAS 按 delta 着色、预览' },
  background: { label: 'Background', icon: 'wallpaper', hint: 'Dark / Light、14 套背景预设（含 6 种渐变）、横竖网格开关、水印' },
  text: { label: 'Text', icon: 'text_fields', hint: 'general / legend / axis 三档字号 + Quick Size、轴文字色' },
  crosshair: { label: 'Crosshair', icon: 'add', hint: '十字光标颜色 / 线型 / 线宽 / Magnet 吸附' },
  timeAxis: { label: 'Time Axis', icon: 'schedule', hint: '时间轴时区' },
  priceAxis: { label: 'Price Axis', icon: 'straighten', hint: '现价线（开关 / 线宽 / dash / 颜色）、Session levels SH · SL · PDC' },
  positions: { label: 'Positions', icon: 'account_balance_wallet', hint: '持仓 / 挂单 / 盈亏在图上的显示（引擎接入持仓数据源前只持久化）' },
}

/* ---------- 预设 ---------- */

export type CandlePreset = { id: string; label: string; up: string; down: string }

/** 16 套蜡烛涨跌色预设（RENDERING-SPEC §2：Green/Red 默认、Binance 等）；up = 涨 / 正 delta，down = 跌 / 负 delta */
export const CANDLE_PRESETS: readonly CandlePreset[] = [
  { id: 'green-red', label: 'Green / Red', up: '#089981', down: '#F23645' },
  { id: 'binance', label: 'Binance', up: '#0ECB81', down: '#F6465D' },
  { id: 'bybit', label: 'Bybit', up: '#20B26C', down: '#EF454A' },
  { id: 'okx', label: 'OKX', up: '#23A776', down: '#E9515A' },
  { id: 'classic', label: 'Classic', up: '#26A69A', down: '#EF5350' },
  { id: 'red-green', label: 'Red / Green（红涨绿跌）', up: '#F23645', down: '#089981' },
  { id: 'blue-orange', label: 'Blue / Orange', up: '#2962FF', down: '#FF6D00' },
  { id: 'teal-pink', label: 'Teal / Pink', up: '#0FBF9F', down: '#E23A78' },
  { id: 'sapphire', label: 'Sapphire', up: '#3B7DD8', down: '#E23A78' },
  { id: 'mono', label: 'Mono', up: '#C9CED6', down: '#8A8F98' },
  { id: 'neon', label: 'Neon', up: '#39FF14', down: '#FF3131' },
  { id: 'pastel', label: 'Pastel', up: '#7ED9A5', down: '#F79AA0' },
  { id: 'amber-violet', label: 'Amber / Violet', up: '#FFB300', down: '#7C4DFF' },
  { id: 'lime-magenta', label: 'Lime / Magenta', up: '#C6FF00', down: '#FF1E7A' },
  { id: 'ice', label: 'Ice', up: '#8AD3FF', down: '#FF8A80' },
  { id: 'purple-gold', label: 'Purple / Gold', up: '#B388FF', down: '#FFD54F' },
] as const

export type BackgroundMode = 'dark' | 'light'
export const BACKGROUND_MODES: readonly BackgroundMode[] = ['dark', 'light'] as const

export type BackgroundPreset = {
  id: string
  label: string
  mode: BackgroundMode
  bg: string
  /** 渐变预设：自上而下 bg → gradientTo */
  gradientTo?: string
  grid: string
  text: string
}

/** 14 套背景预设（RENDERING-SPEC §2：Pure Dark 默认，Charcoal / Navy / Midnight / Slate，6 种渐变，另 3 套 Light） */
export const BACKGROUND_PRESETS: readonly BackgroundPreset[] = [
  { id: 'pure-dark', label: 'Pure Dark', mode: 'dark', bg: '#111111', grid: '#262635', text: '#9598A1' },
  { id: 'charcoal', label: 'Charcoal', mode: 'dark', bg: '#1E1E1E', grid: '#2E2E2E', text: '#9598A1' },
  { id: 'navy', label: 'Navy', mode: 'dark', bg: '#0B1426', grid: '#1C2A44', text: '#8FA3C7' },
  { id: 'midnight', label: 'Midnight', mode: 'dark', bg: '#0D0D1A', grid: '#22223A', text: '#9A9AB8' },
  { id: 'slate', label: 'Slate', mode: 'dark', bg: '#1B2430', grid: '#2C3947', text: '#9AA8B8' },
  { id: 'dusk', label: 'Dusk（渐变）', mode: 'dark', bg: '#111111', gradientTo: '#1E1A2B', grid: '#262635', text: '#9598A1' },
  { id: 'ocean', label: 'Ocean（渐变）', mode: 'dark', bg: '#0B1426', gradientTo: '#0F2A3D', grid: '#1C2A44', text: '#8FA3C7' },
  { id: 'ember', label: 'Ember（渐变）', mode: 'dark', bg: '#141010', gradientTo: '#2A1616', grid: '#2E2222', text: '#A89A9A' },
  { id: 'forest', label: 'Forest（渐变）', mode: 'dark', bg: '#0F1A14', gradientTo: '#16281E', grid: '#213328', text: '#93A89A' },
  { id: 'graphite', label: 'Graphite（渐变）', mode: 'dark', bg: '#161616', gradientTo: '#2B2B2B', grid: '#303030', text: '#9598A1' },
  { id: 'aurora', label: 'Aurora（渐变）', mode: 'dark', bg: '#0D0D1A', gradientTo: '#132B2A', grid: '#22223A', text: '#9AB8B4' },
  { id: 'pure-light', label: 'Pure Light', mode: 'light', bg: '#FFFFFF', grid: '#E0E3EB', text: '#131722' },
  { id: 'paper', label: 'Paper', mode: 'light', bg: '#F7F5F0', grid: '#E3DFD5', text: '#3C3A34' },
  { id: 'soft-gray', label: 'Soft Gray', mode: 'light', bg: '#F0F3FA', grid: '#D6DBE5', text: '#2A2E39' },
] as const

export const CUSTOM_PRESET = 'custom'

/** Quick Size（RENDERING-SPEC §2）：S 9 · M 11 · L 13 · XL 15 → general = legend = n，axis = n − 1 */
export const QUICK_SIZES = { s: 9, m: 11, l: 13, xl: 15 } as const
export type QuickSize = keyof typeof QUICK_SIZES
export const QUICK_SIZE_OPTIONS: ReadonlyArray<{ value: QuickSize; label: string }> = [
  { value: 's', label: 'S · 9px' },
  { value: 'm', label: 'M · 11px' },
  { value: 'l', label: 'L · 13px' },
  { value: 'xl', label: 'XL · 15px' },
]

/** 时间轴时区候选（'local' / 'utc' + 常用交易时区；IANA 名由引擎 Intl 校验） */
export const TIME_ZONE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'local', label: '本地（浏览器）' },
  { value: 'utc', label: 'UTC' },
  { value: 'Asia/Shanghai', label: 'Asia/Shanghai · UTC+8' },
  { value: 'Asia/Hong_Kong', label: 'Asia/Hong_Kong · UTC+8' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore · UTC+8' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo · UTC+9' },
  { value: 'Europe/London', label: 'Europe/London' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin' },
  { value: 'America/New_York', label: 'America/New_York' },
  { value: 'America/Chicago', label: 'America/Chicago' },
  { value: 'Australia/Sydney', label: 'Australia/Sydney' },
]

/* ---------- 设置结构 ---------- */

export type ChartAppearanceSettings = {
  // Candles
  candlePreset: string
  candleUp: string
  candleDown: string
  /** '' = 同 body 色 */
  wickUp: string
  wickDown: string
  borderUp: string
  borderDown: string
  candleColorMode: CandleColorMode
  // Background
  backgroundMode: BackgroundMode
  backgroundPreset: string
  backgroundColor: string
  backgroundGradient: boolean
  backgroundGradientTo: string
  gridColor: string
  gridHVisible: boolean
  gridVVisible: boolean
  watermarkEnabled: boolean
  watermarkOpacity: number
  watermarkSize: number
  // Text
  fontGeneral: number
  fontLegend: number
  fontAxis: number
  textColor: string
  // Crosshair
  crosshairColor: string
  crosshairStyle: CrosshairStyle
  crosshairWidth: number
  crosshairMagnet: CrosshairMagnet
  // Time Axis
  timeZone: string
  // Price Axis
  lastPriceLineEnabled: boolean
  lastPriceLineWidth: number
  lastPriceLineDash: number
  lastPriceLineGap: number
  lastPriceLineColor: LastPriceColor
  sessionHigh: boolean
  sessionLow: boolean
  prevDayClose: boolean
  // Positions（宿主持久化；引擎接入持仓数据源前不参与渲染）
  positionsShow: boolean
  positionsShowPnl: boolean
  positionsShowOrders: boolean
  positionLongColor: string
  positionShortColor: string
}

export type ChartAppearanceValue = boolean | string | number
export type ChartAppearancePatch = Partial<ChartAppearanceSettings> & { quickSize?: QuickSize }

export function defaultChartAppearance(): ChartAppearanceSettings {
  const candle = CANDLE_PRESETS[0]
  const bg = BACKGROUND_PRESETS[0]
  return {
    candlePreset: candle.id,
    candleUp: candle.up,
    candleDown: candle.down,
    wickUp: '',
    wickDown: '',
    borderUp: '',
    borderDown: '',
    candleColorMode: 'direction',
    backgroundMode: bg.mode,
    backgroundPreset: bg.id,
    backgroundColor: bg.bg,
    backgroundGradient: false,
    backgroundGradientTo: bg.bg,
    gridColor: bg.grid,
    gridHVisible: true,
    gridVVisible: true,
    watermarkEnabled: true,
    watermarkOpacity: 6,
    watermarkSize: 100,
    fontGeneral: 11,
    fontLegend: 11,
    fontAxis: 10,
    textColor: bg.text,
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
    positionsShow: true,
    positionsShowPnl: true,
    positionsShowOrders: true,
    positionLongColor: candle.up,
    positionShortColor: candle.down,
  }
}

/* ---------- 字段清单（对话框按 tab / 分组渲染） ---------- */

export type ChartAppearanceFieldKind = 'boolean' | 'select' | 'number' | 'color'
export type ChartAppearanceFieldSpec = {
  key: keyof ChartAppearanceSettings | 'quickSize'
  label: string
  tab: ChartSettingsTab
  group: string
  kind: ChartAppearanceFieldKind
  default: ChartAppearanceValue
  options?: ReadonlyArray<{ value: string; label: string }>
  min?: number
  max?: number
  step?: number
  /** color 字段：允许空 = 跟随（body 色） */
  optional?: boolean
  hint?: string
}

const D = defaultChartAppearance()
const opt = <T extends string>(list: readonly T[], labels?: Partial<Record<T, string>>) => list.map((value) => ({ value, label: labels?.[value] ?? value }))

export const CHART_APPEARANCE_FIELD_SPECS: readonly ChartAppearanceFieldSpec[] = [
  // Candles
  { key: 'candlePreset', label: 'Preset', tab: 'candles', group: 'Preset', kind: 'select', default: D.candlePreset, options: [...CANDLE_PRESETS.map((p) => ({ value: p.id, label: p.label })), { value: CUSTOM_PRESET, label: 'Custom' }] },
  { key: 'candleColorMode', label: 'Color candles by', tab: 'candles', group: 'Preset', kind: 'select', default: D.candleColorMode, options: opt(CANDLE_COLOR_MODES, { direction: 'Direction（收盘方向）', delta: 'Delta（ATAS）' }) },
  { key: 'candleUp', label: 'Body · Up', tab: 'candles', group: 'Body', kind: 'color', default: D.candleUp },
  { key: 'candleDown', label: 'Body · Down', tab: 'candles', group: 'Body', kind: 'color', default: D.candleDown },
  { key: 'wickUp', label: 'Wick · Up', tab: 'candles', group: 'Wick', kind: 'color', default: D.wickUp, optional: true },
  { key: 'wickDown', label: 'Wick · Down', tab: 'candles', group: 'Wick', kind: 'color', default: D.wickDown, optional: true },
  { key: 'borderUp', label: 'Border · Up', tab: 'candles', group: 'Border', kind: 'color', default: D.borderUp, optional: true },
  { key: 'borderDown', label: 'Border · Down', tab: 'candles', group: 'Border', kind: 'color', default: D.borderDown, optional: true },
  // Background
  { key: 'backgroundMode', label: 'Mode', tab: 'background', group: 'Preset', kind: 'select', default: D.backgroundMode, options: opt(BACKGROUND_MODES, { dark: 'Dark', light: 'Light' }) },
  { key: 'backgroundPreset', label: 'Preset', tab: 'background', group: 'Preset', kind: 'select', default: D.backgroundPreset, options: [...BACKGROUND_PRESETS.map((p) => ({ value: p.id, label: p.label })), { value: CUSTOM_PRESET, label: 'Custom' }] },
  { key: 'backgroundColor', label: 'Background', tab: 'background', group: 'Colors', kind: 'color', default: D.backgroundColor },
  { key: 'backgroundGradient', label: 'Gradient', tab: 'background', group: 'Colors', kind: 'boolean', default: D.backgroundGradient },
  { key: 'backgroundGradientTo', label: 'Gradient · To', tab: 'background', group: 'Colors', kind: 'color', default: D.backgroundGradientTo },
  { key: 'gridColor', label: 'Grid', tab: 'background', group: 'Grid', kind: 'color', default: D.gridColor },
  { key: 'gridHVisible', label: 'Horizontal lines', tab: 'background', group: 'Grid', kind: 'boolean', default: D.gridHVisible },
  { key: 'gridVVisible', label: 'Vertical lines', tab: 'background', group: 'Grid', kind: 'boolean', default: D.gridVVisible },
  { key: 'watermarkEnabled', label: 'Watermark（SYMBOL · TF）', tab: 'background', group: 'Watermark', kind: 'boolean', default: D.watermarkEnabled },
  { key: 'watermarkOpacity', label: 'Opacity %', tab: 'background', group: 'Watermark', kind: 'number', default: D.watermarkOpacity, min: WATERMARK_OPACITY_RANGE[0], max: WATERMARK_OPACITY_RANGE[1], step: 1 },
  { key: 'watermarkSize', label: 'Size %', tab: 'background', group: 'Watermark', kind: 'number', default: D.watermarkSize, min: WATERMARK_SIZE_RANGE[0], max: WATERMARK_SIZE_RANGE[1], step: 10 },
  // Text
  { key: 'quickSize', label: 'Quick Size', tab: 'text', group: 'Quick Size', kind: 'select', default: 'm', options: [...QUICK_SIZE_OPTIONS], hint: '一键设三档：general = legend = n，axis = n − 1' },
  { key: 'fontGeneral', label: 'General', tab: 'text', group: 'Font Size', kind: 'number', default: D.fontGeneral, min: FONT_SIZE_RANGE[0], max: FONT_SIZE_RANGE[1], step: 1 },
  { key: 'fontLegend', label: 'Legend', tab: 'text', group: 'Font Size', kind: 'number', default: D.fontLegend, min: FONT_SIZE_RANGE[0], max: FONT_SIZE_RANGE[1], step: 1 },
  { key: 'fontAxis', label: 'Axis', tab: 'text', group: 'Font Size', kind: 'number', default: D.fontAxis, min: FONT_SIZE_RANGE[0], max: FONT_SIZE_RANGE[1], step: 1 },
  { key: 'textColor', label: 'Axis text', tab: 'text', group: 'Colors', kind: 'color', default: D.textColor },
  // Crosshair
  { key: 'crosshairColor', label: 'Color', tab: 'crosshair', group: 'Crosshair', kind: 'color', default: D.crosshairColor },
  { key: 'crosshairStyle', label: 'Style', tab: 'crosshair', group: 'Crosshair', kind: 'select', default: D.crosshairStyle, options: opt(CROSSHAIR_STYLES, { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted' }) },
  { key: 'crosshairWidth', label: 'Width px', tab: 'crosshair', group: 'Crosshair', kind: 'number', default: D.crosshairWidth, min: CROSSHAIR_WIDTH_RANGE[0], max: CROSSHAIR_WIDTH_RANGE[1], step: 1 },
  { key: 'crosshairMagnet', label: 'Magnet', tab: 'crosshair', group: 'Crosshair', kind: 'select', default: D.crosshairMagnet, options: opt(CROSSHAIR_MAGNETS, { off: 'Off', weak: 'Weak（吸到 tick 档）', strong: 'Strong（吸到 OHLC）' }) },
  // Time Axis
  { key: 'timeZone', label: 'Time zone', tab: 'timeAxis', group: 'Time Axis', kind: 'select', default: D.timeZone, options: [...TIME_ZONE_OPTIONS] },
  // Price Axis
  { key: 'lastPriceLineEnabled', label: 'Last price line', tab: 'priceAxis', group: 'Last Price Line', kind: 'boolean', default: D.lastPriceLineEnabled },
  { key: 'lastPriceLineWidth', label: 'Width px', tab: 'priceAxis', group: 'Last Price Line', kind: 'number', default: D.lastPriceLineWidth, min: LINE_WIDTH_RANGE[0], max: LINE_WIDTH_RANGE[1], step: 1 },
  { key: 'lastPriceLineDash', label: 'Dash px', tab: 'priceAxis', group: 'Last Price Line', kind: 'number', default: D.lastPriceLineDash, min: DASH_RANGE[0], max: DASH_RANGE[1], step: 1 },
  { key: 'lastPriceLineGap', label: 'Gap px', tab: 'priceAxis', group: 'Last Price Line', kind: 'number', default: D.lastPriceLineGap, min: DASH_RANGE[0], max: DASH_RANGE[1], step: 1 },
  { key: 'lastPriceLineColor', label: 'Color', tab: 'priceAxis', group: 'Last Price Line', kind: 'select', default: D.lastPriceLineColor, options: opt(LAST_PRICE_COLORS, { direction: '随涨跌（up / down）', accent: '主题 accent' }) },
  { key: 'sessionHigh', label: 'Session High（SH）', tab: 'priceAxis', group: 'Session Levels', kind: 'boolean', default: D.sessionHigh },
  { key: 'sessionLow', label: 'Session Low（SL）', tab: 'priceAxis', group: 'Session Levels', kind: 'boolean', default: D.sessionLow },
  { key: 'prevDayClose', label: 'Previous Day Close（PDC）', tab: 'priceAxis', group: 'Session Levels', kind: 'boolean', default: D.prevDayClose },
  // Positions
  { key: 'positionsShow', label: 'Show positions', tab: 'positions', group: 'Positions', kind: 'boolean', default: D.positionsShow },
  { key: 'positionsShowPnl', label: 'Show PnL', tab: 'positions', group: 'Positions', kind: 'boolean', default: D.positionsShowPnl },
  { key: 'positionsShowOrders', label: 'Show orders', tab: 'positions', group: 'Positions', kind: 'boolean', default: D.positionsShowOrders },
  { key: 'positionLongColor', label: 'Long', tab: 'positions', group: 'Colors', kind: 'color', default: D.positionLongColor },
  { key: 'positionShortColor', label: 'Short', tab: 'positions', group: 'Colors', kind: 'color', default: D.positionShortColor },
]

export type ChartAppearanceSection = { group: string; fields: ChartAppearanceFieldSpec[] }

/** 一个 tab 的分组渲染清单（组内 / 组间都按 CHART_APPEARANCE_FIELD_SPECS 首次出现顺序） */
export function chartAppearanceSections(tab: ChartSettingsTab): ChartAppearanceSection[] {
  const byGroup = new Map<string, ChartAppearanceFieldSpec[]>()
  for (const f of CHART_APPEARANCE_FIELD_SPECS) {
    if (f.tab !== tab) continue
    const list = byGroup.get(f.group)
    if (list) list.push(f)
    else byGroup.set(f.group, [f])
  }
  return [...byGroup.entries()].map(([group, fields]) => ({ group, fields }))
}

/* ---------- 预设匹配 / 补丁展开 ---------- */

const hexEq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** 当前 body 色对应的预设 id（无匹配 → 'custom'） */
export function candlePresetOf(up: string, down: string): string {
  return CANDLE_PRESETS.find((p) => hexEq(p.up, up) && hexEq(p.down, down))?.id ?? CUSTOM_PRESET
}

/** 当前背景 / 渐变 / 网格 / 文字色对应的预设 id（无匹配 → 'custom'） */
export function backgroundPresetOf(s: Pick<ChartAppearanceSettings, 'backgroundColor' | 'backgroundGradient' | 'backgroundGradientTo' | 'gridColor' | 'textColor'>): string {
  return (
    BACKGROUND_PRESETS.find(
      (p) =>
        hexEq(p.bg, s.backgroundColor) &&
        hexEq(p.grid, s.gridColor) &&
        hexEq(p.text, s.textColor) &&
        (p.gradientTo ? s.backgroundGradient && hexEq(p.gradientTo, s.backgroundGradientTo) : !s.backgroundGradient),
    )?.id ?? CUSTOM_PRESET
  )
}

/** 预设展开成的字段 */
export function candlePresetFields(id: string): Partial<ChartAppearanceSettings> | null {
  const p = CANDLE_PRESETS.find((x) => x.id === id)
  return p ? { candlePreset: p.id, candleUp: p.up, candleDown: p.down, wickUp: '', wickDown: '', borderUp: '', borderDown: '' } : null
}

export function backgroundPresetFields(id: string): Partial<ChartAppearanceSettings> | null {
  const p = BACKGROUND_PRESETS.find((x) => x.id === id)
  return p
    ? {
        backgroundPreset: p.id,
        backgroundMode: p.mode,
        backgroundColor: p.bg,
        backgroundGradient: p.gradientTo !== undefined,
        backgroundGradientTo: p.gradientTo ?? p.bg,
        gridColor: p.grid,
        textColor: p.text,
      }
    : null
}

const CANDLE_COLOR_KEYS = ['candleUp', 'candleDown', 'wickUp', 'wickDown', 'borderUp', 'borderDown'] as const
const BACKGROUND_KEYS = ['backgroundColor', 'backgroundGradient', 'backgroundGradientTo', 'gridColor', 'textColor'] as const

/**
 * 对话框的一次改动 → 新设置：选预设展开成具体色（wick / border 回"跟随"）；直接改色则预设跟着落到匹配项或 Custom；
 * Background Mode 切换选该模式第一套预设；Quick Size 一键设三档字号。结果再过一遍 normalize（钳区间 / 非法值回默认）。
 */
export function patchChartAppearance(cur: ChartAppearanceSettings, patch: ChartAppearancePatch): ChartAppearanceSettings {
  let next: ChartAppearanceSettings = { ...cur }
  const { quickSize, ...rest } = patch
  if (typeof rest.candlePreset === 'string' && rest.candlePreset !== CUSTOM_PRESET) {
    const fields = candlePresetFields(rest.candlePreset)
    if (fields) next = { ...next, ...fields }
    delete rest.candlePreset
  }
  if (typeof rest.backgroundPreset === 'string' && rest.backgroundPreset !== CUSTOM_PRESET) {
    const fields = backgroundPresetFields(rest.backgroundPreset)
    if (fields) next = { ...next, ...fields }
    delete rest.backgroundPreset
  } else if (rest.backgroundMode !== undefined && rest.backgroundMode !== cur.backgroundMode) {
    const first = BACKGROUND_PRESETS.find((p) => p.mode === rest.backgroundMode)
    if (first) next = { ...next, ...backgroundPresetFields(first.id) }
  }
  next = { ...next, ...(rest as Partial<ChartAppearanceSettings>) }
  if (quickSize && quickSize in QUICK_SIZES) {
    const n = QUICK_SIZES[quickSize]
    next = { ...next, fontGeneral: n, fontLegend: n, fontAxis: n - 1 }
  }
  if (CANDLE_COLOR_KEYS.some((k) => k in rest)) next.candlePreset = candlePresetOf(next.candleUp, next.candleDown)
  if (BACKGROUND_KEYS.some((k) => k in rest)) next.backgroundPreset = backgroundPresetOf(next)
  return normalizeChartAppearance(next)
}

/** 当前三档字号对应的 Quick Size（不匹配任何档 → null） */
export function quickSizeOf(s: Pick<ChartAppearanceSettings, 'fontGeneral' | 'fontLegend' | 'fontAxis'>): QuickSize | null {
  for (const k of Object.keys(QUICK_SIZES) as QuickSize[]) {
    const n = QUICK_SIZES[k]
    if (s.fontGeneral === n && s.fontLegend === n && s.fontAxis === n - 1) return k
  }
  return null
}

/* ---------- 校验 ---------- */

const clampInt = (v: unknown, lo: number, hi: number, dflt: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt
const bool = (v: unknown, dflt: boolean) => (typeof v === 'boolean' ? v : dflt)
const hex = (v: unknown, dflt: string) => (isHexColor(v) ? v : dflt)
const hexOrEmpty = (v: unknown, dflt: string) => (v === '' || isHexColor(v) ? (v as string) : dflt)
const oneOf = <T extends string>(v: unknown, list: readonly T[], dflt: T): T => (list.includes(v as T) ? (v as T) : dflt)

/** 任意落盘 / 外部输入 → 合法设置：缺字段 / 非法类型 / 越界回默认（数值钳区间），预设 id 按实际色重算 */
export function normalizeChartAppearance(raw: unknown): ChartAppearanceSettings {
  const d = defaultChartAppearance()
  if (!raw || typeof raw !== 'object') return d
  const c = raw as Record<string, unknown>
  const s: ChartAppearanceSettings = {
    candlePreset: d.candlePreset,
    candleUp: hex(c.candleUp, d.candleUp),
    candleDown: hex(c.candleDown, d.candleDown),
    wickUp: hexOrEmpty(c.wickUp, ''),
    wickDown: hexOrEmpty(c.wickDown, ''),
    borderUp: hexOrEmpty(c.borderUp, ''),
    borderDown: hexOrEmpty(c.borderDown, ''),
    candleColorMode: oneOf(c.candleColorMode, CANDLE_COLOR_MODES, d.candleColorMode),
    backgroundMode: oneOf(c.backgroundMode, BACKGROUND_MODES, d.backgroundMode),
    backgroundPreset: d.backgroundPreset,
    backgroundColor: hex(c.backgroundColor, d.backgroundColor),
    backgroundGradient: bool(c.backgroundGradient, d.backgroundGradient),
    backgroundGradientTo: hex(c.backgroundGradientTo, d.backgroundGradientTo),
    gridColor: hex(c.gridColor, d.gridColor),
    gridHVisible: bool(c.gridHVisible, d.gridHVisible),
    gridVVisible: bool(c.gridVVisible, d.gridVVisible),
    watermarkEnabled: bool(c.watermarkEnabled, d.watermarkEnabled),
    watermarkOpacity: clampInt(c.watermarkOpacity, WATERMARK_OPACITY_RANGE[0], WATERMARK_OPACITY_RANGE[1], d.watermarkOpacity),
    watermarkSize: clampInt(c.watermarkSize, WATERMARK_SIZE_RANGE[0], WATERMARK_SIZE_RANGE[1], d.watermarkSize),
    fontGeneral: clampInt(c.fontGeneral, FONT_SIZE_RANGE[0], FONT_SIZE_RANGE[1], d.fontGeneral),
    fontLegend: clampInt(c.fontLegend, FONT_SIZE_RANGE[0], FONT_SIZE_RANGE[1], d.fontLegend),
    fontAxis: clampInt(c.fontAxis, FONT_SIZE_RANGE[0], FONT_SIZE_RANGE[1], d.fontAxis),
    textColor: hex(c.textColor, d.textColor),
    crosshairColor: hex(c.crosshairColor, d.crosshairColor),
    crosshairStyle: oneOf(c.crosshairStyle, CROSSHAIR_STYLES, d.crosshairStyle),
    crosshairWidth: clampInt(c.crosshairWidth, CROSSHAIR_WIDTH_RANGE[0], CROSSHAIR_WIDTH_RANGE[1], d.crosshairWidth),
    crosshairMagnet: oneOf(c.crosshairMagnet, CROSSHAIR_MAGNETS, d.crosshairMagnet),
    timeZone: typeof c.timeZone === 'string' && isValidTimeZone(c.timeZone) ? c.timeZone : d.timeZone,
    lastPriceLineEnabled: bool(c.lastPriceLineEnabled, d.lastPriceLineEnabled),
    lastPriceLineWidth: clampInt(c.lastPriceLineWidth, LINE_WIDTH_RANGE[0], LINE_WIDTH_RANGE[1], d.lastPriceLineWidth),
    lastPriceLineDash: clampInt(c.lastPriceLineDash, DASH_RANGE[0], DASH_RANGE[1], d.lastPriceLineDash),
    lastPriceLineGap: clampInt(c.lastPriceLineGap, DASH_RANGE[0], DASH_RANGE[1], d.lastPriceLineGap),
    lastPriceLineColor: oneOf(c.lastPriceLineColor, LAST_PRICE_COLORS, d.lastPriceLineColor),
    sessionHigh: bool(c.sessionHigh, d.sessionHigh),
    sessionLow: bool(c.sessionLow, d.sessionLow),
    prevDayClose: bool(c.prevDayClose, d.prevDayClose),
    positionsShow: bool(c.positionsShow, d.positionsShow),
    positionsShowPnl: bool(c.positionsShowPnl, d.positionsShowPnl),
    positionsShowOrders: bool(c.positionsShowOrders, d.positionsShowOrders),
    positionLongColor: hex(c.positionLongColor, d.positionLongColor),
    positionShortColor: hex(c.positionShortColor, d.positionShortColor),
  }
  s.candlePreset = candlePresetOf(s.candleUp, s.candleDown)
  s.backgroundPreset = backgroundPresetOf(s)
  return s
}

/* ---------- localStorage ---------- */

export type MinimalStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem?(key: string): void }

/** 读 `chart_appearance_settings`：缺失 / 损坏 / 非法字段一律回默认（宿主永远拿到合法值） */
export function readChartAppearance(storage: MinimalStorage | null | undefined): ChartAppearanceSettings {
  if (!storage) return defaultChartAppearance()
  try {
    const raw = storage.getItem(CHART_APPEARANCE_STORAGE_KEY)
    if (!raw) return defaultChartAppearance()
    return normalizeChartAppearance(JSON.parse(raw))
  } catch {
    return defaultChartAppearance()
  }
}

/** 写 `chart_appearance_settings`；配额 / 隐私模式异常静默忽略（持久化是增强不是必需） */
export function writeChartAppearance(storage: MinimalStorage | null | undefined, s: ChartAppearanceSettings): void {
  if (!storage) return
  try {
    storage.setItem(CHART_APPEARANCE_STORAGE_KEY, JSON.stringify(s))
  } catch {
    // ignore
  }
}

/* ---------- 订阅式 store（所有 OFC 面板共用一份；useSyncExternalStore 友好） ---------- */

const listeners = new Set<() => void>()
let cached: ChartAppearanceSettings | null = null
let storageListening = false

function browserStorage(): MinimalStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

function emit() {
  for (const l of [...listeners]) l()
}

/** 当前生效设置（首次访问懒读 localStorage；SSR / 无 storage 时为默认）。引用稳定：未改动时返回同一对象 */
export function getChartAppearance(): ChartAppearanceSettings {
  if (!cached) cached = readChartAppearance(browserStorage())
  return cached
}

/** 整份替换（先 normalize）并落盘、通知订阅者 */
export function setChartAppearance(next: ChartAppearanceSettings): ChartAppearanceSettings {
  cached = normalizeChartAppearance(next)
  writeChartAppearance(browserStorage(), cached)
  emit()
  return cached
}

/** 对话框改动入口：patchChartAppearance 语义（预设展开 / Quick Size / Custom 判定） */
export function updateChartAppearance(patch: ChartAppearancePatch): ChartAppearanceSettings {
  return setChartAppearance(patchChartAppearance(getChartAppearance(), patch))
}

/** Reset：回 RENDERING-SPEC §2 主题默认 */
export function resetChartAppearance(): ChartAppearanceSettings {
  return setChartAppearance(defaultChartAppearance())
}

/** 订阅（含跨标签页 storage 事件）；返回退订 */
export function subscribeChartAppearance(listener: () => void): () => void {
  listeners.add(listener)
  if (!storageListening && typeof window !== 'undefined') {
    storageListening = true
    window.addEventListener('storage', (e) => {
      if (e.key !== CHART_APPEARANCE_STORAGE_KEY) return
      cached = readChartAppearance(browserStorage())
      emit()
    })
  }
  return () => {
    listeners.delete(listener)
  }
}

/** 测试 / 热重载用：丢掉缓存（下次 get 重新读 storage） */
export function __resetChartAppearanceCache(): void {
  cached = null
}

/* ---------- 映射到引擎 ---------- */

/** 设置 → setTheme 补丁（up / down / bg / grid / text / crosshair / wick · border 分调） */
export function chartAppearanceTheme(s: ChartAppearanceSettings): Partial<EngineTheme> {
  return {
    up: s.candleUp,
    down: s.candleDown,
    bg: s.backgroundColor,
    grid: s.gridColor,
    text: s.textColor,
    crosshair: s.crosshairColor,
    wickUp: s.wickUp,
    wickDown: s.wickDown,
    borderUp: s.borderUp,
    borderDown: s.borderDown,
  }
}

/** 设置 → setOptions 补丁；watermarkText 由宿主给 `SYMBOL · TF` */
export function chartAppearanceOptions(s: ChartAppearanceSettings, watermarkText: string): Partial<EngineOptions> {
  return {
    gridHVisible: s.gridHVisible,
    gridVVisible: s.gridVVisible,
    crosshairStyle: s.crosshairStyle,
    crosshairWidth: s.crosshairWidth,
    crosshairMagnet: s.crosshairMagnet,
    lastPriceLine: { enabled: s.lastPriceLineEnabled, width: s.lastPriceLineWidth, dashLen: s.lastPriceLineDash, gapLen: s.lastPriceLineGap, color: s.lastPriceLineColor },
    fontSizes: { general: s.fontGeneral, legend: s.fontLegend, axis: s.fontAxis },
    watermark: { enabled: s.watermarkEnabled, text: watermarkText, opacity: s.watermarkOpacity, size: s.watermarkSize },
    sessionLevels: { high: s.sessionHigh, low: s.sessionLow, prevClose: s.prevDayClose },
    candleColorMode: s.candleColorMode,
    bgGradient: s.backgroundGradient ? { from: s.backgroundColor, to: s.backgroundGradientTo } : null,
    timeZone: s.timeZone,
  }
}

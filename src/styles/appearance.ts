// SPDX-License-Identifier: AGPL-3.0-only
import { toHexColor } from './css-color'
import {
  decodeCustomColors,
  decodePreset,
  DEFAULT_CUSTOM_COLORS,
  inkOn,
  PRESET_COLORS,
  sameColors,
  TRADE_COLOR_KEYS,
  type TradeColors,
  type TradePreset,
} from './trade-colors'
import { useSyncExternalStore } from 'react'

// 外观：主题、涨跌颜色与「减少透明度」。主题只换根节点上的 data-theme，颜色、圆角、玻璃都是 CSS 变量（@katana-ui/tokens 的 tokens.json 生成的 tokens.css），
// 组件、画布的元素都不重建。画在画布上的面板读不到变量的变化，订阅 useThemeRevision()，变了再读一遍、applyOptions / 重发画法参数。
// 出处（2026-10-17 读取）：Apple「Adopting Liquid Glass」说「减少透明度」「增强对比」下玻璃要退化
// https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass ；
// 浏览器的 prefers-reduced-transparency 是 CSS Media Queries Level 5 的媒体特性，跟系统的「降低透明度」，所以我们两处都认：系统的或设置里的开关，任一开着就实色。
// 用户 2026-10-17 定的：冷灰中性暗色，结合 Apple 新设计标准；默认主题 2026-11-11 用户定为 Graphite。

// Paper 是浅色（纸面暖白，LCD 窗仍是深色岛；#2734，复盘吧 Z18 的白色看盘模板）：样式层跟 Graphite 共用（graphite.css），只换颜色。
// KatanaUI 的 tokens 里还有 Midnight、Dim、High contrast、Crimson，应用里没走查过，先不开放。
export const THEMES = [
  ['console', 'Console'],
  ['graphite', 'Graphite'],
  ['paper', 'Paper'],
] as const satisfies readonly (readonly [string, string])[]
export type Theme = (typeof THEMES)[number][0]
// 默认主题是 Graphite（#1775，用户 2026-11-11：「不要现在黄色」「石墨没问题」）；Console 留着，设置里能切回去。
export const DEFAULT_THEME: Theme = 'graphite'

export const isTheme = (value: unknown): value is Theme => THEMES.some(([id]) => id === value)

// 涨跌颜色（#456、#3124、决策记录 0019）：一个全局设置，不按工作区分。intl 是绿涨红跌，cn 是红涨绿跌，
// auto（默认，用户没选过）是跟着市场的习惯：A 股看板红涨绿跌，别的都是绿涨红跌。
// 换的是 data-updown：tokens.css 在 cn 下把 --pnl-up/--pnl-down 和它们的派生色（面积版、发散色阶）互换，写在根节点上管整个界面，
// 写在一块元素上只管那一块；读这些 token 的 CSS 和画布面板跟着走，表示错误、危险的 --signal-red 不动。
export const UPDOWNS = ['auto', 'intl', 'cn'] as const
export type UpDown = (typeof UPDOWNS)[number]
export const DEFAULT_UPDOWN: UpDown = 'auto'
/** A 股看板那一块要写的 data-updown：没选过才写红涨绿跌，选过的用根节点上的，不写。 */
export const ashareUpDown = (updown: UpDown): 'cn' | undefined => (updown === 'auto' ? 'cn' : undefined)

export const isUpDown = (value: unknown): value is UpDown => UPDOWNS.some((id) => id === value)

/** 外观偏好：跟账户走（个人偏好），所有工作区和标签页共用。 */
export type Appearance = {
  theme: Theme
  updownChoice: UpDown
  /** 配色预设（trade-colors.ts）；null 跟主题走。 */
  tradeColors: TradePreset
  customColors: TradeColors
  reduceTransparency: boolean
  /** 扩展包登记的配色（#2058）：`<包 id>/<配色 id>`；null 是没用。包卸载了、配色不在了就不套，界面回主题本身的颜色。 */
  palette: string | null
} & Rendering

/** 「设置 › 渲染」的三项：帧率上限（0 是跟随屏幕）、全部文字的缩放、画布文字对不对齐整像素。 */
export type Rendering = { frameCap: number; textScale: number; snapText: boolean }
export const FRAME_CAPS = [0, 240, 120, 60] as const
export const TEXT_SCALES = [0.9, 1, 1.1, 1.25] as const
export const DEFAULT_RENDERING: Rendering = { frameCap: 0, textScale: 1, snapText: true }
const oneOf = (list: readonly number[], value: unknown, fallback: number) =>
  typeof value === 'number' && list.includes(value) ? value : fallback

const PALETTE_KEY = /^[a-z][a-z0-9-]{1,63}\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const DEFAULT_APPEARANCE: Appearance = {
  theme: DEFAULT_THEME,
  updownChoice: DEFAULT_UPDOWN,
  tradeColors: null,
  customColors: DEFAULT_CUSTOM_COLORS,
  reduceTransparency: false,
  palette: null,
  ...DEFAULT_RENDERING,
}

/** 从存储读回来的外观：不认识的主题、涨跌约定用默认的，开关只认 true。 */
export function decodeAppearance(value: unknown): Appearance {
  const raw = (value ?? {}) as Partial<Appearance> & { updown?: unknown }
  return {
    theme: isTheme(raw.theme) ? raw.theme : DEFAULT_THEME,
    // 键名从 updown 换成 updownChoice：以前不管选没选过都存 intl，分不出来。那时存的 cn 一定是选的，intl 当没选过。
    updownChoice: isUpDown(raw.updownChoice) ? raw.updownChoice : raw.updown === 'cn' ? 'cn' : DEFAULT_UPDOWN,
    tradeColors: decodePreset(raw.tradeColors),
    customColors: decodeCustomColors(raw.customColors),
    reduceTransparency: raw.reduceTransparency === true,
    palette: typeof raw.palette === 'string' && PALETTE_KEY.test(raw.palette) ? raw.palette : null,
    frameCap: oneOf(FRAME_CAPS, raw.frameCap, DEFAULT_RENDERING.frameCap),
    textScale: oneOf(TEXT_SCALES, raw.textScale, DEFAULT_RENDERING.textScale),
    snapText: raw.snapText !== false,
  }
}

export const sameAppearance = (a: Appearance, b: Appearance) =>
  a.theme === b.theme &&
  a.updownChoice === b.updownChoice &&
  a.tradeColors === b.tradeColors &&
  sameColors(a.customColors, b.customColors) &&
  a.reduceTransparency === b.reduceTransparency &&
  a.palette === b.palette &&
  a.frameCap === b.frameCap &&
  a.textScale === b.textScale &&
  a.snapText === b.snapText

let revision = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 正在用的渲染设置：画图表、量字号的地方读它（变了跟主题一样经 useThemeRevision 通知）。 */
export const currentRendering = (): Rendering => last?.appearance ?? DEFAULT_RENDERING
export const subscribeAppearance = (listener: () => void) => subscribe(listener)

/** 主题、涨跌颜色或透明度变过几次：读 CSS 变量画画的组件把它放进依赖，变了就重读。 */
export const useThemeRevision = (): number =>
  useSyncExternalStore(
    subscribe,
    () => revision,
    () => 0,
  )

/**
 * 套到根节点：data-theme 是主题；data-updown 是涨跌颜色（intl / cn，没选过是 intl）；data-transparency="reduced" 让玻璃变实色（tokens.json 里各 token 的 reduced 值）。
 * 系统要求减少透明度（osReduces）或设置里开了，都算。套完通知订阅了 useThemeRevision 的组件。
 */
export function applyAppearance(root: HTMLElement, appearance: Appearance, osReduces: boolean): void {
  last = { root, appearance, osReduces }
  root.dataset.theme = appearance.theme
  applyPalette(root, appearance.palette)
  root.dataset.updown = appearance.updownChoice === 'cn' ? 'cn' : 'intl'
  applyTradeColors(root, appearance)
  // tokens.css 的每一档字号都乘这个变量（KatanaUI 的 textScale）。
  if (appearance.textScale === 1) root.style.removeProperty('--k-text-scale')
  else root.style.setProperty('--k-text-scale', String(appearance.textScale))
  if (appearance.reduceTransparency || osReduces) root.dataset.transparency = 'reduced'
  else delete root.dataset.transparency
  // 浏览器标签栏、PWA 外框的颜色跟着地面色走；桌面壳里系统画的标题栏跟着主题的深浅（color-scheme：主题或扩展配色定的）走（#2734）。
  const computed = getComputedStyle(root)
  // 按钮字色看底色定（读的是算出来的 --bid / --ask，主题、扩展配色、自定义都算进去）。
  for (const [token, ink] of [
    ['--bid', '--kc-on-bid'],
    ['--ask', '--kc-on-ask'],
  ] as const) {
    const color = computed.getPropertyValue(token).trim()
    const hex = color === '' ? null : toHexColor(root.ownerDocument, color, '#000000')
    if (hex) root.style.setProperty(ink, inkOn(hex))
  }
  const ground = computed.getPropertyValue('--kc-surface').trim()
  const meta = root.ownerDocument.querySelector('meta[name="theme-color"]')
  if (ground && meta) meta.setAttribute('content', ground)
  const scheme = computed.colorScheme === 'light' ? 'light' : 'dark'
  // 外壳只收 #rrggbb；换算不出（不是颜色）的原样发，由外壳那边的校验拒掉。
  root.ownerDocument.defaultView?.katanaDesktop?.setAppearance({
    scheme,
    background: toHexColor(root.ownerDocument, ground, scheme === 'light' ? '#ffffff' : '#000000') ?? ground,
  })
  revision += 1
  for (const listener of listeners) listener()
}

function applyTradeColors(root: HTMLElement, { tradeColors, customColors }: Appearance): void {
  const colors: Partial<TradeColors> =
    tradeColors === null ? {} : tradeColors === 'custom' ? customColors : PRESET_COLORS[tradeColors]
  const names = { up: '--kc-up', down: '--kc-down', buy: '--kc-buy', sell: '--kc-sell' } as const
  for (const key of TRADE_COLOR_KEYS) {
    const color = colors[key]
    if (color) root.style.setProperty(names[key], color)
    else root.style.removeProperty(names[key])
  }
  if (tradeColors === null) delete root.dataset.colors
  else root.dataset.colors = tradeColors
}

// 扩展包登记的配色（#2058，决策记录 0055）：一套 token（名字→颜色），盖在当前主题上：每个 token 写成根节点上的 CSS 变量（--<名字>），
// 所以读变量的 CSS 与画布面板都跟着换；不带 CSS 文本，值在服务端装载时已查过不含 url(、@import、分号与花括号（packs/categories/palettes.ts）。
export type PackPalette = {
  key: string
  name: string
  pack: string
  mode: 'dark' | 'light'
  tokens: Readonly<Record<string, string>>
}
let palettes: ReadonlyMap<string, PackPalette> = new Map()
let written: string[] = []
let last: { root: HTMLElement; appearance: Appearance; osReduces: boolean } | null = null

export const packPalettes = (): readonly PackPalette[] => [...palettes.values()]

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const KEYWORD = /^[a-z]{3,30}$/i
const COLOR_FUNCTION = /^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(\s*[0-9a-z.%+\-\s,/]*\)$/i
/** 颜色白名单（跟服务端 packs/categories/palettes.ts 同一份判断）：写不出 image-set(、url(、var()，配色取不了外部资源（0037，#2087 审阅 1）。 */
export const isSafeColor = (value: string): boolean =>
  HEX.test(value) || KEYWORD.test(value) || (COLOR_FUNCTION.test(value) && value.length <= 80)
const SAFE_TOKEN_NAME = /^[a-z][a-z0-9-]*$/

function applyPalette(root: HTMLElement, key: string | null): void {
  for (const name of written) root.style.removeProperty(name)
  written = []
  root.style.removeProperty('color-scheme')
  const palette = key === null ? undefined : palettes.get(key)
  if (!palette) return
  for (const [name, value] of Object.entries(palette.tokens)) {
    if (!SAFE_TOKEN_NAME.test(name) || !isSafeColor(value)) continue
    root.style.setProperty(`--${name}`, value)
    written.push(`--${name}`)
  }
  root.style.colorScheme = palette.mode
}

/** 换扩展登记的配色清单（装、卸载、热重载时）；正在用的那套没了就自然不套。套完通知读变量画画的组件重读。 */
export function setPackPalettes(next: readonly PackPalette[]): void {
  palettes = new Map(next.map((palette) => [palette.key, palette]))
  if (last) applyAppearance(last.root, last.appearance, last.osReduces)
}

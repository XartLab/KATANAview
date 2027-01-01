// SPDX-License-Identifier: AGPL-3.0-only
// 配色（决策记录 2027-01-02）：四套预设加自定义，照 TradingView「涨跌、买卖颜色都能改」。涨跌色与买卖色分开，默认买=涨、卖=跌。
// 只往根节点写 --kc-up / --kc-down / --kc-buy / --kc-sell，谁读哪个 token 在 trade-colors.css 一处。

export type TradeColors = { up: string; down: string; buy: string; sell: string }
export const TRADE_COLOR_KEYS = ['up', 'down', 'buy', 'sell'] as const

/** null 是跟主题走（没选过）。红涨绿跌是 TradingView 这套加 updownChoice = 'cn'。 */
export const TRADE_PRESETS = ['tradingview', 'atas', 'custom'] as const
export type TradePreset = (typeof TRADE_PRESETS)[number] | null

/** 预设只定涨跌两色（买卖跟着涨跌）。ATAS：浅钢蓝买、绯红卖（照 ATAS X 桌面版的观感取色）。 */
export const PRESET_COLORS = {
  tradingview: { up: '#089981', down: '#f23645' },
  atas: { up: '#5b9bd5', down: '#e0445a' },
} as const

export const DEFAULT_CUSTOM_COLORS: TradeColors = { up: '#089981', down: '#f23645', buy: '#089981', sell: '#f23645' }

const HEX6 = /^#[0-9a-f]{6}$/i

export const decodePreset = (value: unknown): TradePreset => TRADE_PRESETS.find((id) => id === value) ?? null

export function decodeCustomColors(value: unknown): TradeColors {
  const raw = (value ?? {}) as Partial<Record<keyof TradeColors, unknown>>
  const one = (key: keyof TradeColors) => {
    const color = raw[key]
    return typeof color === 'string' && HEX6.test(color) ? color.toLowerCase() : DEFAULT_CUSTOM_COLORS[key]
  }
  return { up: one('up'), down: one('down'), buy: one('buy'), sell: one('sell') }
}

export const sameColors = (a: TradeColors, b: TradeColors) => TRADE_COLOR_KEYS.every((key) => a[key] === b[key])

/** 界面上选哪一套。 */
export type SchemeId = 'tradingview' | 'atas' | 'cn' | 'custom'
export const SCHEME_IDS: readonly SchemeId[] = ['tradingview', 'atas', 'cn', 'custom']

type Choice = { updownChoice: 'auto' | 'intl' | 'cn'; tradeColors: TradePreset }

export const schemeOf = ({ updownChoice, tradeColors }: Choice): SchemeId =>
  tradeColors === 'custom' || tradeColors === 'atas' ? tradeColors : updownChoice === 'cn' ? 'cn' : 'tradingview'

export const schemeChoice = (scheme: SchemeId): Choice => ({
  updownChoice: scheme === 'cn' ? 'cn' : 'intl',
  tradeColors: scheme === 'cn' ? 'tradingview' : scheme,
})

/** 一套方案画出来的四个颜色（预览用）：按界面上「涨、跌、买、卖」的意思给，红涨绿跌已经换过来。 */
export function schemeColors(scheme: SchemeId, custom: TradeColors): TradeColors {
  if (scheme === 'custom') return custom
  const { up, down } = PRESET_COLORS[scheme === 'cn' ? 'tradingview' : scheme]
  return scheme === 'cn' ? { up: down, down: up, buy: down, sell: up } : { up, down, buy: up, sell: down }
}

const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => channel(Number.parseInt(hex.slice(at, at + 2), 16) / 255))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
export const contrast = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high! + 0.05) / (low! + 0.05)
}

/** 按钮底色上的字：白字对比度够（3:1，按钮字是大号半粗）就用白，不够换黑。 */
export const inkOn = (background: string): '#ffffff' | '#000000' =>
  contrast(background, '#ffffff') >= 3 ? '#ffffff' : '#000000'

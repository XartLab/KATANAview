// SPDX-License-Identifier: AGPL-3.0-only
// 分析组件里数字的写法。比例一律是小数（平台函数的约定），按「百分比」显示时才乘 100。
// 没有值（还没到、算不出来）写「—」，不写 0。

export const VALUE_FORMATS = ['price', 'percent', 'number', 'compact'] as const
export type ValueFormat = (typeof VALUE_FORMATS)[number]

export type Formatted = { text: string; tone?: 'up' | 'down' }

const DASH = '—'
const MINUS = '−'

const signed = (value: number, body: string): string => (value > 0 ? `+${body}` : value < 0 ? `${MINUS}${body}` : body)
const toneOf = (value: number): Formatted['tone'] => (value > 0 ? 'up' : value < 0 ? 'down' : undefined)

/** 价格不知道精度：照大小给位数（≥ 1000 两位，≥ 1 四位，更小的留 6 位有效数字），给了 digits 就用它。 */
function price(value: number, digits?: number): string {
  if (digits !== undefined)
    return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const size = Math.abs(value)
  if (size >= 1000) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (size >= 1) return value.toLocaleString('en-US', { maximumFractionDigits: 4 })
  return value.toLocaleString('en-US', { maximumSignificantDigits: 6 })
}

function compact(value: number): string {
  const size = Math.abs(value)
  const [scaled, suffix] =
    size >= 1e9 ? [size / 1e9, 'B'] : size >= 1e6 ? [size / 1e6, 'M'] : size >= 1e3 ? [size / 1e3, 'K'] : [size, '']
  return `${value < 0 ? MINUS : ''}${scaled.toFixed(suffix ? 1 : 2)}${suffix}`
}

/** tone：百分比默认按正负上色（涨绿跌红）；signed 让别的格式也带正负号与颜色。 */
export function formatValue(
  value: unknown,
  format: ValueFormat = 'number',
  { digits, signed: withSign }: { digits?: number; signed?: boolean } = {},
): Formatted {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { text: DASH }
  const sign = withSign ?? format === 'percent'
  const size = Math.abs(value)
  const body =
    format === 'percent'
      ? `${(size * 100).toFixed(digits ?? 2)}%`
      : format === 'price'
        ? price(size, digits)
        : format === 'compact'
          ? compact(size)
          : size.toFixed(digits ?? 2)
  if (sign) return { text: signed(value, body), tone: toneOf(value) }
  return { text: value < 0 ? `${MINUS}${body}` : body }
}

/** 当文字写：字符串原样，数与布尔转成字，对象写成 JSON（不出现 [object Object]），没有值是空串。 */
export function plainText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  return JSON.stringify(value) ?? ''
}

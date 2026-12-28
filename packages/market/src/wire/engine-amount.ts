// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'

// 实例上限（单笔名义、持仓名义、回撤线）的金额写法与十进制算术：这些上限存和守都在引擎（engine.ts 的 instance.limits），面板只填和显示。

const DECIMAL = /^(0|[1-9]\d{0,17})(\.\d{1,18})?$/

/** 正的十进制字符串（同台账：金额与数量都是字符串，不经浮点）。 */
export const engineAmountSchema = z
  .string()
  .regex(DECIMAL, 'must be a decimal number')
  .refine((text) => /[1-9]/.test(text), 'must be greater than 0')

// ---- 十进制算术（BigInt 放大，不经浮点；桥上的数是 Nautilus 写的十进制，形如 -12.30） ----

const places = (text: string) => (text.includes('.') ? text.length - text.indexOf('.') - 1 : 0)

function scaled(text: string, scale: number): bigint {
  const negative = text.startsWith('-')
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.')
  const digits = BigInt(`${whole}${fraction.padEnd(scale, '0')}`)
  return negative ? -digits : digits
}

function written(value: bigint, scale: number): string {
  const sign = value < 0n ? '-' : ''
  const digits = (value < 0n ? -value : value).toString().padStart(scale + 1, '0')
  if (scale === 0) return `${sign}${digits}`
  const fraction = digits.slice(-scale).replace(/0+$/, '')
  return `${sign}${digits.slice(0, -scale)}${fraction ? `.${fraction}` : ''}`
}

/** 十进制字符串比较：-1、0、1。读不出的（不是十进制）当 0。 */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  if (!/^-?\d+(\.\d+)?$/.test(a) || !/^-?\d+(\.\d+)?$/.test(b)) return 0
  const scale = Math.max(places(a), places(b))
  const diff = scaled(a, scale) - scaled(b, scale)
  return diff < 0n ? -1 : diff > 0n ? 1 : 0
}

function combine(a: string, b: string, sign: 1n | -1n): string {
  const scale = Math.max(places(a), places(b))
  return written(scaled(a, scale) + sign * scaled(b, scale), scale)
}
export const addDecimal = (a: string, b: string): string => combine(a, b, 1n)
export const subtractDecimal = (a: string, b: string): string => combine(a, b, -1n)

export const multiplyDecimal = (a: string, b: string): string =>
  written(scaled(a, places(a)) * scaled(b, places(b)), places(a) + places(b))

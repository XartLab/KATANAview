// SPDX-License-Identifier: AGPL-3.0-only
// 到期盈亏用的精确有理数（#2457 审查）：输入按最短十进制写法（String(x)）读成 BigInt 分数，加减乘除都不舍入，
// 只在交出结果时转回 number。0.15 − 0.05 与 100.1 − 100 因此相等，2^49 对 2^49 + 1 张净剩正好一张。

/** 分数 num / den，den 恒为正，已约分。 */
export type Exact = { num: bigint; den: bigint }

function reduced(num: bigint, den: bigint): Exact {
  if (den < 0n) [num, den] = [-num, -den]
  let [a, b] = [num < 0n ? -num : num, den]
  while (b !== 0n) [a, b] = [b, a % b]
  return { num: num / a, den: den / a }
}

/** 有限数按它的最短十进制写法读成精确值；调用方保证有限。 */
export function exact(value: number): Exact {
  const [mantissa = '', exponent = '0'] = String(value).split('e')
  const [whole = '', fraction = ''] = mantissa.split('.')
  const digits = BigInt(whole + fraction)
  const power = Number(exponent) - fraction.length
  return power >= 0 ? reduced(digits * 10n ** BigInt(power), 1n) : reduced(digits, 10n ** BigInt(-power))
}

export const add = (a: Exact, b: Exact): Exact => reduced(a.num * b.den + b.num * a.den, a.den * b.den)
export const sub = (a: Exact, b: Exact): Exact => reduced(a.num * b.den - b.num * a.den, a.den * b.den)
export const mul = (a: Exact, b: Exact): Exact => reduced(a.num * b.num, a.den * b.den)
/** 除数不能是 0。 */
export const div = (a: Exact, b: Exact): Exact => reduced(a.num * b.den, a.den * b.num)
export const sign = (a: Exact): -1 | 0 | 1 => (a.num > 0n ? 1 : a.num < 0n ? -1 : 0)

/** 转回 number 时保留的有效位数：double 只有 17 位，多留几位让最后一步舍入落对。 */
const DIGITS = 25

/** 超出 double 的范围给 ±Infinity。 */
export function toNumber({ num, den }: Exact): number {
  const shift = Math.max(0, DIGITS - (String(num < 0n ? -num : num).length - String(den).length))
  return Number(`${(num * 10n ** BigInt(shift)) / den}e-${shift}`)
}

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

const bits = (n: bigint) => n.toString(2).length

/**
 * 按精确余数舍入一次（四舍六入五取偶）。超出 double 的范围给 ±Infinity；
 * 分数不为零却下溢成 0 给 NaN，同样算超范围，不当成零。
 */
export function toNumber({ num, den }: Exact): number {
  if (num === 0n) return 0
  const size = num < 0n ? -num : num
  // |值| ÷ 2^power 的整数商与余数。
  const split = (power: number) => {
    const top = power < 0 ? size << BigInt(-power) : size
    const bottom = power > 0 ? den << BigInt(power) : den
    return { quotient: top / bottom, rest: top % bottom, bottom }
  }
  // 让整数商正好是 double 尾数的 53 位；次正规数的最低位固定在 2^-1074，位数更少。
  let power = bits(size) - bits(den) - 53
  if (split(power).quotient >= 1n << 53n) power += 1
  power = Math.max(power, -1074)
  let { quotient, rest, bottom } = split(power)
  if (2n * rest > bottom || (2n * rest === bottom && quotient % 2n === 1n)) quotient += 1n
  if (quotient === 0n) return Number.NaN
  return (num < 0n ? -1 : 1) * Number(quotient) * 2 ** power
}

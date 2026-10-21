// SPDX-License-Identifier: AGPL-3.0-only
import BigNumber from 'bignumber.js'

// 十进制数（决策记录 0014）：金额、价格、数量不用 JS 数字。用 bignumber.js 的独立实例，配置只写这一处、不动全局：
// 除法保留 18 位小数、四舍六入五成双（对汇总没有方向性偏差）。出处：bignumber.js 文档的 clone / DECIMAL_PLACES / ROUNDING_MODE，
// 2026-10-11 读自 npm 包里的 README 与类型定义。库里、CSV 里存的是 toFixed() 的规范化字符串。
export const D = BigNumber.clone({ DECIMAL_PLACES: 18, ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN, EXPONENTIAL_AT: 1e9 })
export type Dec = BigNumber

const PLAIN = /^-?\d+(\.\d+)?$/

/** 只认普通十进制写法（没有指数、千分位、空白）；其他一律 null。 */
export function parseDec(value: unknown): Dec | null {
  if (typeof value !== 'string' || !PLAIN.test(value)) return null
  return new D(value)
}

export const ZERO = new D(0)
export const dec = (value: string): Dec => new D(value)
export const canon = (value: Dec): string => value.toFixed()

/** 规范化：去前导 / 末尾多余的零；不是十进制写法返回 null。 */
export const normalize = (value: unknown): string | null => {
  const parsed = parseDec(value)
  return parsed ? canon(parsed) : null
}

/** x 是不是 step 的整数倍（step 为 0 不校验）。 */
export const isMultiple = (value: Dec, step: Dec): boolean => step.isZero() || value.mod(step).isZero()

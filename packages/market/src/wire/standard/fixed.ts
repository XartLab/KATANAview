// SPDX-License-Identifier: AGPL-3.0-only

// 数据接口标准 v1（决策记录 0044）的定点数与时间：价格、数量、比例都是整数，刻度 1e-9，用 bigint，不用 number。
// 刻度与「未定义」哨兵值照 DBN 规范（databento/dbn，Apache-2.0，2026-11-06 读自 rust/dbn/src/lib.rs）：
// FIXED_PRICE_SCALE = 1_000_000_000，UNDEF_PRICE = i64::MAX，UNDEF_TIMESTAMP = u64::MAX。只照规范，没有搬代码。
//
// 为什么是 bigint（算式见决策记录 0044）：1e-9 刻度的 i64 价格，number 只能精确到 2^53 ≈ 9.007e15，也就是价格最大 9,007,199.25；
// 币种计价的价格早就超了（BTC 对 IDR 约 1.6e9），UNDEF_PRICE 也装不下。bigint 与 i64 一一对应，没有取整，也不丢哨兵。

/** 定点刻度：1 个单位是 1e-9。价格、数量、比例（复权因子、每股送转）一律用它。 */
export const FIXED_SCALE = 1_000_000_000n
export const FIXED_DECIMALS = 9

export const INT64_MIN = -(2n ** 63n)
export const INT64_MAX = 2n ** 63n - 1n
export const UINT64_MAX = 2n ** 64n - 1n
export const UINT32_MAX = 2 ** 32 - 1

/** 价格「未定义」（DBN：i64::MAX）。盘口空档、没有的涨跌停价等用它，不用 0。 */
export const UNDEF_PRICE = 9223372036854775807n
/** 时间「未定义」（DBN：u64::MAX），如没有到期日的品种。 */
export const UNDEF_TIMESTAMP = 18446744073709551615n
/** 统计量「未定义」（DBN v3：i64::MAX）。 */
export const UNDEF_STAT_QUANTITY = 9223372036854775807n

const NS_PER_MS = 1_000_000n

/**
 * 十进制数换成定点整数：用 toFixed(9) 按十进制四舍五入，再去掉小数点，所以 0.1 + 0.2 得到 300000000n 而不是 300000001n。
 * 超过 1e21 的数 toFixed 会写成指数，这里直接拒绝；价格另外受 i64 范围约束（由 schema 校验）。
 */
export function toFixed(value: number): bigint {
  if (!Number.isFinite(value)) throw new RangeError(`不是有限的数：${value}`)
  if (Math.abs(value) >= 1e21) throw new RangeError(`太大，定点表示不了：${value}`)
  return BigInt(value.toFixed(FIXED_DECIMALS).replace('.', ''))
}

/** 定点整数换回 number：给图表与显示用，超过 2^53 时会丢低位，不能再拿它算账。 */
export function fromFixed(value: bigint): number {
  return Number(value) / 1e9
}

/** 毫秒（整数）换成纳秒。 */
export function msToNs(ms: number): bigint {
  if (!Number.isInteger(ms)) throw new RangeError(`毫秒要是整数：${ms}`)
  return BigInt(ms) * NS_PER_MS
}

/** 纳秒换成毫秒，向下取整（图表与旧接口的时间是毫秒）。 */
export function nsToMs(ns: bigint): number {
  return Number(ns / NS_PER_MS)
}

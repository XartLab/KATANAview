// SPDX-License-Identifier: AGPL-3.0-only

/**
 * 一个数实际写出来有几位小数（0.25 是 2、0.125 是 3、1 是 0），最多 8 位。主图按 K 线推断价格精度（model/bars.ts 的 inferPrecision）、
 * 指标按最小价位写价格都用它；放在 studies 里是因为指标只能依赖 model 的类型，model 可以用 studies。
 */
export function decimalPlaces(value: number): number {
  for (let places = 0; places < 8; places++)
    if (Math.abs(Math.round(value * 10 ** places) - value * 10 ** places) < 1e-7) return places
  return 8
}

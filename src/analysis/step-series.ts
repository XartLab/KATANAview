// SPDX-License-Identifier: AGPL-3.0-only
// 台阶线（#2666，竞价走势）：一格一个值（如 09:15–09:25 每分钟一份竞价快照），值在这一格里不变，下一格跳到新值；缺的格断开，不插值。
// KatanaUI 的 Sparkline 只画折线（linear、monotone），这里把每个值拆成格头与格尾两个点（时间是格的下标换成毫秒），
// 交给它按时间摆：格内一段平线、相邻两格之间一条竖线；null 两个点都是 null，线在那里断开（Sparkline 的 gaps 默认 break）。

const SLOT = 60_000

/** 一串台阶的值（JSON 文字，数组里是数或 null）；不是这样的写法给空数组。 */
export function parseSteps(value: unknown): (number | null)[] {
  if (typeof value !== 'string' || value === '') return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) &&
      parsed.every((item) => item === null || (typeof item === 'number' && Number.isFinite(item)))
      ? (parsed as (number | null)[])
      : []
  } catch {
    return []
  }
}

/**
 * 台阶 → Sparkline 的 values 与 times：第 i 格画成 (i 格头, v) 与 (i+1 格头 − 1 毫秒, v) 两个点；domain 是整串的时段。
 * 时间是格的下标乘一分钟（不是真的时刻），格名由调用方按下标写（slotOf）。
 */
export function stepSeries(steps: readonly (number | null)[]): {
  values: (number | null)[]
  times: number[]
  domain: [number, number]
} {
  const values: (number | null)[] = []
  const times: number[] = []
  steps.forEach((value, index) => {
    values.push(value, value)
    times.push(index * SLOT, (index + 1) * SLOT - 1)
  })
  return { values, times, domain: [0, Math.max(1, steps.length) * SLOT] }
}

/** stepSeries 的时间 → 第几格。 */
export const slotOf = (time: number): number => Math.floor(time / SLOT)

/** 有值的格数（少于 2 格画「—」）。 */
export const filledSteps = (steps: readonly (number | null)[]): number => steps.filter((value) => value !== null).length

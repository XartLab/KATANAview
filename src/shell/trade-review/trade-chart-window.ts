// SPDX-License-Identifier: AGPL-3.0-only
const MINUTE = 60_000
const STEPS = [
  ['M1', MINUTE],
  ['M5', 5 * MINUTE],
  ['M15', 15 * MINUTE],
  ['H1', 60 * MINUTE],
  ['H4', 240 * MINUTE],
  ['D1', 1440 * MINUTE],
] as const
/** 持仓这一段最多画多少根，多了就换大一级的周期。 */
const HELD_BARS = 120
/** 开仓前、平仓后各留多少根，看得到进出场前后的走势。 */
const PAD_BARS = 40

/** 一笔交易的复盘图取哪个周期、哪一段。 */
export function reviewWindow(from: number, to: number) {
  const [interval, intervalMs] = STEPS.find(([, ms]) => to - from <= HELD_BARS * ms) ?? STEPS.at(-1)!
  const start = Math.floor(from / intervalMs) * intervalMs - PAD_BARS * intervalMs
  const end = to + PAD_BARS * intervalMs
  return { interval, intervalMs, start, end, limit: Math.min(1000, Math.ceil((end - start) / intervalMs) + 1) }
}

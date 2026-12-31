// SPDX-License-Identifier: AGPL-3.0-only
import { SIM_EPOCH, SIM_INSTRUMENTS, simBars } from '@katanaview/market/sim'

const minute = 60_000
// The market's minute path has 2^24 nodes. Sample only the last completed minute.
const validTime = (t: number) => Number.isSafeInteger(t) && t >= SIM_EPOCH + minute && t < SIM_EPOCH + 2 ** 24 * minute

/** Isolated simulations only. A full instrument reference includes its venue. */
export function simHistory(symbol: string, reference: number, anchorTime: number, times: readonly number[]) {
  const prices = new Map<number, string>()
  if (!symbol.trim() || !Number.isFinite(reference) || reference <= 0 || !validTime(anchorTime)) return prices
  let seed = 0
  for (const ch of symbol) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) | 0
  const template = SIM_INSTRUMENTS[0]
  const fx = symbol.includes('/')
  const asset = {
    ...template,
    precision: 8,
    sim: { ...template.sim, seed, volatility: fx ? 0.08 : template.sim.volatility },
  }
  const sample = (time: number) => {
    const end = Math.floor(time / minute) * minute - 1
    return simBars(asset, 'M1', { end, now: end + 1, limit: 1 })[0]?.close
  }
  const anchor = sample(anchorTime)
  if (!anchor) return prices
  for (const time of times) {
    if (!validTime(time)) continue
    const mark = sample(time)
    if (!mark) continue
    const value = reference * (mark / anchor)
    if (value > 0 && Number.isFinite(value)) prices.set(time, String(Number(value.toPrecision(12))))
  }
  return prices
}

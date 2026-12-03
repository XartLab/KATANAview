// SPDX-License-Identifier: AGPL-3.0-only
import type { OkxRest } from '../exchanges/okx/rest.ts'

export type KitBar = readonly [number, number, number, number, number, number, '1']

/** Fetch an unbroken UTC history of confirmed OKX swap bars for a single model input. */
export async function fetchKitHistory(
  rest: Pick<OkxRest, 'candles'>,
  instId: string,
  bar: string,
  stepMs: number,
  required: number,
  now: number,
  previous: readonly KitBar[] = [],
  signal?: AbortSignal,
): Promise<KitBar[]> {
  if (!Number.isSafeInteger(required) || required < 2 || required > 100_000) throw new Error('Invalid history length')
  const bars = new Map(previous.map((row) => [row[0], row]))
  const seen = new Set<number>()
  let after: number | undefined
  do {
    signal?.throwIfAborted()
    const history = after !== undefined
    const page = await rest.candles({ instId, bar, limit: 300, history, ...(after === undefined ? {} : { after }) })
    signal?.throwIfAborted()
    if (page.length === 0) throw new Error(`Insufficient ${instId} ${bar} history`)
    let oldest = Infinity
    for (const row of page) {
      if (row.length < 9) throw new Error('Malformed OKX candle')
      const time = Number(row[0])
      if (!Number.isSafeInteger(time) || time <= 0 || time % stepMs !== 0) throw new Error('Invalid OKX candle time')
      oldest = Math.min(oldest, time)
      if (row[8] === '0') continue
      if (row[8] !== '1') throw new Error('Invalid OKX candle confirmation')
      if ([row[1], row[2], row[3], row[4], row[6]].some((value) => !value?.trim()))
        throw new Error('Invalid OKX candle price or volume')
      const [open, high, low, close, volume] = [row[1], row[2], row[3], row[4], row[6]].map(Number)
      if (
        ![open, high, low, close, volume].every(Number.isFinite) ||
        Math.min(open, high, low, close) <= 0 ||
        volume < 0 ||
        high < Math.max(open, low, close) ||
        low > Math.min(open, high, close)
      )
        throw new Error('Invalid OKX candle price or volume')
      const value: KitBar = [time, open, high, low, close, volume, '1']
      if (seen.has(time)) throw new Error('Duplicate OKX candle')
      seen.add(time)
      const prior = bars.get(time)
      if (prior && prior.some((item, index) => item !== value[index])) throw new Error('Conflicting OKX candle')
      bars.set(time, value)
    }
    if (!Number.isFinite(oldest) || (after !== undefined && oldest >= after))
      throw new Error('OKX history cursor did not advance')
    after = oldest
  } while (bars.size < required)
  const result = [...bars.values()].sort((a, b) => a[0] - b[0]).slice(-required)
  for (let i = 1; i < result.length; i++)
    if (result[i][0] - result[i - 1][0] !== stepMs) throw new Error('Missing or duplicate OKX candle')
  const end = result[result.length - 1][0] + stepMs
  if (end > now || now - end > stepMs + 120_000) throw new Error('OKX history is future-dated or stale')
  return result
}

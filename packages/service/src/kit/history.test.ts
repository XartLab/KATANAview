// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { fetchKitHistory } from './history.ts'

const minute = 60_000
const now = 1_800_000_000_000
const end = Math.floor(now / minute) * minute
const bar = (index: number, confirm = '1') => [
  String(end - (6 - index) * minute),
  '10',
  '12',
  '9',
  '11',
  '10',
  '1',
  '11',
  confirm,
]

describe('KiT closed-bar history', () => {
  it('paginates, orders and requires confirmed consecutive public bars', async () => {
    const calls: boolean[] = []
    const rest = {
      async candles(query: { history: boolean }) {
        calls.push(query.history)
        return query.history ? [bar(2), bar(1), bar(0)] : [bar(6, '0'), bar(5), bar(4), bar(3)]
      },
    }
    const rows = await fetchKitHistory(rest, 'BTC-USDT-SWAP', '1m', minute, 6, now)
    expect(calls).toEqual([false, true])
    expect(rows.map((row) => row[0])).toEqual([0, 1, 2, 3, 4, 5].map((i) => end - (6 - i) * minute))
    expect(rows[0][5]).toBe(1)
  })

  it('reuses validated history while refreshing newly closed candles', async () => {
    const first = {
      async candles() {
        return [bar(5), bar(4), bar(3), bar(2), bar(1), bar(0)]
      },
    }
    const previous = await fetchKitHistory(first, 'BTC-USDT-SWAP', '1m', minute, 6, now)
    const fresh = {
      async candles() {
        return [bar(6), bar(5), bar(4)]
      },
    }
    const rows = await fetchKitHistory(fresh, 'BTC-USDT-SWAP', '1m', minute, 6, now + minute, previous)
    expect(rows[0][0]).toBe(Number(bar(1)[0]))
    expect(rows.at(-1)?.[0]).toBe(Number(bar(6)[0]))
  })

  it('fails closed on a missing, duplicate or stale bar', async () => {
    const rest = {
      async candles() {
        return [bar(5), bar(4), bar(2)]
      },
    }
    await expect(fetchKitHistory(rest, 'BTC-USDT-SWAP', '1m', minute, 3, now)).rejects.toThrow()
    const stale = {
      async candles() {
        return [bar(2), bar(1), bar(0)]
      },
    }
    await expect(fetchKitHistory(stale, 'BTC-USDT-SWAP', '1m', minute, 3, now + 600_000)).rejects.toThrow()
  })
  it('rejects missing confirmed candle volume', async () => {
    const malformed = bar(5)
    malformed[6] = ''
    const rest = {
      async candles() {
        return [malformed, bar(4), bar(3)]
      },
    }
    await expect(fetchKitHistory(rest, 'BTC-USDT-SWAP', '1m', minute, 3, now)).rejects.toThrow('volume')
  })
})

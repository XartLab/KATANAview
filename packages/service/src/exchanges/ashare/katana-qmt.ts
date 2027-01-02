// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Quote24h } from '@katanaview/market/instruments'
import type { SealQuote } from '@katanaview/market/wire/cn/seals'
import type { PollingSettings } from '../../refresh/settings.ts'
import { pollDepth } from './depth.ts'
import { pollQuotes } from './quotes.ts'
import type { AshareProvider } from './routing.ts'
import { parseRef, type AshareSymbol } from './symbols.ts'

const run = promisify(execFile)
const suffix = { XSHG: 'SH', XSHE: 'SZ', BJSE: 'BJ' }
const codeOf = (symbol: AshareSymbol) => `${symbol.code}.${suffix[symbol.venue]}`

type Tick = {
  time: number
  lastPrice: number
  lastClose: number
  amount: number
  bidPrice: number[]
  askPrice: number[]
  bidVol: number[]
  askVol: number[]
}

// QMT 五档数量单位为手，面板使用股。盘后零价档不生成挂单。
function levels(prices: number[], volumes: number[]) {
  return prices.slice(0, 5).flatMap((price, i) => {
    const lots = volumes[i]
    return price > 0 && lots !== undefined && lots > 0 ? [{ price, qty: lots * 100 }] : []
  })
}

export function katanaQmtProviders(root: string | undefined, polling: PollingSettings): AshareProvider[] {
  if (!root) return []
  const python = join(root, 'backend', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const cli = join(root, 'scripts', 'cli', 'data.py')
  if (!existsSync(python) || !existsSync(cli)) return []

  async function ticks(codes: string[], signal: AbortSignal): Promise<Record<string, Tick>> {
    if (!codes.length) return {}
    const { stdout } = await run(python, ['-X', 'utf8', cli, 'quotes', ...codes], {
      cwd: root,
      windowsHide: true,
      signal,
    })
    const result = JSON.parse(stdout)
    if (result.provider !== 'QMT' || !result.quotes) throw new Error('Invalid Katana QMT response')
    return result.quotes
  }

  return [katanaQmtSource(polling, ticks)]
}

export function katanaQmtSource(
  polling: PollingSettings,
  ticks: (codes: string[], signal: AbortSignal) => Promise<Record<string, Tick>>,
): AshareProvider {
  return {
    id: 'katana-qmt',
    name: 'Katana QMT',
    provides: ['quotes', 'depth5'],
    open(clock) {
      const now = () => clock.now()
      const quotes = pollQuotes({ polling, now }, async (batch, signal) => {
        const data = await ticks(
          batch.map(([, symbol]) => codeOf(symbol)),
          signal,
        )
        const out = new Map<string, Quote24h>()
        for (const [ref, symbol] of batch) {
          const tick = data[codeOf(symbol)]
          if (!tick || !(tick.lastPrice > 0 && tick.lastClose > 0 && tick.time > 0)) continue
          out.set(ref, {
            last: tick.lastPrice,
            prevClose: tick.lastClose,
            quoteTime: tick.time,
            changePercent: (tick.lastPrice / tick.lastClose - 1) * 100,
            quoteVolume: tick.amount,
          })
        }
        return out
      })
      const subscribeDepth = pollDepth({ now }, async (refs, signal) => {
        const wanted = refs.flatMap((ref) => {
          const symbol = parseRef(ref)
          return symbol ? [{ ref, code: codeOf(symbol) }] : []
        })
        const data = await ticks(
          wanted.map(({ code }) => code),
          signal,
        )
        const out = new Map<string, SealQuote>()
        for (const { ref, code } of wanted) {
          const tick = data[code]
          if (!tick || !(tick.time > 0)) continue
          out.set(ref, {
            time: tick.time,
            last: tick.lastPrice,
            prevClose: tick.lastClose,
            halted: false,
            bids: levels(tick.bidPrice, tick.bidVol),
            asks: levels(tick.askPrice, tick.askVol),
          })
        }
        return out
      })
      return { subscribeQuotes: quotes.subscribe, watchQuotes: quotes.subscribeEvery, subscribeDepth }
    },
  }
}

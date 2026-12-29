// SPDX-License-Identifier: AGPL-3.0-only
import type { MarkPrices } from './mark-price.ts'
import type { TickerQuotes } from './ticker-quotes.ts'

export type EnvPrices = { mark: MarkPrices; quotes: TickerQuotes }
type Env = 'demo' | 'live'

/**
 * 模拟盘和实盘是两个市场，价不一样（2026-12-29 实测 AAVE 永续差 0.8%）。盯价改单、查止损方向、到达价都要用账户自己那个市场的价，
 * 所以按当前连着的账户挑；没连着就没有价，不拿另一个市场的顶替。
 */
export function createEnvPrices(env: () => Env | null, sources: Record<Env, EnvPrices>) {
  const wanted = { mark: new Set<string>(), quotes: new Set<string>() }
  const now = () => {
    const current = env()
    return current && sources[current]
  }
  const only = <T extends unknown[]>(source: EnvPrices, listener: (...args: T) => void) => {
    return (...args: T) => {
      if (now() === source) listener(...args)
    }
  }
  const all = [...new Set([sources.demo, sources.live])]
  const mark: Omit<MarkPrices, 'close'> = {
    watch(instId) {
      wanted.mark.add(instId)
      now()?.mark.watch(instId)
    },
    price: (instId) => now()?.mark.price(instId) ?? null,
    at: (instId) => now()?.mark.at(instId) ?? null,
    onPrice(listener) {
      const stops = all.map((source) => source.mark.onPrice(only(source, listener)))
      return () => stops.forEach((stop) => stop())
    },
  }
  const quotes: Omit<TickerQuotes, 'close'> = {
    watch(instId) {
      wanted.quotes.add(instId)
      now()?.quotes.watch(instId)
    },
    get: (instId) => now()?.quotes.get(instId) ?? null,
    onPrice(listener) {
      const stops = all.map((source) => source.quotes.onPrice(only(source, listener)))
      return () => stops.forEach((stop) => stop())
    },
  }
  return {
    mark,
    quotes,
    /** 账户连上或换了环境：订过的品种在新的那边补订。 */
    sync() {
      const source = now()
      if (!source) return
      for (const instId of wanted.mark) source.mark.watch(instId)
      for (const instId of wanted.quotes) source.quotes.watch(instId)
    },
    close() {
      for (const source of all) {
        source.mark.close()
        source.quotes.close()
      }
    },
  }
}

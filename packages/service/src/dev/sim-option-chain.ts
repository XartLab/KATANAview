// SPDX-License-Identifier: AGPL-3.0-only
// Deterministic simulated BTC-USD option chain for development and test lanes (#2566).
// Isolated under packages/service/src/dev/ per ADR 0005 / ADR 0009 (no-sim-in-product).

import { priceBlack76, type OptionRight } from '@katanaview/options'

export interface SimOptionQuoteRow {
  readonly source: 'sim'
  readonly underlying: 'BTC-USD'
  readonly instrumentId: string
  readonly expiryDays: 7 | 30 | 90
  readonly expiryMs: number
  readonly strike: number
  readonly right: OptionRight
  readonly forward: number
  readonly impliedVol: number
  readonly markPriceUsd: number
  readonly markPriceCoin: number
  readonly delta: number
  readonly gamma: number
  readonly vega: number
  readonly theta: number
  readonly vanna: number
  readonly volga: number
  readonly charm: number
}

export interface SimOptionChainSnapshot {
  readonly source: 'sim'
  readonly underlying: 'BTC-USD'
  readonly asOfMs: number
  readonly forward: number
  readonly riskFreeRate: number
  readonly rows: readonly SimOptionQuoteRow[]
}

const FORWARD = 100_000
const RISK_FREE_RATE = 0
const EXPIRY_DAYS = [7, 30, 90] as const
const STRIKES = [80_000, 85_000, 90_000, 95_000, 100_000, 105_000, 110_000, 115_000, 120_000] as const
const MS_PER_DAY = 86_400_000

/** #2566 deterministic smile: sigma(K) = 0.50 - 0.20*m + 0.80*m^2, where m = ln(K / 100000). */
export function simSmileVol(strike: number): number {
  const m = Math.log(strike / FORWARD)
  return 0.5 - 0.2 * m + 0.8 * m * m
}

export function buildSimOptionChain(nowMs: number, filterExpiryDays?: 7 | 30 | 90): SimOptionChainSnapshot {
  const rows: SimOptionQuoteRow[] = []
  const expiries = filterExpiryDays !== undefined ? ([filterExpiryDays] as const) : EXPIRY_DAYS

  for (const days of expiries) {
    const timeToExpiryYears = days / 365
    const expiryMs = nowMs + days * MS_PER_DAY
    for (const strike of STRIKES) {
      const iv = simSmileVol(strike)
      for (const right of ['call', 'put'] as const) {
        const priced = priceBlack76({
          forward: FORWARD,
          strike,
          timeToExpiryYears,
          riskFreeRate: RISK_FREE_RATE,
          volatility: iv,
          right,
        })
        rows.push({
          source: 'sim',
          underlying: 'BTC-USD',
          instrumentId: `BTC-USD-${days}D-${strike}-${right === 'call' ? 'C' : 'P'}`,
          expiryDays: days,
          expiryMs,
          strike,
          right,
          forward: FORWARD,
          impliedVol: iv,
          markPriceUsd: priced.priceUsd,
          markPriceCoin: priced.priceCoin,
          delta: priced.delta,
          gamma: priced.gamma,
          vega: priced.vega,
          theta: priced.theta,
          vanna: priced.vanna,
          volga: priced.volga,
          charm: priced.charm,
        })
      }
    }
  }

  return {
    source: 'sim',
    underlying: 'BTC-USD',
    asOfMs: nowMs,
    forward: FORWARD,
    riskFreeRate: RISK_FREE_RATE,
    rows,
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { FUNDING_GAP } from '@katanaview/market/backtest-cost'
import { CRYPTO_FUNDING } from '@katanaview/market/wire/crypto'
import { serviceSources } from '../../../connections/sources/service-sources'

export type FundingRow = readonly [time: number, rate: number]

/** 盖住这几根 K 线的资金费历史，跟 K 线同一个数据源；取不到就抛错。图上的回测和换一段再验都从这里取。 */
export async function loadFunding(
  source: string | null,
  symbol: string,
  bars: readonly { time: number }[],
  signal: AbortSignal,
): Promise<readonly FundingRow[]> {
  const query = source === null ? null : serviceSources.query(source)
  if (!query) throw new Error('no source')
  const last = bars.at(-1)!.time
  const until = last + (bars.length > 1 ? last - bars.at(-2)!.time : 0)
  const range = { symbol, from: bars[0]!.time - FUNDING_GAP, to: until }
  const table = await query(CRYPTO_FUNDING.id, range, signal)
  const rates = new Map(
    table.rows.flatMap((row) =>
      row.settled === true && typeof row.time === 'number' && typeof row.fundingRate === 'number'
        ? [[row.time, row.fundingRate] as const]
        : [],
    ),
  )
  return [...rates].sort(([a], [b]) => a - b)
}

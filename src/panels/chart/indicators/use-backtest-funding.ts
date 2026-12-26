// SPDX-License-Identifier: AGPL-3.0-only
import { FUNDING_GAP } from '@katanaview/market/backtest-cost'
import { CRYPTO_FUNDING } from '@katanaview/market/wire/crypto'
import { useEffect, useState } from 'react'
import { serviceLink, serviceSources } from '../../../connections/sources/service-sources'
import { isPerpetual } from '../../kit/order/backtest-costs'
import type { BacktestBars } from './use-backtest-bars'

type FundingRow = readonly [time: number, rate: number]
/** 回测要用的资金费历史：现货没有（none），关了（off）。 */
export type BacktestFunding = 'none' | 'off' | 'loading' | 'failed' | readonly FundingRow[]

/** 取整段回测区间的资金费历史，跟 K 线同一个数据源。 */
export function useBacktestFunding(symbol: string, data: BacktestBars | null, on: boolean): BacktestFunding {
  const perpetual = isPerpetual(symbol)
  const [loaded, setLoaded] = useState<{ key: string; rows: 'failed' | readonly FundingRow[] } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const key = perpetual && data ? JSON.stringify([symbol, data.key]) : null
  const failed = loaded !== null && loaded.key === key && loaded.rows === 'failed'
  useEffect(() => {
    if (key === null || !data) return
    const query = data.source === null ? null : serviceSources.query(data.source)
    const { bars } = data
    const abort = new AbortController()
    const last = bars.at(-1)!.time
    const until = last + (bars.length > 1 ? last - bars.at(-2)!.time : 0)
    const range = { symbol, from: bars[0]!.time - FUNDING_GAP, to: until }
    void (query ? query(CRYPTO_FUNDING.id, range, abort.signal) : Promise.reject(new Error('no source'))).then(
      (table) => {
        const rates = new Map(
          table.rows.flatMap((row) =>
            row.settled === true && typeof row.time === 'number' && typeof row.fundingRate === 'number'
              ? [[row.time, row.fundingRate] as const]
              : [],
          ),
        )
        if (!abort.signal.aborted) setLoaded({ key, rows: [...rates].sort(([a], [b]) => a - b) })
      },
      () => {
        if (!abort.signal.aborted) setLoaded({ key, rows: 'failed' })
      },
    )
    return () => abort.abort()
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- key 就是品种、数据源和那段 K 线
  }, [key, attempt])
  // 没取到的，行情连上或换了地址再试。
  useEffect(() => (failed ? serviceLink.subscribe(() => setAttempt((count) => count + 1)) : undefined), [failed])
  if (!perpetual) return 'none'
  if (!on) return 'off'
  return loaded !== null && loaded.key === key ? loaded.rows : 'loading'
}

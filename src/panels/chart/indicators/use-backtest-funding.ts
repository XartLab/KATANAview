// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { serviceLink } from '../../../connections/sources/service-sources'
import { isPerpetual } from '../../kit/order/backtest-costs'
import { loadFunding, type FundingRow } from '../../kit/order/funding-history'
import type { BacktestBars } from './use-backtest-bars'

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
    const abort = new AbortController()
    void loadFunding(data.source, symbol, data.bars, abort.signal).then(
      (rows) => {
        if (!abort.signal.aborted) setLoaded({ key, rows })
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

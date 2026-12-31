// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPriorTradeClient, PRIOR_TRADE_BATCH } from '../../../connections/sources/trade-prices'
import { priorTradeKey, type PriorTradeAnswer, type PriorTradeQuery } from './analysis'

const priorTrades = createPriorTradeClient()

// 委托追踪和策略汇总共用同一个查价规则，按品种与时刻配对，失败保留重试入口。
export function usePriorTrades(queries: readonly PriorTradeQuery[]) {
  const [prior, setPrior] = useState<ReadonlyMap<string, PriorTradeAnswer>>(new Map())
  const loading = useRef(false)
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  // 成功的批次立即进入统计，失败的留到显式重试。心跳带来新快照时仍只派一批。
  const pending = useMemo(
    () => queries.filter((q) => !prior.has(priorTradeKey(q)) && !failed.has(priorTradeKey(q))),
    [queries, prior, failed],
  )
  useEffect(() => {
    if (loading.current || !pending.length) return
    const batch = pending.slice(0, PRIOR_TRADE_BATCH)
    loading.current = true
    void priorTrades(batch).then((results) => {
      loading.current = false
      if (!results) {
        setFailed((current) => new Set([...current, ...batch.map(priorTradeKey)]))
        return
      }
      setPrior((current) => {
        const next = new Map(current)
        for (const { instrument, at, price, time } of results)
          next.set(priorTradeKey({ instrument, at }), price === null || time === null ? null : { price, time })
        return next
      })
    })
  }, [pending])
  const failedPrices = queries.filter((q) => failed.has(priorTradeKey(q))).length
  return { prior, pending: pending.length > 0, failedPrices, retryPrices: () => setFailed(new Set<string>()) }
}

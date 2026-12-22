// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { useEffect, useState } from 'react'
import type { Problem } from '../i18n/problem'
import { candlesOn, type Candle } from './emotion-curves-model'
import type { AnalysisEnv } from './functions'
import { dayEnd } from './rps-card'

// 「情绪走势」叠的指数日 K（#2703）：经这个品种现在的数据源取（同图表），一次取够横轴的天数，不订阅（复盘看的是收盘后的日子）。
// PIT：请求带 end = 横轴最后一天北京时间的最后一刻，取回来再按日期截一道（candlesOn），往日回放不画那天之后的 K 线。
// 取不到（没有数据源、源里没有这个品种、请求失败）写原因，不画样本线（决策记录 0009）。

/** 比横轴多取几根：数据源按别的时区切日、或首尾有半天时还对得上。依据: 推导（两头各一根，再留 3 根余量）。 */
const EXTRA_BARS = 5

export type IndexCandles = { candles?: (Candle | null)[]; reason?: Problem | null }

export function useIndexCandles(env: AnalysisEnv, symbols: readonly string[], dates: readonly string[]) {
  const last = dates.at(-1) ?? null
  const key = `${symbols.join(',')}|${dates[0] ?? ''}|${last ?? ''}|${dates.length}`
  const [loaded, setLoaded] = useState<{ key: string; value: Record<string, IndexCandles> }>({ key: '', value: {} })
  useEffect(() => {
    if (last === null || symbols.length === 0) return
    const abort = new AbortController()
    const results: Record<string, IndexCandles> = {}
    for (const symbol of symbols) {
      const source = env.source(symbol)
      if (!source) continue
      source
        .feed()
        .getBars({ symbol, interval: 'D', limit: dates.length + EXTRA_BARS, end: dayEnd(last), signal: abort.signal })
        .then(
          (bars) => {
            if (abort.signal.aborted) return
            results[symbol] = { candles: candlesOn(bars, dates) }
            setLoaded({ key, value: { ...results } })
          },
          (error: unknown) => {
            if (abort.signal.aborted) return
            const text = error instanceof Error && error.message ? error.message : ''
            results[symbol] = { reason: text ? msg`取不到 ${symbol} 的日 K：${text}` : msg`取不到 ${symbol} 的日 K` }
            setLoaded({ key, value: { ...results } })
          },
        )
    }
    return () => abort.abort()
    // dates 的内容由 key 代表（首尾与天数）：同一段日子换了数组不重取。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [env, key])
  // 没有连接的品种在渲染时就知道，不进 effect。
  const missing: Record<string, IndexCandles> = {}
  if (last !== null)
    for (const symbol of symbols)
      if (!env.source(symbol)) missing[symbol] = { reason: msg`没有连接提供 ${symbol} 的日 K` }
  return { ...missing, ...(loaded.key === key ? loaded.value : {}) }
}

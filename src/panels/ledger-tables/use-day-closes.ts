// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useState } from 'react'
import { openSourceIds } from '../../connections/connect/connection'
import { archivedTrades } from '../../connections/sources/trade-prices'
import { useServiceSources } from '../../connections/sources/data-sources'
import { liveSourceFor } from '../../connections/sources/sources'
import { usePanelHost } from '../kit/host'
import { useResolvedSymbol, type ResolvedSymbol } from '../kit/symbol/resolve-symbol'
import { dayCloses, type DayBar, type DayClosesStatus } from './nav-view'

// 净值对基准要的日收盘（#2710、#2728）：从品种已连接的数据源取 from..to 之间的日 K（含 to 所在那根还没走完的；没收盘的那根由净值的纯函数按
// 定版时刻挡在定版之外，不当成收盘价用）。refresh 变了重取：调用方给「到第几天」与成交版本，跨过一个交易日或有新成交就取一次，
// 不在每一步都取。取不到写原因，不拿别的价顶替（不画假数据）。
// useDayCloses 一个品种、跟着面板的数据源走（回放时是回放那一份，看不到未来）；useManyDayCloses 一组品种（模拟盘账户做过的全部品种
// 与基准），走各自交易所的实时数据源（同交易日志单笔页取行情，use-trip-prices.ts）。

/** 一次最多要多少根日 K：2000 根约 8 年交易日（A 股一年 242 个交易日，ledger 的 NAV_YEAR_DAYS）。 */
const MAX_BARS = 2000
const DAY_MS = 86_400_000

export type DayClosesState =
  | { state: 'none' }
  | { state: 'pending'; reason: Exclude<ResolvedSymbol['state'], 'ready' | 'idle'> | 'loading'; message?: string }
  | { state: 'ready'; closes: DayBar[]; archived?: boolean }

const limitOf = (from: number, to: number) => Math.min(MAX_BARS, Math.ceil((to - from) / DAY_MS) + 10)
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** 几份状况合成一份：都取到了才算取到；有一份取不到就写第一份取不到的原因（没有品种的不算）。 */
export function mergeStatus(states: readonly DayClosesState[]): DayClosesStatus {
  const live = states.filter((state) => state.state !== 'none')
  if (live.length === 0) return { state: 'none' }
  const stuck = live.find((state) => state.state === 'pending' && state.reason !== 'loading')
  if (stuck && stuck.state === 'pending')
    return {
      state: 'pending',
      reason: stuck.reason === 'offline' || stuck.reason === 'unknown' ? stuck.reason : 'failed',
      message: stuck.message,
    }
  return live.every((state) => state.state === 'ready') ? { state: 'ready' } : { state: 'pending', reason: 'loading' }
}

export function useDayCloses(symbol: string | null, from: number, to: number, refresh: string): DayClosesState {
  const resolved = useResolvedSymbol(symbol)
  const feed = resolved.state === 'ready' ? resolved.feed : null
  const key = `${symbol} ${refresh} ${feed ? 'ready' : resolved.state}`
  const [loaded, setLoaded] = useState<{ key: string; symbol: string; value: DayClosesState } | null>(null)
  const range = useEffectEvent(() => ({ from, to }))
  useEffect(() => {
    if (!feed || !symbol) return
    const abort = new AbortController()
    const { from, to } = range()
    feed
      .getBars({ symbol, interval: 'D', start: from, end: to, limit: limitOf(from, to), signal: abort.signal })
      .then((bars) => {
        if (!abort.signal.aborted)
          setLoaded({ key, symbol, value: { state: 'ready', closes: dayCloses(bars, symbol) } })
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return
        setLoaded({ key, symbol, value: { state: 'pending', reason: 'failed', message: messageOf(error) } })
      })
    return () => abort.abort()
  }, [feed, symbol, key])
  if (symbol === null) return { state: 'none' }
  if (resolved.state === 'idle') return { state: 'none' }
  if (resolved.state !== 'ready')
    return {
      state: 'pending',
      reason: resolved.state,
      message: resolved.state === 'failed' ? resolved.message : undefined,
    }
  if (loaded?.key === key) return loaded.value
  // 重取期间先留着同一个品种上一次取到的，曲线不闪成「取数中」
  if (loaded?.symbol === symbol && loaded.value.state === 'ready') return loaded.value
  return { state: 'pending', reason: 'loading' }
}

/** 一组品种的日收盘，按品种。品种所在交易所没有已连接的数据源是 offline。 */
export function useManyDayCloses(
  symbols: readonly string[],
  from: number,
  to: number,
  refresh: string,
  interval: 'D' | 'M5' = 'D',
  archiveFrom?: number,
): ReadonlyMap<string, DayClosesState> {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  useServiceSources()
  const sources = symbols.map((symbol) => liveSourceFor(symbol, connections))
  const key = `${archiveFrom} ${interval} ${symbols.join(',')} ${refresh} ${sources.map((source) => source?.id ?? '-').join(',')}`
  const [loaded, setLoaded] = useState<{ key: string; values: Map<string, DayClosesState> } | null>(null)
  const current = useEffectEvent(() => ({ from, to, symbols, sources }))
  useEffect(() => {
    const { from, to, symbols, sources } = current()
    const abort = new AbortController()
    const values = new Map<string, DayClosesState>()
    void Promise.all(
      symbols.map(async (symbol, index) => {
        const source = sources[index]
        if (!source && interval !== 'M5') {
          values.set(symbol, { state: 'pending', reason: 'offline' })
          return
        }
        try {
          const bars =
            (await source
              ?.feed()
              .getBars({
                symbol,
                interval,
                start: from,
                end: to,
                limit: interval === 'D' ? limitOf(from, to) : MAX_BARS,
                signal: abort.signal,
              })
              .catch((error) => {
                if (interval === 'D' || abort.signal.aborted) throw error
                return []
              })) ?? []
          if (
            interval === 'M5' &&
            archiveFrom !== undefined &&
            !bars.some((b) => b.time + 300000 >= archiveFrom && b.time + 300000 <= to && b.close > 0)
          ) {
            const page = await archivedTrades(
              { instrument: symbol, start: Math.max(from, archiveFrom - 300000), end: to },
              abort.signal,
            )
            if (page && page !== 'limit') {
              const grouped = new Map<number, DayBar>()
              for (const t of page.trades.sort((a, b) => a.time - b.time)) {
                const open = Math.floor(t.time / 300000) * 300000,
                  end = open + 300000
                if (end > to) continue
                const row = grouped.get(open)
                grouped.set(open, {
                  day: new Date(open).toISOString().slice(0, 10),
                  open,
                  end,
                  settleAt: end,
                  close: String(t.price),
                  high: String(Math.max(t.price, Number(row?.high ?? t.price))),
                  low: String(Math.min(t.price, Number(row?.low ?? t.price))),
                })
              }
              values.set(symbol, { state: 'ready', closes: [...grouped.values()], archived: true })
              return
            }
          }
          values.set(symbol, {
            state: 'ready',
            closes:
              interval === 'D'
                ? dayCloses(bars, symbol, true)
                : bars
                    .filter((b) => b.close > 0 && Number.isFinite(b.close) && b.time + 300000 <= to)
                    .map((b) => ({
                      day: new Date(b.time).toISOString().slice(0, 10),
                      open: b.time,
                      end: b.time + 300000,
                      settleAt: b.time + 300000,
                      close: String(b.close),
                      high: String(b.high),
                      low: String(b.low),
                    })),
          })
        } catch (error) {
          values.set(symbol, { state: 'pending', reason: 'failed', message: messageOf(error) })
        }
      }),
    ).then(() => {
      if (!abort.signal.aborted) setLoaded({ key, values })
    })
    return () => abort.abort()
  }, [key, interval, archiveFrom])
  if (loaded?.key === key) return loaded.values
  // 重取期间先留着上一次的（曲线不闪），没取过的写「取数中」
  const pending = new Map<string, DayClosesState>()
  for (const symbol of symbols)
    pending.set(
      symbol,
      (interval === 'D' ? loaded?.values.get(symbol) : undefined) ?? { state: 'pending', reason: 'loading' },
    )
  return pending
}

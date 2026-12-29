// SPDX-License-Identifier: AGPL-3.0-only
// A 股的实时行情（能力 quotes）：同一个来源的所有订阅共用一个轮询（订的品种合起来，每 50 个一批），盘中 5 秒一轮、收盘后 5 分钟一轮。
// 订阅时先推一次（马上跑一轮），之后每轮有变化的才推给订了它的。行情带交易所口径的昨收（涨跌停的基准，Quote24h.prevClose）
// 与涨跌停价（Quote24h.limitUp / limitDown，腾讯第 47、48 位；2026-11-23 实测 159915 创业板ETF 昨收 2.230、涨停 2.676、
// 跌停 1.784，是 ±20%）。两位有一位空或 0 就不带，界面回到规则表算，不当成不设涨跌幅：哪类票会给空没实测到（新股上市头几天
// 给什么也待核对），宁可回到规则表也不丢掉涨跌停（#2180 复审）。
// 间隔与开关每轮现读（refresh/settings.ts 的 PollingSettings，设置页改的）：改了马上按新的重排下一轮，实时行情关了就不再排，
// 面板留着最后一次的值；新订阅的那一次照取，免得开着的面板没有值。
// 丢失报价时先通知订阅清理旧值，再重发同一订阅里本轮成功的部分，不能让前一次的价格无限期挂着。

import type { ServedStatusListener } from '@katanaview/market/wire/source'
import type { Quote24h } from '@katanaview/market/instruments'
import { createRefreshStore, pollingOf, type PollingSettings } from '../../refresh/settings.ts'
import { stampTime } from './depth.ts'
import { marketHours } from './periods.ts'
import { parseRef, tencentSymbol, type AshareSymbol } from './symbols.ts'
import type { QuoteSources } from './quote-sources.ts'
import { QUOTE_BATCH } from './tencent.ts'

type PollOptions = {
  now?: () => number
  /** 盘中间隔与实时行情开关；不给就是默认的 5 秒、开着。 */
  polling?: PollingSettings
  /** 非交易时段的间隔：不开放给设置。 */
  idleMs?: number
  log?: (message: string, error?: unknown) => void
}

type Subscription = {
  refs: ReadonlySet<string>
  onQuotes: (quotes: ReadonlyMap<string, Quote24h>) => void
  onStatus?: ServedStatusListener
  missing: Set<string>
  fresh: boolean
  /** 价没变、交易所时刻往前走了也推：收盘集合竞价时价量不动，模拟撮合靠时刻认行情没断（#2453）。界面不要，免得白刷新。 */
  ticks: boolean
  every: boolean
}

const sameQuote = (a: Quote24h, b: Quote24h) =>
  a.last === b.last &&
  a.changePercent === b.changePercent &&
  a.quoteVolume === b.quoteVolume &&
  a.prevClose === b.prevClose &&
  a.limitUp === b.limitUp &&
  a.limitDown === b.limitDown &&
  a.halted === b.halted

export function createQuotes(options: PollOptions & { tencent: Pick<QuoteSources, 'quotes'> }) {
  return pollQuotes(options, async (batch, signal) => {
    const quotes = await options.tencent.quotes(
      batch.map(([, symbol]) => symbol),
      signal,
    )
    const out = new Map<string, Quote24h>()
    for (const [ref, symbol] of batch) {
      const found = quotes.get(tencentSymbol(symbol))
      if (found)
        out.set(ref, {
          last: found.last,
          changePercent: found.changePercent,
          quoteVolume: found.quoteVolume,
          prevClose: found.prevClose,
          ...(found.limitUp && found.limitDown ? { limitUp: found.limitUp, limitDown: found.limitDown } : {}),
          quoteTime: stampTime(found.stamp),
          ...(found.halted ? { halted: true } : {}),
        })
    }
    return out
  })
}

export function pollQuotes(
  options: PollOptions,
  fetchBatch: (batch: readonly [string, AshareSymbol][], signal: AbortSignal) => Promise<ReadonlyMap<string, Quote24h>>,
) {
  const now = options.now ?? Date.now
  const polling = options.polling ?? pollingOf(createRefreshStore())
  const idleMs = options.idleMs ?? 300_000
  const subscriptions = new Set<Subscription>()
  const board = new Map<string, Quote24h>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: AbortController | undefined
  let again = false
  let enabled = polling.enabled()

  const arm = () => {
    clearTimeout(timer)
    if (subscriptions.size > 0 && polling.enabled())
      timer = setTimeout(() => void round(), marketHours(now()) ? polling.quoteMs() : idleMs)
  }
  polling.onChange(() => {
    const was = enabled
    enabled = polling.enabled()
    if (running || subscriptions.size === 0) return
    if (enabled && !was) void round()
    else arm()
  })

  async function round() {
    if (running) {
      again = true
      return
    }
    running = new AbortController()
    clearTimeout(timer)
    const wanted = new Map<string, AshareSymbol>()
    for (const subscription of subscriptions)
      for (const ref of subscription.refs) {
        const symbol = parseRef(ref)
        if (symbol) wanted.set(ref, symbol)
      }
    const changed = new Set<string>()
    const ticked = new Set<string>()
    const received = new Set<string>()
    const symbols = [...wanted.entries()]
    const failed = new Map<string, string>()
    for (let index = 0; index < symbols.length; index += QUOTE_BATCH) {
      const batch = symbols.slice(index, index + QUOTE_BATCH)
      try {
        const quotes = await fetchBatch(batch, running.signal)
        for (const [ref] of batch) {
          const quote = quotes.get(ref)
          if (!quote) continue
          received.add(ref)
          const before = board.get(ref)
          board.set(ref, quote)
          if (before?.quoteTime !== quote.quoteTime) ticked.add(ref)
          if (before && sameQuote(before, quote)) continue
          changed.add(ref)
        }
      } catch (error) {
        if (running.signal.aborted) break
        options.log?.('A 股实时行情这一批没取到', error)
        for (const [ref] of batch) failed.set(ref, error instanceof Error ? error.message : String(error))
      }
    }
    for (const ref of board.keys()) if (!received.has(ref)) board.delete(ref)
    for (const subscription of subscriptions) {
      // 这一轮发出后新来的订阅等下一轮，避免把没问过的品种当作上游缺报。
      if (subscription.fresh && [...subscription.refs].some((ref) => !wanted.has(ref) && parseRef(ref))) continue
      const missing = new Set([...subscription.refs].filter((ref) => wanted.has(ref) && !received.has(ref)))
      const lost = [...missing].some((ref) => !subscription.missing.has(ref))
      if (lost) subscription.onStatus?.(false, [...missing].map((ref) => failed.get(ref)).find(Boolean))
      else if (subscription.missing.size && !missing.size) subscription.onStatus?.(true)
      subscription.missing = missing
      const picked = new Map<string, Quote24h>()
      for (const ref of subscription.refs) {
        const quote = board.get(ref)
        if (
          quote &&
          (subscription.fresh ||
            lost ||
            changed.has(ref) ||
            (subscription.ticks && ticked.has(ref)) ||
            (subscription.every && received.has(ref)))
        )
          picked.set(ref, quote)
      }
      subscription.fresh = false
      if (picked.size > 0) subscription.onQuotes(picked)
    }
    running = undefined
    if (again) {
      again = false
      return round()
    }
    arm()
  }

  const subscribeWith =
    (ticks: boolean, every = false) =>
    (refs: readonly string[], onQuotes: Subscription['onQuotes'], onStatus?: ServedStatusListener): (() => void) => {
      const subscription: Subscription = {
        refs: new Set(refs),
        onQuotes,
        onStatus,
        missing: new Set(),
        fresh: true,
        ticks,
        every,
      }
      subscriptions.add(subscription)
      void round()
      return () => {
        subscriptions.delete(subscription)
        if (subscriptions.size === 0) {
          clearTimeout(timer)
          running?.abort()
        }
      }
    }
  return {
    subscribe: subscribeWith(false),
    subscribeTicks: subscribeWith(true),
    /** 每一轮取到就推，价和时刻没变也推：盯价的要知道行情还在不在来。 */
    subscribeEvery: subscribeWith(false, true),
  }
}

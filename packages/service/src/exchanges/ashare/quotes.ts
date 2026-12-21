// SPDX-License-Identifier: AGPL-3.0-only
// A 股的实时行情（能力 quotes）：腾讯行情快照，所有订阅共用一个轮询（订的品种合起来，每 50 个一批），盘中 5 秒一轮、收盘后 5 分钟一轮。
// 订阅时先推一次（马上跑一轮），之后每轮有变化的才推给订了它的。行情带交易所口径的昨收（涨跌停的基准，Quote24h.prevClose）
// 与涨跌停价（Quote24h.limitUp / limitDown，腾讯第 47、48 位；2026-11-23 实测 159915 创业板ETF 昨收 2.230、涨停 2.676、
// 跌停 1.784，是 ±20%）。两位有一位空或 0 就不带，界面回到规则表算，不当成不设涨跌幅：哪类票会给空没实测到（新股上市头几天
// 给什么也待核对），宁可回到规则表也不丢掉涨跌停（#2180 复审）。
// 间隔与开关每轮现读（refresh/settings.ts 的 PollingSettings，设置页改的）：改了马上按新的重排下一轮，实时行情关了就不再排，
// 面板留着最后一次的值；新订阅的那一次照取，免得开着的面板没有值。
// 一轮失败只记日志、下一轮再试；不推假行情。

import type { Quote24h } from '@katanaview/market/instruments'
import { createRefreshStore, pollingOf, type PollingSettings } from '../../refresh/settings.ts'
import { marketHours } from './periods.ts'
import { parseRef, tencentSymbol, type AshareSymbol } from './symbols.ts'
import { QUOTE_BATCH, type Tencent } from './tencent.ts'

export type QuotesOptions = {
  tencent: Tencent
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
  fresh: boolean
}

const sameQuote = (a: Quote24h, b: Quote24h) =>
  a.last === b.last &&
  a.changePercent === b.changePercent &&
  a.quoteVolume === b.quoteVolume &&
  a.prevClose === b.prevClose &&
  a.limitUp === b.limitUp &&
  a.limitDown === b.limitDown

export function createQuotes(options: QuotesOptions) {
  const now = options.now ?? Date.now
  const polling = options.polling ?? pollingOf(createRefreshStore())
  const idleMs = options.idleMs ?? 300_000
  const subscriptions = new Set<Subscription>()
  const board = new Map<string, Quote24h>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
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
    running = true
    clearTimeout(timer)
    const wanted = new Map<string, AshareSymbol>()
    for (const subscription of subscriptions)
      for (const ref of subscription.refs) {
        const symbol = parseRef(ref)
        if (symbol) wanted.set(ref, symbol)
      }
    const changed = new Set<string>()
    const symbols = [...wanted.entries()]
    for (let index = 0; index < symbols.length; index += QUOTE_BATCH) {
      const batch = symbols.slice(index, index + QUOTE_BATCH)
      try {
        const quotes = await options.tencent.quotes(batch.map(([, symbol]) => symbol))
        for (const [ref, symbol] of batch) {
          const found = quotes.get(tencentSymbol(symbol))
          if (!found) continue
          const quote: Quote24h = {
            last: found.last,
            changePercent: found.changePercent,
            quoteVolume: found.quoteVolume,
            prevClose: found.prevClose,
            ...(found.limitUp && found.limitDown ? { limitUp: found.limitUp, limitDown: found.limitDown } : {}),
          }
          const before = board.get(ref)
          if (before && sameQuote(before, quote)) continue
          board.set(ref, quote)
          changed.add(ref)
        }
      } catch (error) {
        options.log?.('A 股实时行情这一批没取到', error)
      }
    }
    for (const subscription of subscriptions) {
      const picked = new Map<string, Quote24h>()
      for (const ref of subscription.refs) {
        const quote = board.get(ref)
        if (quote && (subscription.fresh || changed.has(ref))) picked.set(ref, quote)
      }
      subscription.fresh = false
      if (picked.size > 0) subscription.onQuotes(picked)
    }
    running = false
    if (again) {
      again = false
      return round()
    }
    arm()
  }

  return {
    subscribe(refs: readonly string[], onQuotes: Subscription['onQuotes']): () => void {
      const subscription: Subscription = { refs: new Set(refs), onQuotes, fresh: true }
      subscriptions.add(subscription)
      void round()
      return () => {
        subscriptions.delete(subscription)
        if (subscriptions.size === 0) clearTimeout(timer)
      }
    },
  }
}

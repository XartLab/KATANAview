// SPDX-License-Identifier: AGPL-3.0-only
import { now } from '../../../connections/clock'
import type { DataSource } from '../../../connections/sources/source-types'
import { FEED_STALE_MS } from '../../../connections/sources/feed-health'
import { log } from '../../../logging/log'

// 有回报才记一段。每个订阅的时间轴左闭右开，空白既不是在线也不是故障。
export type Span = { from: number; to: number; up: boolean }
type Listener = (history: readonly Span[]) => void
export function readSpans(raw: string, at: number, max: number): Span[] {
  try {
    const spans: unknown = JSON.parse(raw)
    if (!Array.isArray(spans)) return []
    const valid: Span[] = []
    for (const row of spans.slice(-max)) {
      if (
        !row ||
        typeof row.up !== 'boolean' ||
        !Number.isSafeInteger(row.from) ||
        !Number.isSafeInteger(row.to) ||
        row.from < (valid.at(-1)?.to ?? 0) ||
        row.to <= row.from ||
        row.to > at ||
        row.to > 8_640_000_000_000_000
      )
        return []
      valid.push({ from: row.from, to: row.to, up: row.up })
    }
    return valid
  } catch {
    return []
  }
}

export function observedTime(history: readonly Span[], period: readonly [number, number] | null) {
  const outages: Span[] = []
  let online = 0,
    offline = 0
  for (const span of history) {
    const from = period ? Math.max(period[0], span.from) : span.from
    const to = period ? Math.min(period[1], span.to) : span.to
    if (from >= to) continue
    if (span.up) online += to - from
    else {
      offline += to - from
      outages.push({ from, to, up: false })
    }
  }
  const observed = online + offline
  return { observed, offline, share: observed ? online / observed : null, outages }
}

export function recordSpan(history: readonly Span[], span: Span, max: number) {
  const { from, to, up } = span
  const last = history.at(-1)
  // 定时器被挂起或系统时钟回拨时不能把空白补齐。沿用服务行情静默线。
  if (to <= from || to - from > FEED_STALE_MS || (last && last.to > from)) return history
  if (last?.up === up && last.to === from) return [...history.slice(0, -1), { ...last, to }]
  return [...history, span].slice(-max)
}

// 同一标签内的多个面板共用一条行情订阅。只缓存样本品种与时间段，不保存账户、委托或错误原文。
const channels = new WeakMap<DataSource, Map<string, ReturnType<typeof channel>>>()

function channel(source: DataSource, symbol: string) {
  const key = 'katana.console.quote-observations.v1.' + JSON.stringify([source.id, symbol])
  const listeners = new Set<Listener>()
  const max = log.settings().maxRows
  let history: readonly Span[] = []
  try {
    history = readSpans(sessionStorage.getItem(key) ?? '[]', now(), max)
  } catch {
    /* 禁止存储时仍可观察本次订阅。 */
  }
  const save = () => {
    try {
      if (history.length) sessionStorage.setItem(key, JSON.stringify(history))
    } catch {
      /* 存储不可用不影响当前行情。 */
    }
  }
  let at = now(),
    live: boolean | undefined,
    closed = false
  function sample(next?: boolean) {
    if (closed) return
    const end = now()
    const before = history
    if (live !== undefined) history = recordSpan(history, { from: at, to: end, up: live }, max)
    if (end - at > FEED_STALE_MS || end < at) live = undefined
    at = end
    if (next !== undefined && next !== live) {
      if (live !== undefined) save()
      live = next
    }
    if (history !== before) for (const listener of listeners) listener(history)
  }
  const pause = () => {
    sample()
    live = undefined
    save()
  }
  let stop: (() => void) | undefined
  if (source.offline !== undefined) sample(false)
  else {
    try {
      stop = source.subscribeQuotes(
        [symbol],
        (quotes) => {
          if (live !== true && quotes.has(symbol)) sample(true)
        },
        sample,
      )
    } catch {
      /* 不支持订阅不等于行情中断。 */
    }
  }
  // 和行情健康检查使用同样的一秒时钟。
  const timer = setInterval(sample, 1000)
  window.addEventListener('pagehide', pause)
  return {
    add(fn: Listener) {
      listeners.add(fn)
      fn(history)
    },
    remove(fn: Listener) {
      listeners.delete(fn)
      if (listeners.size) return
      pause()
      closed = true
      clearInterval(timer)
      window.removeEventListener('pagehide', pause)
      channels.get(source)?.delete(symbol)
      stop?.()
    },
  }
}

export function observeQuotes(source: DataSource, symbol: string, fn: Listener) {
  const shared = channels.get(source) ?? new Map<string, ReturnType<typeof channel>>()
  channels.set(source, shared)
  const entry = shared.get(symbol) ?? channel(source, symbol)
  shared.set(symbol, entry)
  entry.add(fn)
  return () => entry.remove(fn)
}

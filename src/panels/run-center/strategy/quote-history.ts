// SPDX-License-Identifier: AGPL-3.0-only
import { zonedClock } from '../../../time/clock'
import type { DisplayZone } from '../../../time/zone'
import type { CalendarStep } from './calendar-volumes'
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

// 本机档案只有主动开启时才写入。窗口各自记录，重叠处以本窗口实际采样为准。
export function mergeSpans(archive: readonly Span[], current: readonly Span[], max: number) {
  const out: Span[] = []
  const append = (from: number, to: number, up: boolean) => {
    if (to <= from) return
    const last = out.at(-1)
    if (last?.to === from && last.up === up) last.to = to
    else out.push({ from, to, up })
  }
  let cursor = 0
  for (const row of current) {
    while (cursor < archive.length && archive[cursor].from < row.from) {
      const old = archive[cursor]
      append(Math.max(old.from, out.at(-1)?.to ?? 0), Math.min(old.to, row.from), old.up)
      if (old.to > row.from) break
      cursor++
    }
    append(row.from, row.to, row.up)
  }
  for (; cursor < archive.length; cursor++) {
    const old = archive[cursor]
    append(Math.max(old.from, out.at(-1)?.to ?? 0), old.to, old.up)
  }
  return out.slice(-max)
}

export function observedPeriods(
  spans: readonly Span[],
  period: readonly [number, number] | null,
  zone: DisplayZone,
  step: CalendarStep,
) {
  const clock = zonedClock(zone)
  const records = new Map<number, { from: number; to: number; observed: number; offline: number }>()
  for (const span of spans) {
    let time = Math.max(span.from, period?.[0] ?? span.from)
    const end = Math.min(span.to, period?.[1] ?? span.to)
    while (time < end) {
      const { year, month, day } = clock.parts(time)
      const start = clock.midnight(year, month, step === 'day' ? day : 1)
      const next = step === 'day' ? clock.midnight(year, month, day + 1) : clock.midnight(year, month + 1, 1)
      if (!Number.isFinite(next) || next <= time) break
      const record = records.get(start) ?? {
        from: Math.max(start, period?.[0] ?? start),
        to: Math.min(next, period?.[1] ?? next),
        observed: 0,
        offline: 0,
      }
      const ms = Math.min(next, end) - time
      record.observed += ms
      if (!span.up) record.offline += ms
      records.set(start, record)
      time += ms
    }
  }
  return [...records.values()].reverse()
}

export function localObservations(id: string, symbol: string) {
  const key = 'katana.console.quote-archive.v1.' + JSON.stringify([id, symbol])
  const max = log.settings().maxRows
  const read = () => {
    const raw = localStorage.getItem(key)
    return raw == null ? null : readSpans(raw, now(), max)
  }
  return {
    read,
    save(rows: readonly Span[], enable = false) {
      const stored = read()
      if (stored === null && !enable) return null
      const merged = mergeSpans(stored ?? [], rows, max)
      localStorage.setItem(key, JSON.stringify(merged))
      return merged
    },
    clear() {
      localStorage.removeItem(key)
    },
  }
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
  const archive = source.replay ? null : localObservations(source.id, symbol)
  const save = () => {
    try {
      archive?.save(history)
    } catch {
      /* 当前窗口继续工作。 */
    }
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

/** 明确区分未订阅和断流。保留时间轴两端的空白，分母仍只计实际观测。 */
export function observationSegments(history: readonly Span[], period: readonly [number, number] | null) {
  const out: { from: number; to: number; status: 'up' | 'down' | 'none' }[] = []
  let cursor = period?.[0] ?? history[0]?.from
  const end = period?.[1] ?? history.at(-1)?.to
  if (cursor == null || end == null || end <= cursor) return out
  for (const span of history) {
    const from = Math.max(cursor, span.from)
    const to = Math.min(end, span.to)
    if (to <= from) continue
    if (from > cursor) out.push({ from: cursor, to: from, status: 'none' })
    out.push({ from, to, status: span.up ? 'up' : 'down' })
    cursor = to
  }
  if (cursor < end) out.push({ from: cursor, to: end, status: 'none' })
  return out
}

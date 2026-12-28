// SPDX-License-Identifier: AGPL-3.0-only
// 测试用：不接网络的 K 线源、手动钟、存着提醒的那一头（#1991）。

import {
  applyAlertAction,
  markSeen,
  recordAlerts,
  type AlertBook,
  type AlertDraft,
  type AlertWatchDraft,
} from '@katanaview/alerts'
import type { Bar } from '@katanaview/market/datafeed'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { createWatchAlerts, isWatched, type AlertScripts } from './watch-alerts.ts'

export const MIN = 60_000
/** 2026-01-05，周一。 */
export const T0 = Date.UTC(2026, 0, 5, 1, 0)
export const barAt = (time: number, close: number): Bar => ({
  time,
  open: close,
  high: close,
  low: close,
  close,
  volume: 1,
})
export const bar = (minute: number, close: number) => barAt(T0 + minute * MIN, close)
export const PRICE: AlertWatchDraft = {
  interval: 'M1',
  timing: 'close',
  panel: 'p',
  left: { kind: 'price' },
  label: '价格',
}
export const LIVE: AlertWatchDraft = { ...PRICE, timing: 'live' }

/** 存着提醒的那一头可以比判定活得久：重启就是拿同一份 store 再建一个。 */
export function memoryStore() {
  let book: AlertBook = { alerts: [], log: [] }
  let next = 0
  return {
    get: () => book,
    set: (value: AlertBook) => (book = value),
    newId: () => `n${++next}`,
    /** 先响的在前。 */
    log: () =>
      book.log
        .toReversed()
        .filter((item) => !item.watch!.late)
        .map((item) => ({ bar: (item.watch!.bar - T0) / MIN, missed: item.watch!.missed ?? null })),
    /** 放行的缺口后来补上了，补记的那几条。 */
    late: () => book.log.toReversed().flatMap((item) => item.watch!.late ?? []),
  }
}

type RigOptions = {
  store?: ReturnType<typeof memoryStore>
  now?: number
  history?: Bar[]
  scripts?: AlertScripts
  symbol?: string
  /** 历史接口每回一次叫一声。 */
  onHistory?: (bars: Bar[]) => void
}

export function rig(options: RigOptions = {}) {
  const saved = options.store ?? memoryStore()
  const symbol = options.symbol ?? 'BTCUSDT.OKX'
  let now = options.now ?? T0 + 10 * MIN + 1000
  let history = new Map((options.history ?? Array.from({ length: 11 }, (_, i) => bar(i, 60))).map((b) => [b.time, b]))
  let failing: string | null = null
  let requests = 0
  let push: ((bar: Bar, backfill?: boolean) => void) | null = null
  let status: ((live: boolean, message?: string) => void) | null = null
  let reset: (() => void) | null = null
  let subscriptions = 0
  let present = true
  const feed = {
    getBars: ({ limit, end = Infinity }: { limit: number; end?: number }) => {
      requests += 1
      if (failing === 'hang') return new Promise(() => {})
      if (failing !== null) return Promise.reject(new Error(failing))
      const bars = [...history.values()].filter((item) => item.time <= Math.min(end, now))
      const page = bars.sort((a, b) => a.time - b.time).slice(-limit)
      options.onHistory?.(page)
      return Promise.resolve(page)
    },
    subscribeBars: (_request: unknown, onBar: typeof push, onStatus: typeof status, onReset: typeof reset) => {
      subscriptions += 1
      push = onBar
      status = onStatus
      reset = onReset
      return () => {
        subscriptions -= 1
      }
    },
  } as unknown as ServedFeed
  const judge = createWatchAlerts({
    now: () => now,
    alerts: () => saved.get().alerts.filter(isWatched),
    feedOf: (name) => (present && name === symbol ? { id: 'feed', feed } : null),
    scripts: options.scripts ?? { run: () => Promise.resolve({ ok: false, error: 'no scripts' }) },
    commit: (results) => {
      for (const { hits, ...seen } of results)
        saved.set(markSeen(recordAlerts(saved.get(), hits, [], saved.newId), [seen]))
      judge.sync()
    },
    log: (_message, error) => {
      throw error
    },
  })
  const act = async (action: Parameters<typeof applyAlertAction>[1]) => {
    const outcome = applyAlertAction(saved.get(), action, now, saved.newId)
    if (!outcome.result.ok) throw new Error(JSON.stringify(outcome.result))
    saved.set(outcome.book)
    judge.sync()
    await judge.settled()
  }
  const at = async (time: number) => {
    now = Math.max(now, time)
    judge.tick()
    await judge.settled()
  }
  return {
    saved,
    judge,
    act,
    log: saved.log,
    late: saved.late,
    alert: () => saved.get().alerts[0]!,
    create: (patch: Partial<AlertDraft> = {}) =>
      act({
        type: 'create',
        symbol,
        condition: 'above',
        price: 70,
        upper: null,
        window: null,
        repeat: 'every',
        watch: PRICE,
        ...patch,
      }),
    fault: () => judge.fault(saved.get().alerts[0]!),
    now: () => now,
    at,
    /** 钟走到第 minute 分 second 秒，走一次定时。 */
    clock: (minute: number, second = 0) => at(T0 + minute * MIN + second * 1000),
    /** 推一根，历史里也是这个价；不等判完。 */
    send: (minute: number, close: number, second = 1) => {
      now = Math.max(now, T0 + minute * MIN + second * 1000)
      const next = bar(minute, close)
      history.set(next.time, next)
      push!(next)
    },
    push: async (next: Bar, time = next.time + 1000) => {
      now = Math.max(now, time)
      push!(next)
      await judge.settled()
    },
    /** 适配器断线重连以后补来的。 */
    backfill: async (next: Bar, time = 0) => {
      now = Math.max(now, time)
      push!(next, true)
      await judge.settled()
    },
    settled: () => judge.settled(),
    /** 交易所那边的历史（没推过来）：给 null 是接口里没有这一根。 */
    truth: (minute: number, close: number | null, volume = 1) => {
      const time = T0 + minute * MIN
      if (close === null) history.delete(time)
      else history.set(time, { ...bar(minute, close), volume })
    },
    history: (bars: Bar[]) => (history = new Map(bars.map((item) => [item.time, item]))),
    status: async (live: boolean, message?: string) => {
      status!(live, message)
      await judge.settled()
    },
    reset: async () => {
      reset!()
      await judge.settled()
    },
    /** 数据源在不在。 */
    source: async (value: boolean) => {
      present = value
      judge.sync()
      await judge.settled()
    },
    /** 'hang' 是一直不回来。 */
    fail: (error: string | null) => (failing = error),
    requests: () => requests,
    subscriptions: () => subscriptions,
  }
}

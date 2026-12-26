// SPDX-License-Identifier: AGPL-3.0-only
// 判提醒用的一条 K 线流（#1991）：同一「品种 + 周期 + 复权」的提醒共用。分两截：
// - sure 是确认过的：收盘以后又按历史接口取到过的。收盘判定只看它。
// - tail 是推来的、还没确认的（正在走的那根，和刚收、还没重取的）。盘中判定看 sure 加 tail。
// 每根收盘以后重取一次；中间缺了、取失败了、该来的没来，都一直重试，并写明现在为什么没在看。

import type { WatchFault } from '@katanaview/alerts'
import type { Bar } from '@katanaview/market/datafeed'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { barCalendar } from './bar-calendar.ts'

/** 首次载入的根数：够均线、RSI 这类热身（图首屏是 800 根，服务只给能见到的几根用不了那么多，起步值）。 */
const MIN_BARS = 1000
/** 平时最多留这么多根（指标每根都要重算，根数就是开销，起步值）。 */
const MAX_BARS = 3000
/** 从没判过的第一根往前多带这么多根，给指标热身（起步值）。 */
const WARMUP_BARS = 500
/** 停机很久、斜线的起点很早时往回翻页，最多翻这么多页（起步值）。 */
const MAX_PAGES = 20
/** 收盘以后等这么久再取，数据源才把那一根定下来（起步值）。 */
export const CLOSE_GRACE_MS = 3000
/** 刚收的那一根还没取到：先每隔这么久催一次，催过几次再按 RETRY_MS 来（起步值）。 */
const SOON_MS = 3000
const SOON_TRIES = 5
/** 取失败、缺 K 线：隔这么久再试（起步值）。 */
export const RETRY_MS = 15_000
/** 这么久没有推送就主动取一次，问问是没动静还是断了（起步值）。 */
export const POLL_MS = 60_000
/** 开市时间里这么久没有一点新数据，就算没在监控（起步值：主动取一次，再加取数的时间）。 */
export const STALE_MS = POLL_MS + 30_000
/** 收了盘的那一根这么久还确认不了，也算（起步值）。 */
const OVERDUE_MS = 60_000
/** 一次取数最多等这么久（起步值）。 */
const FETCH_TIMEOUT_MS = 30_000
/** 缺的那根一直取不到：成功取过这么多次、又过了这么久都没有，当作那段时间没有成交，接着往后判（起步值）。 */
const ACCEPT_TRIES = 5
export const ACCEPT_MS = 5 * 60_000

export type BarView = { bars: readonly Bar[] }

export type BarStream = {
  step: number
  end: (time: number) => number
  next: (time: number) => number
  start(): void
  /** 每秒一次。 */
  tick(): void
  close(): void
  loaded(): boolean
  fault(): WatchFault | null
  /** 第几段连续观察：重连、历史被改写、补进了缺的之后换一段。 */
  epoch(): number
  sureView(): BarView
  /** 没有推来的就是空的。 */
  liveView(): BarView
  /** 第 i 根前面缺没缺 K 线。deep 是连更早的一起看：指标的值受更早缺的影响。缺的会一直重取。 */
  gapBefore(view: BarView, i: number, deep: boolean): boolean
  /** 开头不够热身：再往前取；确实没有更早的了，headSettled 变成 true。 */
  wantHead(): void
  headSettled(): boolean
  /** sure 之前直到 time 的开盘时刻；还没取到、或者太早取不到是 null。 */
  reach(time: number): readonly number[] | null
}

export type BarStreamOptions = {
  symbol: string
  interval: string
  adjust: '' | 'forward' | 'backward' | undefined
  step: number
  feed: ServedFeed
  now: () => number
  /** 从没判过的第一根大约在什么时候；没有提醒在看是 null。 */
  from: () => number | null
  track: (work: Promise<unknown>) => void
  onSure: () => void
  onLive: () => void
}

const textOf = (value: unknown): string => {
  if (value instanceof Error) return value.message
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && 'message' in value && typeof value.message === 'string')
    return value.message
  return ''
}

const same = (a: Bar, b: Bar) => a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close

/** 认不得的周期是 null。 */
export function createBarStream(options: BarStreamOptions): BarStream | null {
  const { symbol, interval, adjust, step, feed, now } = options
  const calendar = barCalendar(symbol, interval)
  if (!calendar) return null
  const { end, next } = calendar

  let sure: Bar[] = []
  let tail: Bar[] = []
  /** sure 之前的开盘时刻，只给画线定斜率用。 */
  let older: number[] = []
  let sureView: BarView = { bars: [] }
  let liveView: BarView = { bars: [] }
  let epoch = 0
  let loaded = false
  let online: { live: boolean; message: string | null; at: number } | null = null
  let error: { text: string; at: number } | null = null
  /** 最近一次拿到「现在的」数据的时刻。 */
  let fresh = now()
  let pushedAt = 0
  let loading: { abort: AbortController; at: number } | null = null
  let nextFetch = 0
  let tries = 0
  let fullWanted = false
  let retryFull = false
  let anchor: number | null = null
  let bottom = false
  /** 缺口：成功重取过几次、第一次见到是什么时候。 */
  const holes = new Map<string, { tries: number; at: number }>()
  let stop = () => {}
  let closed = false

  const accepted = (key: string) => {
    const hole = holes.get(key)
    return hole !== undefined && hole.tries >= ACCEPT_TRIES && now() - hole.at >= ACCEPT_MS
  }
  const holeKey = (a: number, b: number) => `${a}>${b}`
  const headKey = () => `head${older[0] ?? sure[0]?.time ?? 0}`
  const missing = (a: Bar, b: Bar) => calendar.known && end(a.time) < b.time && next(a.time) < b.time

  /** 一份 K 线里缺在哪几根前面。 */
  const holesOf = new WeakMap<BarView, { at: number; key: string }[]>()
  const holesIn = (view: BarView) => {
    let found = holesOf.get(view)
    if (!found) {
      const { bars } = view
      found = bars.flatMap((bar, at) =>
        at > 0 && missing(bars[at - 1]!, bar) ? [{ at, key: holeKey(bars[at - 1]!.time, bar.time) }] : [],
      )
      holesOf.set(view, found)
    }
    return found
  }

  const refreshViews = () => {
    if (sureView.bars !== sure) sureView = { bars: sure }
    liveView = { bars: tail.length === 0 ? [] : [...sure, ...tail] }
  }
  /** 最新的一根还盖得住现在：它正走着，或者下一根还没走完。 */
  const covers = (time: number) => !calendar.known || now() < end(next(time)) + CLOSE_GRACE_MS
  /** 刚收、还没确认的那一根什么时候收的；没有是 null。 */
  const overdueFrom = (): number | null => {
    const last = sure.at(-1)
    const waiting = calendar.known && last ? end(next(last.time)) : tail[0] ? end(tail[0].time) : null
    return waiting !== null && waiting + CLOSE_GRACE_MS <= now() ? waiting : null
  }

  // ---- 取 ----

  const ask = (limit: number, abort: AbortController, before?: number) =>
    feed.getBars({
      symbol,
      interval,
      limit,
      signal: abort.signal,
      ...(before === undefined ? {} : { end: before - 1 }),
      ...(adjust ? { adjust } : {}),
    })

  const fetchAll = async (abort: AbortController): Promise<Bar[]> => {
    const from = options.from() ?? now()
    const wanted = Math.ceil((now() - from) / step) + WARMUP_BARS
    const limit = Math.min(MAX_BARS, Math.max(MIN_BARS, wanted))
    let bars = await ask(limit, abort)
    bottom = false
    const target = Math.min(from, anchor ?? Infinity)
    for (let page = 0; page < MAX_PAGES && bars.length > 0 && bars[0]!.time > target; page++) {
      const first = bars[0]!.time
      const more = (await ask(MAX_BARS, abort, first)).filter((bar) => bar.time < first)
      if (more.length === 0) {
        bottom = true
        break
      }
      bars = [...more, ...bars]
    }
    return bars
  }

  /** 只留判得到的、够热身的那一截，更早的只留开盘时刻。 */
  const trim = () => {
    const from = options.from() ?? Infinity
    const at = sure.findIndex((bar) => bar.time >= from)
    const cut = Math.min(sure.length - MAX_BARS, (at === -1 ? sure.length : at) - WARMUP_BARS)
    if (cut < WARMUP_BARS) return
    if (anchor !== null) older = [...older, ...sure.slice(0, cut).map((bar) => bar.time)]
    sure = sure.slice(cut)
  }

  /** 取回来的并进去；对不上、要整个重取时返回 false。 */
  const merge = (bars: readonly Bar[], asked: number, full: boolean): boolean => {
    const settled = bars.filter((bar) => end(bar.time) + CLOSE_GRACE_MS <= asked)
    const open = bars.filter((bar) => end(bar.time) + CLOSE_GRACE_MS > asked)
    const known = new Map(sure.map((bar) => [bar.time, bar]))
    const lastSure = sure.at(-1)?.time ?? -Infinity
    const overlap = settled.filter((bar) => known.has(bar.time))
    const rewritten = overlap.some((bar) => !same(bar, known.get(bar.time)!))
    const inserted = settled.some((bar) => bar.time < lastSure && bar.time > sure[0]!.time && !known.has(bar.time))
    if (!full && (rewritten || inserted || (sure.length > 0 && overlap.length === 0))) return false

    let changed = false
    if (sure.length > 0 && (rewritten || inserted)) epoch++
    if (rewritten || sure.length === 0) {
      // 复权因子变了这类是整段都换：新旧不能拼在一起。
      changed = settled.length > 0
      if (changed) {
        sure = settled
        older = []
      }
    } else {
      // 接口偶尔少给几根：确认过的留着。
      for (const bar of settled) if (!known.has(bar.time)) known.set(bar.time, bar)
      changed = known.size > sure.length
      if (changed) sure = [...known.values()].sort((a, b) => a.time - b.time)
    }
    const last = sure.at(-1)?.time ?? -Infinity
    // 最后推来的那一下跟定下来的不一样：盘中看见的样子不是它收盘的样子。
    if (tail.some((bar) => bar.time <= last && known.has(bar.time) && bar.close !== known.get(bar.time)!.close)) epoch++
    const waiting = tail.filter((bar) => bar.time > last)
    for (const bar of open) {
      const at = waiting.findIndex((item) => item.time === bar.time)
      if (at === -1) waiting.push(bar)
      else if (pushedAt < asked) waiting[at] = bar
    }
    tail = waiting.filter((bar) => bar.time > last).sort((a, b) => a.time - b.time)
    if (full) {
      const keys = new Set([headKey(), ...holesIn({ bars: sure }).map(({ key }) => key)])
      for (const key of holes.keys()) if (!keys.has(key)) holes.delete(key)
      for (const key of keys) {
        const hole = holes.get(key)
        if (hole) hole.tries++
        else holes.set(key, { tries: 1, at: asked })
      }
    }
    if (sure[0]) older = older.filter((time) => time < sure[0]!.time)
    trim()
    refreshViews()
    if (changed) {
      tries = 0
      nextFetch = 0
    }
    const newest = Math.max(sure.at(-1)?.time ?? -Infinity, tail.at(-1)?.time ?? -Infinity)
    if (covers(newest)) fresh = now()
    return true
  }

  const load = (full: boolean) => {
    if (closed) return
    if (loading) {
      fullWanted ||= full
      return
    }
    const abort = new AbortController()
    const aborted = new Promise<never>((_resolve, reject) =>
      abort.signal.addEventListener('abort', () => reject(new Error('aborted'))),
    )
    const asked = now()
    loading = { abort, at: asked }
    fullWanted = false
    const last = sure.at(-1)
    const lag = last ? Math.ceil((asked - last.time) / step) : Infinity
    const whole = full || !loaded || lag > WARMUP_BARS
    if (whole) retryFull = false
    const failed = (text: string) => {
      if (whole) retryFull = true
      error = { text, at: error?.at ?? now() }
      nextFetch = now() + RETRY_MS
    }
    options.track(
      Promise.resolve()
        // 数据源不理会中止时也不能一直等着。
        .then(() => Promise.race([whole ? fetchAll(abort) : ask(lag + 10, abort), aborted]))
        .then(
          (bars) => {
            if (abort.signal.aborted) return
            loading = null
            if (bars.length === 0) {
              failed('')
              return
            }
            error = null
            tries++
            nextFetch = now() + (tries <= SOON_TRIES ? SOON_MS : RETRY_MS)
            const before = { sure, live: liveView.bars.at(-1) }
            if (!merge(bars, asked, whole)) {
              load(true)
              return
            }
            const first = !loaded
            loaded = true
            // 缺口认下来以后 K 线没变，也要接着判。
            if (first || whole || before.sure !== sure) options.onSure()
            const live = liveView.bars.at(-1)
            if (live && (whole || !before.live || before.live.time !== live.time || !same(before.live, live)))
              options.onLive()
            if (fullWanted) load(true)
          },
          (reason: unknown) => {
            if (abort.signal.aborted) return
            loading = null
            failed(textOf(reason))
          },
        ),
    )
  }

  const take = (bar: Bar) => {
    pushedAt = now()
    if (covers(bar.time)) fresh = now()
    const last = tail.at(-1) ?? sure.at(-1)
    const lastSure = sure.at(-1)
    if (loaded && lastSure && bar.time <= lastSure.time) {
      // 确认过的又推来一份不一样的：历史变了，整个重取。
      const known = sure.findLast((item) => item.time <= bar.time)
      if (known?.time !== bar.time || !same(known, bar)) load(true)
      return
    }
    if (last && missing(last, bar)) epoch++
    const at = tail.findIndex((item) => item.time === bar.time)
    if (at === tail.length - 1 && at >= 0) {
      if (same(tail[at]!, bar)) return
      tail = [...tail.slice(0, -1), bar]
    } else tail = [...tail.filter((item) => item.time !== bar.time), bar].sort((a, b) => a.time - b.time)
    refreshViews()
    // 迟到的更早一根：不是现在的样子。
    if (loaded && tail.at(-1) === bar) options.onLive()
  }

  return {
    step,
    end,
    next,
    loaded: () => loaded,
    epoch: () => epoch,
    sureView: () => sureView,
    liveView: () => liveView,
    start() {
      load(true)
      try {
        stop = feed.subscribeBars(
          { symbol, interval, ...(adjust ? { adjust } : {}) },
          (bar) => !closed && take(bar),
          (live, message) => {
            if (closed) return
            const back = live && online?.live === false
            if (!live && online?.live !== false) epoch++
            online = { live, message: textOf(message) || null, at: online?.live === live ? online.at : now() }
            // 断过又连上：缺的先补齐再判。
            if (!back) return
            epoch++
            tail = []
            refreshViews()
            load(true)
          },
          () => {
            if (closed) return
            epoch++
            load(true)
          },
        )
      } catch (reason) {
        online = { live: false, message: textOf(reason) || null, at: now() }
      }
    },
    tick() {
      const at = now()
      if (loading) {
        if (at - loading.at < FETCH_TIMEOUT_MS) return
        loading.abort.abort()
        loading = null
        retryFull = true
        error = { text: 'timeout', at: error?.at ?? at }
        nextFetch = at
      }
      if (!calendar.openAt(at) && error === null) fresh = at
      if (at < nextFetch) return
      if (retryFull || error !== null || !loaded) load(retryFull || !loaded)
      else if (overdueFrom() !== null) load(false)
      else if (calendar.openAt(at) && at - fresh >= POLL_MS) load(false)
    },
    close() {
      closed = true
      loading?.abort.abort()
      stop()
    },
    fault() {
      if (online?.live === false)
        return { code: 'offline', since: online.at, ...(online.message ? { detail: online.message } : {}) }
      if (error) return { code: 'history', since: error.at, ...(error.text ? { detail: error.text } : {}) }
      if (!loaded) return { code: 'loading' }
      if (now() - fresh > STALE_MS) return { code: 'stale', since: fresh }
      const overdue = overdueFrom()
      return overdue !== null && now() - overdue > OVERDUE_MS ? { code: 'stale', since: overdue } : null
    },
    gapBefore(view, i, deep) {
      const stuck = (key: string) => {
        if (accepted(key)) return false
        retryFull = true
        return true
      }
      if (i === 0) return stuck(headKey())
      return holesIn(view).some(({ at, key }) => (deep ? at <= i : at === i) && stuck(key))
    },
    wantHead() {
      if (!accepted(headKey())) retryFull = true
    },
    headSettled: () => accepted(headKey()),
    reach(time) {
      const first = older[0] ?? sure[0]?.time
      if (first === undefined) return null
      if (time >= sure[0]!.time) return []
      if (first <= time || (bottom && anchor !== null && time >= anchor)) return older
      if (anchor === null || time < anchor) {
        anchor = time
        retryFull = true
        nextFetch = 0
      }
      return null
    },
  }
}

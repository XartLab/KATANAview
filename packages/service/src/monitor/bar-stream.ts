// SPDX-License-Identifier: AGPL-3.0-only
// 判提醒用的一条 K 线流（#1991）：同一「品种 + 周期 + 复权」的提醒共用。分两截：
// - sure 是确认过的：收盘以后又按历史接口取到过的。收盘判定只看它。
// - tail 是推来的、还没确认的（正在走的那根，和刚收、还没重取的）。盘中判定只在直播推来正在走的那根时看 sure 加 tail。
// 盘中判定是拿这一笔跟上一笔比，中间断过、静过、历史补过或改过就不能比：都走 restart，换一段连续观察，下一笔只记样子。
// 每根收盘以后重取一次；中间缺了、取失败了、该来的没来，都一直重试，并写明现在为什么没在看。
// 连着没有以推送为准：接口取得到不等于推送还活着。收盘判定只要接口还给得出刚收的那根就照样判，写明靠定时取数。

import type { Hole, WatchFault } from '@katanaview/alerts'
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
/** 这么久没有推送就主动取一次，跟接口对一下是真没动静还是推送断了（起步值）。 */
export const POLL_MS = 60_000
/** 开市时间里这么久没有推送、接口也证明不了是真没动静，就算没在监控（起步值：主动取一次，再加取数的时间）。 */
export const STALE_MS = POLL_MS + 30_000
/** 收了盘的那一根这么久还确认不了，也算（起步值）。 */
const OVERDUE_MS = 60_000
/** 一次取数最多等这么久（起步值）。 */
const FETCH_TIMEOUT_MS = 30_000
/** 缺的那根一直取不到：连着这么多次都取成功、每次都有缺口两侧的 K 线、就是没有中间那根，又过了这么久，才当作那段时间没有成交，接着往后判（起步值）。 */
const ACCEPT_TRIES = 5
export const ACCEPT_MS = 5 * 60_000

export type BarView = { bars: readonly Bar[] }

export type Gap = Hole & { at: number }

export type BarStream = {
  step: number
  end: (time: number) => number
  next: (time: number) => number
  start(): void
  /** 每秒一次。 */
  tick(): void
  close(): void
  loaded(): boolean
  /** K 线拿不拿得到。pushOnly 是只比这一笔和上一笔的盘中判定：推送来过就行，历史取不到不碍事。 */
  fault(pushOnly: boolean): WatchFault | null
  /** 拿得到，但该来的没来；收盘判定的推送断了、定时取数还行是 polling，照样在判。 */
  stale(pushOnly: boolean): WatchFault | null
  /** 第几段连续观察（不同的流也不会重号，换了源也就换了段）。 */
  epoch(): number
  sureView(): BarView
  /** 没有推来的就是空的。 */
  liveView(): BarView
  /** 第 i 根前面缺没缺 K 线。deep 是连更早的一起看：指标的值受更早缺的影响。缺的会一直重取。 */
  gapBefore(view: BarView, i: number, deep: boolean): boolean
  /** 缺在哪几处：第 at 根前面，after、before 是两侧的开盘时刻。 */
  gaps(view: BarView): readonly Gap[]
  /** 开头不够热身：一直往前取。 */
  wantHead(): void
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
  /** 直播推来了正在走的那根的一笔（liveView 的最后一根）。取回来的、补来的、早就收了的都不算。 */
  onPush: () => void
}

const textOf = (value: unknown): string => {
  if (value instanceof Error) return value.message
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && 'message' in value && typeof value.message === 'string')
    return value.message
  return ''
}

/** 判定用得到的每一样都一样。主动买的量不是每个接口都给：两边都有才比。 */
const same = (a: Bar, b: Bar) =>
  a.open === b.open &&
  a.high === b.high &&
  a.low === b.low &&
  a.close === b.close &&
  a.volume === b.volume &&
  (a.buyVolume === undefined || b.buyVolume === undefined || a.buyVolume === b.buyVolume)

/** 每一段连续观察一个号，几条流共用一个计数。 */
let epochs = 0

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
  let epoch = ++epochs
  /** 上一笔盘中推送时看到的 K 线；这一段还没有过是空的。 */
  let basis: readonly Bar[] = []
  /** 确认过的又推来一份改正的，接口还没跟上：盘中先按改正的看。 */
  const fixes = new Map<number, Bar>()
  let loaded = false
  let online: { live: boolean; message: string | null; at: number } | null = null
  let error: { text: string; at: number } | null = null
  /** 最近一次知道推送还活着的时刻。 */
  let fresh = now()
  /** 已经判为静默，还没恢复。 */
  let silent = false
  let pushedAt = 0
  /** 最近一次取成功的那次是什么时候去取的。 */
  let askedAt = -Infinity
  /** 这次连上以后最后推来的那一笔：拿它跟接口对，看推送还活着没有。 */
  let pushed: Bar | null = null
  let loading: { abort: AbortController; at: number } | null = null
  let nextFetch = 0
  let tries = 0
  let fullWanted = false
  let retryFull = false
  let anchor: number | null = null
  let bottom = false
  /** 缺口：连着成功取了几次都没有、从什么时候数起。放行了的一直留着。 */
  const holes = new Map<string, { tries: number; at: number }>()
  let stop = () => {}
  let closed = false

  const accepted = (key: string) => {
    const hole = holes.get(key)
    return hole !== undefined && hole.tries >= ACCEPT_TRIES && now() - hole.at >= ACCEPT_MS
  }
  const holeKey = (a: number, b: number) => `${a}>${b}`
  /** 取失败了：还没放行的重新数。 */
  const recount = () => {
    for (const key of holes.keys()) if (!accepted(key)) holes.delete(key)
  }
  /** 盘中从头看起，只有这一个入口：断线、重连、静默、补来历史、已收的根被改正。 */
  const restart = () => {
    epoch = ++epochs
    basis = []
  }
  /** 静默太久：恢复以后的第一笔不能跟之前的比。 */
  const checkSilence = () => {
    if (silent || now() - fresh <= STALE_MS) return
    silent = true
    restart()
  }
  /** 知道推送还活着。 */
  const alive = () => {
    checkSilence()
    fresh = now()
    silent = false
  }
  const headKey = () => `head${older[0] ?? sure[0]?.time ?? 0}`
  const missing = (a: Bar, b: Bar) => calendar.known && end(a.time) < b.time && next(a.time) < b.time

  /** 一份 K 线里缺在哪几根前面。 */
  const holesOf = new WeakMap<BarView, Gap[]>()
  const holesIn = (view: BarView) => {
    let found = holesOf.get(view)
    if (!found) {
      const { bars } = view
      found = bars.flatMap((bar, at) =>
        at > 0 && missing(bars[at - 1]!, bar) ? [{ at, after: bars[at - 1]!.time, before: bar.time }] : [],
      )
      holesOf.set(view, found)
    }
    return found
  }

  const refreshViews = () => {
    if (sureView.bars !== sure) sureView = { bars: sure }
    const known = fixes.size === 0 ? sure : sure.map((bar) => fixes.get(bar.time) ?? bar)
    liveView = { bars: tail.length === 0 ? [] : [...known, ...tail] }
  }
  /** 这一根现在正走着（刚收的几秒里也算）。 */
  const running = (time: number) => !calendar.known || now() < end(time) + CLOSE_GRACE_MS
  /** 上一笔盘中推送以后，已收的根变过没有：改了、补进来了。没有成交的空根后来才出现不算。 */
  const revised = () => {
    const [first, last] = [basis[0], basis.at(-1)]
    if (!first || !last) return false
    const before = new Map(basis.map((bar) => [bar.time, bar]))
    return [...sure, ...tail].some((item) => {
      const bar = fixes.get(item.time) ?? item
      if (bar.time < first.time || (bar.time >= last.time && running(bar.time))) return false
      const was = before.get(bar.time)
      return was ? !same(was, bar) : bar.time < last.time || bar.volume !== 0
    })
  }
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
    // 还没放行的缺口两侧都要取到，才数得了它。
    const oldest = holesIn({ bars: sure }).find(({ after, before }) => !accepted(holeKey(after, before)))
    const target = Math.min(from, anchor ?? Infinity, oldest?.after ?? Infinity)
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
    const before = new Map(sure.map((bar) => [bar.time, bar]))
    const known = new Map(before)
    const lastSure = sure.at(-1)?.time ?? -Infinity
    const overlap = settled.filter((bar) => known.has(bar.time))
    const rewritten = overlap.some((bar) => !same(bar, known.get(bar.time)!))
    const inserted = settled.some((bar) => bar.time < lastSure && bar.time > sure[0]!.time && !known.has(bar.time))
    if (!full && (rewritten || inserted || (sure.length > 0 && overlap.length === 0))) return false

    let changed = false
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
    const waiting = tail.filter((bar) => bar.time > last)
    for (const bar of open) {
      const at = waiting.findIndex((item) => item.time === bar.time)
      if (at === -1) waiting.push(bar)
      else if (pushedAt < asked) waiting[at] = bar
    }
    tail = waiting.filter((bar) => bar.time > last).sort((a, b) => a.time - b.time)
    // 接口给了新的说法，改正的那份就不用留了。
    for (const [time, fix] of fixes) {
      const bar = sure.find((item) => item.time === time)
      if (!bar || same(bar, fix) || !same(bar, before.get(time)!)) fixes.delete(time)
    }
    if (revised()) restart()
    const got = new Set(settled.map((bar) => bar.time))
    const count = (key: string, seen: boolean) => {
      const hole = holes.get(key)
      if (seen && hole) hole.tries++
      else if (seen) holes.set(key, { tries: 1, at: asked })
      // 整段都取了、两侧却没给全：这一次不算数，重新数。
      else if (full && !accepted(key)) holes.delete(key)
    }
    const found = holesIn({ bars: sure })
    for (const { after, before } of found) count(holeKey(after, before), got.has(after) && got.has(before))
    if (full && sure[0]) count(headKey(), got.has(sure[0].time))
    const keys = new Set([headKey(), ...found.map(({ after, before }) => holeKey(after, before))])
    for (const key of holes.keys()) if (!keys.has(key)) holes.delete(key)
    if (sure[0]) older = older.filter((time) => time < sure[0]!.time)
    trim()
    refreshViews()
    if (changed) {
      tries = 0
      nextFetch = 0
    }
    // 正走着的那根，接口给的跟最后推来的一样、或者还没有成交：是真没动静，不是推送断了。
    const current = open.at(-1)
    // 不知道什么时候开市的，不拿没动静说事。
    if (!calendar.known) alive()
    else if (current && running(current.time))
      if (current.volume === 0 || (pushed?.time === current.time && same(pushed, current))) alive()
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
      recount()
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
            askedAt = asked
            tries++
            nextFetch = now() + (tries <= SOON_TRIES ? SOON_MS : RETRY_MS)
            const before = sure
            if (!merge(bars, asked, whole)) {
              load(true)
              return
            }
            const first = !loaded
            loaded = true
            // 缺口认下来以后 K 线没变，也要接着判。
            if (first || whole || before !== sure) options.onSure()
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

  const take = (bar: Bar, backfill: boolean) => {
    checkSilence()
    // 补来的比直播慢一步：正在走的那根已经有直播的了。
    if (backfill && pushed?.time === bar.time) return
    if (!backfill) {
      pushedAt = now()
      if (running(bar.time)) alive()
    }
    const lastSure = sure.at(-1)
    if (loaded && lastSure && bar.time <= lastSure.time) {
      const known = sure.find((item) => item.time === bar.time)
      if (known && same(fixes.get(bar.time) ?? known, bar)) return
      // 确认过的又推来一份不一样的：历史变了，整个重取。
      if (known) fixes.set(bar.time, bar)
      restart()
      refreshViews()
      load(true)
      return
    }
    const last = tail.at(-1)
    const live = !backfill && running(bar.time) && (!last || bar.time >= last.time)
    if (!live) {
      const known = tail.find((item) => item.time === bar.time)
      if (known && same(known, bar)) return
      restart()
    }
    tail = [...tail.filter((item) => item.time !== bar.time), bar].sort((a, b) => a.time - b.time)
    refreshViews()
    if (!live) return
    pushed = bar
    basis = liveView.bars
    options.onPush()
  }

  const offline = (): WatchFault | null =>
    online?.live === false
      ? { code: 'offline', since: online.at, ...(online.message ? { detail: online.message } : {}) }
      : null
  /** 不靠推送也拿得到：断了以后取成功过，开市时间里还得是刚取的。 */
  const polled = () =>
    loaded &&
    error === null &&
    askedAt >= (online?.live === false ? online.at : 0) &&
    (now() - askedAt <= STALE_MS || !calendar.openAt(now()))
  const broken = (): WatchFault | null =>
    error ? { code: 'history', since: error.at, ...(error.text ? { detail: error.text } : {}) } : null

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
          (bar, backfill = false) => !closed && take(bar, backfill),
          (live, message) => {
            if (closed) return
            const back = live && online?.live === false
            const lost = !live && online?.live !== false
            if (lost || back) {
              restart()
              pushed = null
            }
            online = { live, message: textOf(message) || null, at: online?.live === live ? online.at : now() }
            // 推送断了：马上问一次接口，还取得到就靠它。
            if (lost && loaded) load(false)
            // 断过又连上：缺的先补齐再判。
            if (!back) return
            alive()
            tail = []
            fixes.clear()
            refreshViews()
            load(true)
          },
          () => {
            if (closed) return
            restart()
            load(true)
          },
        )
      } catch (reason) {
        online = { live: false, message: textOf(reason) || null, at: now() }
      }
    },
    tick() {
      const at = now()
      checkSilence()
      if (loading) {
        if (at - loading.at < FETCH_TIMEOUT_MS) return
        loading.abort.abort()
        loading = null
        retryFull = true
        recount()
        error = { text: 'timeout', at: error?.at ?? at }
        nextFetch = at
      }
      if (!calendar.openAt(at) && error === null) alive()
      if (at < nextFetch) return
      if (retryFull || error !== null || !loaded) load(retryFull || !loaded)
      else if (overdueFrom() !== null) load(false)
      else if (calendar.openAt(at) && Math.min(at - fresh, at - askedAt) >= POLL_MS) load(false)
    },
    close() {
      closed = true
      loading?.abort.abort()
      stop()
    },
    fault: (pushOnly) =>
      (pushOnly || !polled() ? offline() : null) ??
      (pushOnly && (loaded || pushedAt > 0) ? null : (broken() ?? (loaded ? null : { code: 'loading' }))),
    stale(pushOnly) {
      const quiet = now() - fresh > STALE_MS
      if (pushOnly) return quiet ? { code: 'stale', since: fresh } : null
      const overdue = overdueFrom()
      if (overdue !== null && now() - overdue > OVERDUE_MS) return { code: 'stale', since: overdue }
      const down = offline()
      if (!quiet && !down) return null
      return polled() ? { code: 'polling', since: down?.since ?? fresh } : { code: 'stale', since: fresh }
    },
    gapBefore(view, i, deep) {
      const stuck = (key: string) => {
        if (accepted(key)) return false
        retryFull = true
        return true
      }
      if (i === 0) return stuck(headKey())
      return holesIn(view).some(({ at, after, before }) => (deep ? at <= i : at === i) && stuck(holeKey(after, before)))
    },
    wantHead() {
      retryFull = true
    },
    gaps: holesIn,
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

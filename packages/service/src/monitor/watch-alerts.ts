// SPDX-License-Identifier: AGPL-3.0-only
// 按 K 线判定的提醒（#1991：指标、画线、策略信号）：给每个「品种 + 周期 + 复权」订一条 K 线，算出提醒看的那条线，交给 @katanaview/alerts 判。
// 页面关着照常跑。几条规矩：
// - 「已收盘」只认收了的 K 线：后面来了新的一根，或到点以后重新取过一次、确认这一根不再变；正在走的那根只给选了「实时」的看。
// - 判断到哪一根随提醒存着（seen）：重启、断线回来先把缺的 K 线补齐，再从下一根接着看，不重复也不漏。
// - 收盘很久以后才判断到的（停机、断线期间的）不当成刚发生：一条提醒合成一条，记次数和头尾（missed）。
// - 算不出来（脚本坏了、行情断了、取不到 K 线）不往前推进度，写明现在没在看（fault），好了以后补看。

import {
  isSignal,
  judgeClosed,
  judgeLive,
  holdsAt,
  lineValues,
  type AlertHit,
  type AlertSeries,
  type AlertWatch,
  type PriceAlert,
  type WatchData,
  type WatchFault,
} from '@katanaview/alerts'
import type { Bar } from '@katanaview/market/datafeed'
import { frameMs, parseFrame } from '@katanaview/market/frames'
import { bucketEnd, bucketRule } from '@katanaview/market/resample'
import { computeWatchSeries, studyDef } from '@katanaview/market/studies'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { packBars, type ScriptRun } from '../research/script-runner.ts'

export type WatchedAlert = PriceAlert & { watch: AlertWatch }
export const isWatched = (alert: PriceAlert): alert is WatchedAlert => alert.watch !== undefined

/** 判定要跑的脚本运行器（research/script-runner.ts）；线程里挨个跑。 */
export type AlertScripts = {
  run(source: string, bars: Float64Array, slots: number, inputs: Float64Array): Promise<ScriptRun>
}

/** 一条提醒这一轮的结果：判断到哪一根、响了什么。armedAt 对不上（中途改过）的作废。 */
export type WatchResult = { id: string; armedAt: number; bar: number | null; hits: AlertHit[] }

export type WatchAlertsOptions = {
  now: () => number
  /** 现在生效的（带 watch 的）提醒，每次都读新的。 */
  alerts: () => readonly WatchedAlert[]
  feedOf: (symbol: string) => { id: string; feed: ServedFeed } | null
  scripts: AlertScripts
  commit: (results: readonly WatchResult[]) => void
  /** 某条提醒看不了了、又能看了：只在变化时叫一次。 */
  onFault?: (alert: WatchedAlert, fault: WatchFault | null) => void
  log?: (message: string, error?: unknown) => void
}

export type WatchAlerts = {
  /** 提醒或数据源变了：该订的订、该退的退、改过的重判。 */
  sync(): void
  /** 每秒一次：到点收盘的、该重试的。 */
  tick(): void
  fault(alert: PriceAlert): WatchFault | null
  /** 等在飞的取数与脚本都完（测试用）。 */
  settled(): Promise<void>
  close(): void
}

/** 载入多少根：指标的热身和断线时能往回补的都靠它。起步值；周期小的不少于两天（当日累加的 VWAP 要从 0 点算起），封顶 3000 根。 */
const MIN_BARS = 1000
const MAX_BARS = 3000
const TWO_DAYS = 2 * 86_400_000
const barsFor = (step: number) => Math.min(MAX_BARS, Math.max(MIN_BARS, Math.ceil(TWO_DAYS / step)))
/** 到点以后等这么久再去确认最后一根：交易所的最后一笔推送、撮合入库要一点时间（起步值）。 */
export const CLOSE_GRACE = 3000
/** 取 K 线失败隔多久再试（起步值）。 */
export const RETRY_MS = 15_000
/** 收盘以后超过这么久才判断到的，算错过的，不当成刚发生（起步值：正常几秒内就判完）。 */
export const LATE_MS = 60_000
const DAY = 86_400_000
/** 沪深京 15:00 收盘（各交易所交易规则），北京时间是 UTC+8；多等 5 分钟让数据源把收盘价落定（起步值）。 */
const CN_CLOSE = 7 * 3_600_000 + 5 * 60_000
const CN_VENUES = new Set(['SH', 'SZ', 'BJ'])

/** 一根 K 线什么时候收盘。A 股的日线、周线按交易所收盘算，不等到 UTC 换日（北京时间早上 8 点）。 */
export function closeTimeOf(symbol: string, interval: string): ((time: number) => number) | null {
  const frame = parseFrame(interval)
  if (!frame) return null
  const rule = bucketRule(frame)
  if (CN_VENUES.has(symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase())) {
    if (frame.unit === 'D') return (time) => bucketEnd(time, rule) - DAY + CN_CLOSE
    // 周线到周五收盘。
    if (frame.unit === 'W') return (time) => bucketEnd(time, rule) - 3 * DAY + CN_CLOSE
  }
  return (time) => bucketEnd(time, rule)
}

type Stream = {
  key: string
  symbol: string
  interval: string
  source: string
  feed: ServedFeed
  end: (time: number) => number
  step: number
  bars: Bar[]
  /** 正在取数时推来的 K 线，取回来以后盖上去。 */
  pushed: Bar[]
  /** 到这一刻为止收盘的 K 线都确认过了（收盘满 CLOSE_GRACE 以后取过一次）。 */
  sure: number
  live: boolean | null
  loaded: boolean
  loading: AbortController | null
  /** 取数途中又断过、又要重取。 */
  again: boolean
  retryAt: number
  error: string | null
  message: string | null
  stop: () => void
}

const textOf = (value: unknown): string => {
  if (value instanceof Error) return value.message
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && 'message' in value && typeof value.message === 'string')
    return value.message
  return ''
}

/** 把一批 K 线并进去：同一时刻的换成新的，按时间排好，只留最近 max 根。 */
export function mergeBars(old: readonly Bar[], more: readonly Bar[], max: number): Bar[] {
  const first = more[0]
  if (!first) return [...old]
  const last = old.at(-1)
  if (!last || first.time > last.time) return [...old, ...more].slice(-max)
  const all = new Map(old.map((bar) => [bar.time, bar]))
  for (const bar of more) all.set(bar.time, bar)
  return [...all.values()].sort((a, b) => a.time - b.time).slice(-max)
}

/** 判的那一刻的 K 线：跑脚本的工夫里又来的不算进来。 */
type Moment = Pick<Stream, 'bars' | 'sure' | 'end' | 'step'>

type Computed = (number | null)[] | WatchFault
const isFault = (value: unknown): value is WatchFault => typeof value === 'object' && value !== null && 'code' in value

export function createWatchAlerts(options: WatchAlertsOptions): WatchAlerts {
  const { now } = options
  const log = options.log ?? (() => {})
  const streams = new Map<string, Stream>()
  const faults = new Map<string, WatchFault>()
  /** 提醒（id + armedAt）在它生效的那一根里见过「还没穿过」没有；重启后第一次碰到、以前判过的当见过。 */
  const calm = new Map<string, boolean>()
  const busy = new Map<string, 'running' | 'again'>()
  const inflight = new Set<Promise<unknown>>()
  let closed = false

  const track = (work: Promise<unknown>) => {
    const run = work.catch((error: unknown) => log('indicator alert: judging failed', error))
    inflight.add(run)
    void run.finally(() => inflight.delete(run))
  }
  const keyOf = (alert: WatchedAlert, source: string) =>
    [alert.symbol, alert.watch.interval, alert.watch.adjust ?? '', source].join('|')
  const markOf = (alert: WatchedAlert) => `${alert.id}|${alert.armedAt}`

  const setFault = (alert: WatchedAlert, fault: WatchFault | null) => {
    const before = faults.get(alert.id) ?? null
    if (before?.code === fault?.code && before?.detail === fault?.detail) return
    if (fault) faults.set(alert.id, fault)
    else faults.delete(alert.id)
    if (before?.code !== fault?.code) options.onFault?.(alert, fault)
  }

  const streamOf = (alert: WatchedAlert): Stream | null => {
    const found = options.feedOf(alert.symbol)
    return found ? (streams.get(keyOf(alert, found.id)) ?? null) : null
  }
  const alertsOn = (stream: Stream) =>
    options.alerts().filter((alert) => alert.status === 'active' && streamOf(alert) === stream)

  // ---- 算线 ----

  const scriptSeries = (series: Extract<AlertSeries, { source: string }>, run: ScriptRun, length: number): Computed => {
    if (!run.ok) return { code: 'script', detail: run.error }
    if (series.kind === 'script') {
      const values = run.outputs[series.output]
      if (!values) return { code: 'script' }
      return Array.from(values, (value) => (Number.isFinite(value) ? value : null))
    }
    const values = Array.from({ length }, (): number | null => null)
    // 有的脚本条件成立期间每根都喊一次：已经在这个方向上的不算新信号，没有仓位时的平仓也不算（跟图上只画成交了的箭头一致）。
    let side = 0
    for (const intent of run.intents) {
      const to = intent.kind === 'entry' ? intent.direction : 0
      if (to === side) continue
      side = to
      const kind = to === 1 ? 'long' : to === -1 ? 'short' : 'exit'
      if (series.pick === 'any' || series.pick === kind) values[intent.bar] = 1
    }
    return values
  }

  /** 一条线的值；脚本要等线程，别的当场算完（当场判，不会漏掉两次推送之间的变化）。 */
  const compute = (series: AlertSeries, bars: readonly Bar[], step: number): Computed | Promise<Computed> => {
    switch (series.kind) {
      case 'price':
        return bars.map((bar) => bar.close)
      case 'study': {
        const def = studyDef(series.study)
        const values = def ? computeWatchSeries(def, bars, series.inputs, series.plot, step) : null
        // 标记一次都没出现过时也是一整段空的，跟「没有这条线」不同：后者才是算不了。
        return values ?? { code: 'study' }
      }
      case 'script':
      case 'strategy':
        return options.scripts
          .run(series.source, packBars(bars), series.slots, Float64Array.from(series.inputs))
          .then((run) => scriptSeries(series, run, bars.length))
    }
  }

  const dataOf = (
    alert: WatchedAlert,
    moment: Moment,
    left: Computed,
    right: Computed | null,
  ): WatchData | WatchFault => {
    if (isFault(left)) return left
    if (isFault(right)) return right
    const times = moment.bars.map((bar) => bar.time)
    const empty = (values: readonly (number | null)[]) => values.every((value) => value === null)
    const { line } = alert.watch
    if (!isSignal(alert.watch.left) && alert.condition !== 'signal' && (empty(left) || (right && empty(right))))
      return { code: 'novalue' }
    if (right) return { times, left, lower: right }
    if (line) return { times, left, ...lineValues(line, times, moment.step) }
    const fill = (value: number) => Array.from({ length: times.length }, () => value)
    return { times, left, lower: fill(alert.price), ...(alert.upper === null ? {} : { upper: fill(alert.upper) }) }
  }

  // ---- 判 ----

  const hitOf = (alert: WatchedAlert, data: WatchData, bars: readonly Bar[], i: number): AlertHit => ({
    id: alert.id,
    at: now(),
    last: bars[i]!.close,
    watch: {
      label: alert.watch.label,
      ...(alert.watch.against ? { against: alert.watch.against } : {}),
      interval: alert.watch.interval,
      timing: alert.watch.timing,
      bar: data.times[i]!,
      value: alert.condition === 'signal' ? null : (data.left[i] ?? null),
      bound: alert.condition === 'signal' ? null : (data.lower[i] ?? null),
    },
  })

  const decide = (alert: WatchedAlert, { bars, sure, end }: Moment, data: WatchData): WatchResult => {
    const last = data.times.length - 1
    // 收了几根：最后一根以前的都收了；最后一根要到点以后确认过才算。
    const done = last >= 0 && end(data.times[last]!) <= sure ? last + 1 : last
    const mark = markOf(alert)
    const quiet = calm.get(mark) ?? alert.watch.seen !== null
    const indexes = judgeClosed(alert, data, done, end, quiet)
    const late = indexes.filter((i) => now() - end(data.times[i]!) > LATE_MS)
    const hits = indexes.filter((i) => !late.includes(i)).map((i) => hitOf(alert, data, bars, i))
    if (late.length > 0) {
      const { seen } = alert.watch
      const start = data.times[0]!
      const from = data.times[late[0]!]!
      const to = data.times[late.at(-1)!]!
      const hit = hitOf(alert, data, bars, late.at(-1)!)
      const partial = seen === null ? alert.armedAt < start : seen < start
      hits.unshift({ ...hit, watch: { ...hit.watch!, missed: { count: late.length, from, to, partial } } })
    }
    if (done === last && !(alert.repeat === 'once' && hits.length > 0)) {
      // 「仅一次」「到期」之外，正在走的这根：实时的当场判。
      if (alert.expiresAt === null || now() <= alert.expiresAt)
        if (judgeLive(alert, data, end, quiet)) hits.push(hitOf(alert, data, bars, last))
    }
    calm.set(mark, quiet || holdsAt(alert, data, last) === false)
    return { id: alert.id, armedAt: alert.armedAt, bar: data.times[done - 1] ?? null, hits }
  }

  const finish = (alert: WatchedAlert, stream: Stream, moment: Moment, data: WatchData | WatchFault) => {
    if (isFault(data)) {
      setFault(alert, data)
      return
    }
    const to = alert.watch.line?.to ?? null
    const over = to !== null && (data.times.at(-1) ?? 0) > to
    setFault(alert, faultOf(stream) ?? (over ? { code: 'ended' } : null))
    const result = decide(alert, moment, data)
    if (result.hits.length > 0 || (result.bar !== null && result.bar !== alert.watch.seen)) options.commit([result])
  }

  const judge = (alert: WatchedAlert, stream: Stream) => {
    const { watch } = alert
    const { bars, sure, end, step } = stream
    const moment: Moment = { bars, sure, end, step }
    const left = compute(watch.left, bars, stream.step)
    const right = watch.right ? compute(watch.right, bars, stream.step) : null
    if (!(left instanceof Promise) && !(right instanceof Promise)) {
      finish(alert, stream, moment, dataOf(alert, moment, left, right))
      return
    }
    const mark = markOf(alert)
    if (busy.has(mark)) {
      busy.set(mark, 'again')
      return
    }
    busy.set(mark, 'running')
    track(
      Promise.all([left, right])
        .then(([a, b]) => {
          // 跑脚本的工夫里提醒可能改了、停了，K 线也可能又来了几根：拿跑的时候那一份判，进度也只推到那里。
          const current = options.alerts().find((item) => item.id === alert.id)
          if (closed || !current || markOf(current) !== mark || current.status !== 'active') return
          finish(current, stream, moment, dataOf(current, moment, a, b))
        })
        .finally(() => {
          const again = busy.get(mark) === 'again'
          busy.delete(mark)
          const current = options.alerts().find((item) => item.id === alert.id)
          if (again && !closed && current?.status === 'active' && streams.get(stream.key) === stream && stream.loaded)
            judge(current, stream)
        }),
    )
  }

  const judgeAll = (stream: Stream, only: (alert: WatchedAlert) => boolean = () => true) => {
    if (!stream.loaded || stream.bars.length === 0) return
    for (const alert of alertsOn(stream)) if (only(alert)) judge(alert, stream)
  }

  // ---- 取 K 线 ----

  const faultOf = (stream: Stream): WatchFault | null => {
    if (stream.live === false) return { code: 'offline', ...(stream.message ? { detail: stream.message } : {}) }
    if (stream.error !== null) return { code: 'history', detail: stream.error }
    if (!stream.loaded) return { code: 'loading' }
    return null
  }
  const showFault = (stream: Stream) => {
    const fault = faultOf(stream)
    if (fault) for (const alert of alertsOn(stream)) setFault(alert, fault)
  }

  const load = (stream: Stream) => {
    if (stream.loading) {
      stream.again = true
      return
    }
    const abort = new AbortController()
    stream.loading = abort
    stream.pushed = []
    const asked = now()
    const limit = barsFor(stream.step)
    const adjust = stream.key.split('|')[2] as '' | 'forward' | 'backward'
    track(
      stream.feed
        .getBars({
          symbol: stream.symbol,
          interval: stream.interval,
          limit,
          signal: abort.signal,
          ...(adjust ? { adjust } : {}),
        })
        .then(
          (bars) => {
            if (abort.signal.aborted) return
            // 取回来的够往回补：整个换掉（中间不会剩下补不上的缺口）；途中推来的那几根比取回来的新，盖上去。
            const last = bars.at(-1)?.time ?? 0
            const pushed = stream.pushed.filter((bar) => bar.time >= last)
            stream.bars = mergeBars(bars, pushed, limit)
            stream.loaded = true
            stream.error = null
            stream.sure = Math.max(stream.sure, asked - CLOSE_GRACE)
          },
          (error: unknown) => {
            if (abort.signal.aborted) return
            stream.error = textOf(error) || 'failed'
            stream.retryAt = now() + RETRY_MS
          },
        )
        .then(() => {
          if (abort.signal.aborted) return
          stream.loading = null
          if (stream.again) {
            stream.again = false
            load(stream)
            return
          }
          if (stream.error === null) judgeAll(stream)
          showFault(stream)
        }),
    )
  }

  const take = (stream: Stream, bar: Bar) => {
    if (stream.loading) stream.pushed.push(bar)
    const last = stream.bars.at(-1)
    stream.bars = mergeBars(stream.bars, [bar], barsFor(stream.step))
    if (!stream.loaded || stream.loading) return
    if (last && bar.time > last.time) {
      // 中间空了：可能是休市、没有成交，也可能是漏推的，取一次才知道。
      if (stream.end(last.time) < bar.time) load(stream)
      else judgeAll(stream)
    } else if (last && bar.time < last.time) judgeAll(stream)
    else judgeAll(stream, (alert) => alert.watch.timing === 'live')
  }

  const open = (alert: WatchedAlert, source: { id: string; feed: ServedFeed }): Stream | null => {
    const { interval, adjust } = alert.watch
    const end = closeTimeOf(alert.symbol, interval)
    if (!end) return null
    const stream: Stream = {
      key: keyOf(alert, source.id),
      symbol: alert.symbol,
      interval,
      source: source.id,
      feed: source.feed,
      end,
      // 月线没有固定长度；斜线往右延长时按平均月长走（跟图上没有 K 线的那一段一样是估的）。
      step: frameMs(interval) ?? 30.4375 * DAY * (parseFrame(interval)?.n ?? 1),
      bars: [],
      pushed: [],
      sure: 0,
      live: null,
      loaded: false,
      loading: null,
      again: false,
      retryAt: 0,
      error: null,
      message: null,
      stop: () => {},
    }
    streams.set(stream.key, stream)
    load(stream)
    try {
      stream.stop = source.feed.subscribeBars(
        { symbol: stream.symbol, interval, ...(adjust ? { adjust } : {}) },
        (bar) => take(stream, bar),
        (live, message) => {
          const back = live && stream.live === false
          stream.live = live
          stream.message = live ? null : textOf(message) || null
          // 断过又连上：缺的先补齐再判。
          if (back) load(stream)
          else showFault(stream)
        },
        () => load(stream),
      )
    } catch (error) {
      stream.live = false
      stream.message = textOf(error) || null
    }
    return stream
  }

  const shut = (stream: Stream) => {
    stream.loading?.abort()
    stream.stop()
    streams.delete(stream.key)
  }

  /** 上次 sync 时每条提醒的样子：新来的、改过的才重判。 */
  const known = new Set<string>()

  return {
    sync() {
      const alerts = options.alerts().filter((alert) => alert.status === 'active')
      const wanted = new Set<string>()
      for (const alert of alerts) {
        const source = options.feedOf(alert.symbol)
        if (!source) {
          setFault(alert, { code: 'source' })
          continue
        }
        const key = keyOf(alert, source.id)
        wanted.add(key)
        const fresh = !known.has(markOf(alert))
        if (!fresh && streams.has(key)) continue
        const stream = streams.get(key) ?? open(alert, source)
        if (!stream) {
          setFault(alert, { code: 'history', detail: alert.watch.interval })
          continue
        }
        const fault = faultOf(stream)
        setFault(alert, fault)
        if (stream.loaded && !stream.loading) judge(alert, stream)
      }
      for (const [key, stream] of streams) if (!wanted.has(key)) shut(stream)
      const marks = new Set(alerts.map(markOf))
      const ids = new Set(alerts.map((alert) => alert.id))
      known.clear()
      for (const mark of marks) known.add(mark)
      for (const mark of calm.keys()) if (!marks.has(mark)) calm.delete(mark)
      for (const id of faults.keys()) if (!ids.has(id)) faults.delete(id)
    },
    tick() {
      for (const stream of streams.values()) {
        if (stream.loading) continue
        if (stream.error !== null) {
          if (now() >= stream.retryAt) load(stream)
          continue
        }
        const last = stream.bars.at(-1)
        // 到点了还没有新的一根（没有成交、收市了）：取一次，确认最后一根的收盘价再判。
        if (
          stream.live !== false &&
          last &&
          stream.end(last.time) > stream.sure &&
          now() >= stream.end(last.time) + CLOSE_GRACE
        )
          load(stream)
      }
    },
    fault: (alert) => faults.get(alert.id) ?? null,
    async settled() {
      while (inflight.size > 0) await Promise.all(inflight)
    },
    close() {
      closed = true
      for (const stream of streams.values()) shut(stream)
    },
  }
}

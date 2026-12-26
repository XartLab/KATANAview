// SPDX-License-Identifier: AGPL-3.0-only
// 按 K 线判定的提醒（#1991：指标、画线、策略信号）：给每个「品种 + 周期 + 复权」订一条 K 线，算出提醒看的那条线，交给 @katanaview/alerts 判。
// 页面关着照常跑。几条规矩：
// - 收盘判定只看确认过的 K 线：收盘以后按历史接口重新取到它才算（bar-stream.ts 的 sure）。中间缺根、补取失败、指标还没热身够，就停在那里、
//   写明没在监控，补齐后从停的地方往后逐根判；进度（seen）随提醒存着，重启、断线回来不重复也不漏。
// - 盘中判定的「上一个样子」只能来自同一次连续观察：刚建、重启、重连、历史被改写、参数或线变了之后，第一次只记样子不响。
//   推来的每一下按顺序逐个判，不合并；真忙不过来就写「盘中没跟上」，从头记。
// - 收盘很久以后才判断到的（停机、断线期间的）不当成刚发生：一条提醒合成一条，记次数和头尾（missed）。
// - 判定在服务的主线程上跟下单、急停挤在一起，所以每一小段就让一次路；脚本在另一个线程里跑（research/script-runner.ts）。

import {
  isSignal,
  judgeClosed,
  judgeLive,
  type AlertHit,
  type AlertSeries,
  type AlertWatch,
  type Observed,
  type PriceAlert,
  type WatchData,
  type WatchFault,
} from '@katanaview/alerts'
import type { Bar } from '@katanaview/market/datafeed'
import { frameMs, parseFrame } from '@katanaview/market/frames'
import { computeWatchSeries, linePrices, studyDef } from '@katanaview/market/studies'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { packBars, type ScriptRun } from '../research/script-runner.ts'
import { createBarStream, type BarStream, type BarView } from './bar-stream.ts'

export type WatchedAlert = PriceAlert & { watch: AlertWatch }
export const isWatched = (alert: PriceAlert): alert is WatchedAlert => alert.watch !== undefined

/** 判定要跑的脚本运行器（research/script-runner.ts）；线程里挨个跑。 */
export type AlertScripts = {
  run(source: string, bars: Float64Array, slots: number, inputs: Float64Array): Promise<ScriptRun>
}

/** 一条提醒这一轮的结果：判断到哪一根、响了什么、刚生效那一根里见没见过条件不成立。armedAt 对不上（中途改过）的作废。 */
export type WatchResult = { id: string; armedAt: number; bar: number | null; clear: boolean; hits: AlertHit[] }

export type WatchAlertsOptions = {
  now: () => number
  /** 现在生效的（带 watch 的）提醒，每次都读新的。 */
  alerts: () => readonly WatchedAlert[]
  feedOf: (symbol: string) => { id: string; feed: ServedFeed } | null
  scripts: AlertScripts
  commit: (results: readonly WatchResult[]) => void
  log?: (message: string, error?: unknown) => void
}

export type WatchAlerts = {
  /** 提醒或数据源变了：该订的订、该退的退、改过的重判。 */
  sync(): void
  /** 每秒一次：到点收盘的、该重试的、该来没来的。 */
  tick(): void
  fault(alert: PriceAlert): WatchFault | null
  /** at 之前收盘的 K 线是不是都判完了：到期要等它。 */
  done(alert: WatchedAlert, at: number): boolean
  /** 等在飞的取数与脚本都完（测试用）。 */
  settled(): Promise<void>
  close(): void
}

/** 收盘以后超过这么久才判断到的，算错过的，不当成刚发生（起步值：正常几秒内就判完）。 */
export const LATE_MS = 60_000
/** 图上说「正在换」以后最多等这么久新的；窗口关了、断了就接着按原来的看（起步值）。 */
export const CHANGING_MS = 30_000
/** 盘中排着队的最老一下超过这么久，或者排了这么多下，就是没跟上（起步值）。 */
export const BEHIND_MS = 5000
const BEHIND_JOBS = 500
/** 脚本超时（死循环）以后隔多久再给一次机会（起步值）：不然每根 K 线都要占住脚本线程 2 秒。 */
export const HUNG_RETRY_MS = 10 * 60_000
/** 主线程上连着算这么久就让一次路，毫秒：下单、急停、推送都在这个线程上（起步值，一帧的一半）。 */
const SLICE_MS = 8
const DAY = 86_400_000

type Computed = { values: (number | null)[]; ahead: number } | WatchFault
const isFault = (value: object): value is WatchFault => 'code' in value

type Job = { kind: 'closed' | 'live'; view: BarView; epoch: number; at: number }
type Lane = { mark: string; jobs: Job[]; running: boolean }

export function createWatchAlerts(options: WatchAlertsOptions): WatchAlerts {
  const { now } = options
  const log = options.log ?? (() => {})
  const streams = new Map<string, BarStream>()
  /** 每条提醒自己的毛病（数据流的毛病现问现答）。 */
  const own = new Map<string, WatchFault>()
  const since = new Map<string, number>()
  const observed = new Map<string, Observed & { epoch: number }>()
  const lanes = new Map<string, Lane>()
  /** 跑过了时限的脚本（源码）：过一阵才再给一次机会，不分是哪条提醒的。 */
  const hung = new Map<string, { until: number; detail: string }>()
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
  const streamOf = (alert: WatchedAlert): BarStream | null => {
    const found = options.feedOf(alert.symbol)
    return found ? (streams.get(keyOf(alert, found.id)) ?? null) : null
  }
  const activeAlerts = () => options.alerts().filter((alert) => alert.status === 'active')
  const alertsOn = (stream: BarStream) => activeAlerts().filter((alert) => streamOf(alert) === stream)
  const changing = ({ watch }: WatchedAlert) => watch.changing !== null && now() < watch.changing + CHANGING_MS

  // ---- 让路 ----

  let sliceFrom: number | null = null
  const yieldIfLong = async () => {
    if (sliceFrom === null) {
      sliceFrom = performance.now()
      setImmediate(() => (sliceFrom = null))
    } else if (performance.now() - sliceFrom > SLICE_MS) await new Promise((resolve) => setImmediate(resolve))
  }

  // ---- 算线 ----

  const scriptSeries = (series: Extract<AlertSeries, { source: string }>, run: ScriptRun, length: number): Computed => {
    if (!run.ok) return { code: 'script', detail: run.error }
    if (series.kind === 'script') {
      const values = run.outputs[series.output]
      if (!values) return { code: 'script' }
      return { values: Array.from(values, (value) => (Number.isFinite(value) ? value : null)), ahead: 0 }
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
    return { values, ahead: 0 }
  }

  /** 同一份 K 线上同一条线只算一遍：好几条提醒看着同一个指标时共用。 */
  const memo = new WeakMap<BarView, Map<string, Computed | Promise<Computed>>>()
  const compute = (series: AlertSeries, view: BarView, step: number): Computed | Promise<Computed> => {
    const { bars } = view
    if (series.kind === 'price') return { values: bars.map((bar) => bar.close), ahead: 0 }
    let known = memo.get(view)
    if (!known) memo.set(view, (known = new Map()))
    const { layer: _layer, ...rest } = series
    const key = JSON.stringify(rest)
    const found = known.get(key)
    if (found) return found
    const made = (): Computed | Promise<Computed> => {
      if (series.kind === 'study') {
        const def = studyDef(series.study)
        // 标记一次都没出现过时也是一整段空的，跟「没有这条线」不同：后者才是算不了。
        return (def ? computeWatchSeries(def, bars, series.inputs, series.plot, step) : null) ?? { code: 'study' }
      }
      return options.scripts
        .run(series.source, packBars(bars), series.slots, Float64Array.from(series.inputs))
        .then((run) => scriptSeries(series, run, bars.length))
    }
    const value = made()
    known.set(key, value)
    return value
  }

  type Ready = { data: WatchData; ahead: number; lead: number; ended: boolean }
  const firstValue = (values: readonly (number | null)[]) => values.findIndex((value) => value !== null)

  const dataOf = (
    alert: WatchedAlert,
    stream: BarStream,
    view: BarView,
    left: Computed,
    right: Computed | null,
  ): Ready | WatchFault => {
    if (isFault(left)) return left
    if (right && isFault(right)) return right
    const { line } = alert.watch
    const times = view.bars.map((bar) => bar.time)
    const ahead = Math.max(left.ahead, right?.ahead ?? 0)
    // 信号、标记没出现是平常事；数值线开头没有值是还没热身够。
    const signal = isSignal(alert.watch.left) || alert.condition === 'signal'
    const starts = signal ? [0] : [firstValue(left.values), right ? firstValue(right.values) : 0]
    if (starts.includes(-1)) return { code: 'novalue' }
    const ready = (more: Omit<WatchData, 'times' | 'left'>, ended = false): Ready => ({
      data: { times, left: left.values, ...more },
      ahead,
      lead: Math.max(...starts),
      ended,
    })
    if (right) return ready({ lower: right.values })
    if (line) {
      const older = line.shape === 'line' || line.shape === 'channel' ? stream.reach(anchorOf(alert)!) : []
      if (older === null) return { code: 'anchor' }
      const { lower, upper, ended } = linePrices(line, [...older, ...times], line.log)
      return ready({ lower: lower.slice(older.length), ...(upper ? { upper: upper.slice(older.length) } : {}) }, ended)
    }
    const fill = (value: number) => Array.from({ length: times.length }, () => value)
    return ready({ lower: fill(alert.price), ...(alert.upper === null ? {} : { upper: fill(alert.upper) }) })
  }

  /** 斜线最早的那个锚点：它前后有几根 K 线决定线的斜率，得取到那里。 */
  const anchorOf = ({ watch: { line } }: WatchedAlert): number | null =>
    line && (line.shape === 'line' || line.shape === 'channel')
      ? Math.min(...line.points.map((point) => point.time))
      : null
  /** 只拿价格跟一个数、一条水平线比：判第 i 根只要前一根，更早缺的不碍事。 */
  const needsPast = (alert: WatchedAlert) =>
    alert.watch.left.kind !== 'price' || alert.watch.right !== undefined || anchorOf(alert) !== null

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

  const setOwn = (alert: WatchedAlert, fault: WatchFault | null) => {
    if (fault) own.set(alert.id, fault)
    else own.delete(alert.id)
  }

  const finishClosed = (alert: WatchedAlert, stream: BarStream, view: BarView, ready: Ready) => {
    const { data, ahead, lead, ended } = ready
    const { hits, upTo, stuck } = judgeClosed(alert, data, {
      end: stream.end,
      ahead,
      // 更早的确实没有了（新上市）：从有值的那根起判。
      lead: stream.headSettled() ? 0 : lead,
      gapBefore: (i) => stream.gapBefore(view, i, needsPast(alert)),
    })
    if (stuck === 'warmup') stream.wantHead()
    setOwn(alert, stuck === 'gap' ? { code: 'gap' } : stuck ? { code: 'novalue' } : ended ? { code: 'ended' } : null)
    const lateness = (i: number) => now() - stream.end(data.times[i + ahead]!)
    const late = hits.filter((i) => lateness(i) > LATE_MS)
    const out = hits.filter((i) => !late.includes(i)).map((i) => hitOf(alert, data, view.bars, i))
    if (late.length > 0) {
      const start = data.times[0]!
      const hit = hitOf(alert, data, view.bars, late.at(-1)!)
      const partial = alert.watch.seen === null ? alert.armedAt < start : alert.watch.seen < start
      const [from, to] = [data.times[late[0]!]!, data.times[late.at(-1)!]!]
      out.unshift({ ...hit, watch: { ...hit.watch!, missed: { count: late.length, from, to, partial } } })
    }
    const bar = upTo === null ? null : data.times[upTo]!
    if (out.length > 0 || (bar !== null && bar !== alert.watch.seen))
      options.commit([{ id: alert.id, armedAt: alert.armedAt, bar, clear: false, hits: out }])
  }

  const finishLive = (alert: WatchedAlert, stream: BarStream, job: Job, { data, ended }: Ready) => {
    if (ended) setOwn(alert, { code: 'ended' })
    if (alert.expiresAt !== null && now() > alert.expiresAt) return
    const mark = markOf(alert)
    const last = data.times.length - 1
    const before = observed.get(mark)
    // 换过一段观察（重连、历史被改写），或者前一根之后缺了 K 线：手上的样子不算数。
    const same = before?.epoch === job.epoch && !(last > 0 && stream.next(data.times[last - 1]!) < data.times[last]!)
    const { fire, now: seen } = judgeLive(alert, data, stream.end, same ? before : null)
    if (seen) observed.set(mark, { ...seen, epoch: job.epoch })
    const clear = seen?.holds === false && seen.bar <= alert.armedAt && !alert.watch.clear
    if (fire || clear)
      options.commit([
        {
          id: alert.id,
          armedAt: alert.armedAt,
          bar: null,
          clear,
          hits: fire ? [hitOf(alert, data, job.view.bars, last)] : [],
        },
      ])
  }

  const current = (lane: Lane, id: string): WatchedAlert | null => {
    const alert = options.alerts().find((item) => item.id === id)
    return !closed && alert?.status === 'active' && markOf(alert) === lane.mark && !changing(alert) ? alert : null
  }

  /** 一条提醒的活挨个干：盘中推来的一下也不跳过。提醒停了、改了，剩下的作废。 */
  const drain = async (id: string, lane: Lane, stream: BarStream) => {
    lane.running = true
    try {
      while (lane.jobs.length > 0) {
        await yieldIfLong()
        const job = lane.jobs.shift()
        const alert = current(lane, id)
        if (!job || !alert) {
          lane.jobs = []
          return
        }
        const sources = [alert.watch.left, alert.watch.right].flatMap((series) =>
          series && 'source' in series ? [series.source] : [],
        )
        const stuck = sources.map((source) => hung.get(source)).find((item) => item && now() < item.until)
        if (stuck) {
          setOwn(alert, { code: 'script', detail: stuck.detail })
          continue
        }
        const { watch } = alert
        const both = [
          compute(watch.left, job.view, stream.step),
          watch.right ? compute(watch.right, job.view, stream.step) : null,
        ] as const
        const [left, right] = [await both[0], await both[1]]
        // 跑脚本的工夫里提醒可能改了、停了；K 线也可能又来了几根，那是后面的活。
        const fresh = current(lane, id)
        if (!fresh) continue
        const ready = dataOf(fresh, stream, job.view, left, right)
        if (isFault(ready)) {
          setOwn(fresh, ready)
          if (ready.code === 'novalue') stream.wantHead()
          observed.delete(lane.mark)
          if (ready.code === 'script' && ready.detail?.startsWith('timeout'))
            for (const source of sources) hung.set(source, { until: now() + HUNG_RETRY_MS, detail: ready.detail })
        } else {
          for (const source of sources) hung.delete(source)
          if (job.kind === 'closed') finishClosed(fresh, stream, job.view, ready)
          else {
            if (own.get(id)?.code === 'behind' && !lane.jobs.some((item) => item.kind === 'live')) own.delete(id)
            finishLive(fresh, stream, job, ready)
          }
        }
      }
    } finally {
      lane.running = false
    }
  }

  const enqueue = (alert: WatchedAlert, stream: BarStream, kind: Job['kind']) => {
    if (kind === 'live' && alert.watch.timing !== 'live') return
    const mark = markOf(alert)
    let lane = lanes.get(alert.id)
    if (lane?.mark !== mark) lanes.set(alert.id, (lane = { mark, jobs: [], running: false }))
    // 收盘的那份后来的包着先来的：还没轮到的换成新的。
    if (kind === 'closed') lane.jobs = lane.jobs.filter((job) => job.kind !== 'closed')
    const waiting = lane.jobs.filter((job) => job.kind === 'live')
    if (kind === 'live' && waiting.length > 0)
      if (waiting.length >= BEHIND_JOBS || now() - waiting[0]!.at > BEHIND_MS) {
        lane.jobs = lane.jobs.filter((job) => job.kind !== 'live')
        observed.delete(mark)
        setOwn(alert, { code: 'behind' })
        return
      }
    lane.jobs.push({
      kind,
      view: kind === 'closed' ? stream.sureView() : stream.liveView(),
      epoch: stream.epoch(),
      at: now(),
    })
    if (!lane.running) track(drain(alert.id, lane, stream))
  }

  const judge = (alert: WatchedAlert, stream: BarStream) => {
    if (!stream.loaded() || changing(alert)) return
    if (stream.sureView().bars.length > 0) enqueue(alert, stream, 'closed')
    if (stream.liveView().bars.length > 0) enqueue(alert, stream, 'live')
  }

  const open = (alert: WatchedAlert, source: { id: string; feed: ServedFeed }): BarStream | null => {
    const { interval, adjust } = alert.watch
    const stream: BarStream | null = createBarStream({
      symbol: alert.symbol,
      interval,
      adjust,
      // 月线没有固定长度，按平均月长。
      step: frameMs(interval) ?? 30.4375 * DAY * (parseFrame(interval)?.n ?? 1),
      feed: source.feed,
      now,
      from: () => {
        const from = alertsOn(stream!).map((item) => item.watch.seen ?? item.armedAt - stream!.step)
        return from.length === 0 ? null : Math.min(...from)
      },
      track,
      onSure: () => {
        for (const item of alertsOn(stream!)) if (!changing(item)) enqueue(item, stream!, 'closed')
      },
      onLive: () => {
        for (const item of alertsOn(stream!)) if (!changing(item)) enqueue(item, stream!, 'live')
      },
    })
    if (!stream) return null
    streams.set(keyOf(alert, source.id), stream)
    stream.start()
    return stream
  }

  /** 上次 sync 时每条提醒的样子：新来的、改过的、换好了的才重判。 */
  const known = new Set<string>()
  const stateOf = (alert: WatchedAlert) => `${markOf(alert)}|${changing(alert)}`

  const faultNow = (alert: WatchedAlert): WatchFault | null => {
    if (changing(alert)) return { code: 'changing' }
    const found = options.feedOf(alert.symbol)
    if (!found) return { code: 'source' }
    const stream = streams.get(keyOf(alert, found.id))
    if (!stream)
      return parseFrame(alert.watch.interval) ? { code: 'loading' } : { code: 'history', detail: alert.watch.interval }
    return stream.fault() ?? own.get(alert.id) ?? null
  }

  const sync = () => {
    const alerts = activeAlerts()
    const wanted = new Set<string>()
    for (const alert of alerts) {
      const source = options.feedOf(alert.symbol)
      if (!source) continue
      const key = keyOf(alert, source.id)
      wanted.add(key)
      const fresh = !known.has(stateOf(alert))
      if (!fresh && streams.has(key)) continue
      const stream = streams.get(key) ?? open(alert, source)
      if (stream) judge(alert, stream)
    }
    for (const [key, stream] of streams)
      if (!wanted.has(key)) {
        stream.close()
        streams.delete(key)
      }
    known.clear()
    for (const alert of alerts) known.add(stateOf(alert))
    const marks = new Set(alerts.map(markOf))
    const ids = new Set(alerts.map((alert) => alert.id))
    for (const mark of observed.keys()) if (!marks.has(mark)) observed.delete(mark)
    for (const [source, { until }] of hung) if (now() >= until) hung.delete(source)
    for (const map of [own, since, lanes]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id)
  }

  return {
    sync,
    tick() {
      sync()
      for (const stream of streams.values()) stream.tick()
      for (const alert of activeAlerts())
        if (!faultNow(alert)) since.delete(alert.id)
        else if (!since.has(alert.id)) since.set(alert.id, now())
    },
    fault(alert) {
      if (!isWatched(alert)) return null
      const fault = faultNow(alert)
      if (!fault) return null
      const from = fault.since ?? since.get(alert.id)
      return from === undefined ? fault : { ...fault, since: from }
    },
    done(alert, at) {
      const stream = streamOf(alert)
      const lane = lanes.get(alert.id)
      if (!stream?.loaded() || lane?.running || (lane?.jobs.length ?? 0) > 0) return false
      const { bars } = stream.sureView()
      const last = bars.at(-1)
      if (!last || stream.end(stream.next(last.time)) <= at) return false
      const index = bars.findLastIndex((bar) => stream.end(bar.time) <= at)
      const target = bars[index]
      return !target || stream.end(target.time) <= alert.armedAt || (alert.watch.seen ?? -Infinity) >= target.time
    },
    async settled() {
      while (inflight.size > 0) await Promise.all(inflight)
    },
    close() {
      closed = true
      for (const stream of streams.values()) stream.close()
      streams.clear()
    },
  }
}

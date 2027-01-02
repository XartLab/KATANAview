// SPDX-License-Identifier: AGPL-3.0-only
// 按 K 线判定的提醒（#1991：指标、画线、策略信号）：给每个「品种 + 周期 + 复权」订一条 K 线，算出提醒看的那条线，交给 @katanaview/alerts 判。
// 页面关着照常跑。两种判定各走各的，不共用状态：
// - 收盘后只看确认过的 K 线：收盘以后按历史接口重新取到它才算（bar-stream.ts 的 sure）。中间缺根、补取失败、指标还没热身够，就停在那里、
//   写明没在监控，补齐后从停的地方往后逐根判；进度（seen）随提醒存着，重启、断线回来不重复也不漏。
//   收盘很久以后才判断到的（停机、断线期间的）不当成刚发生：一条提醒合成一条，记次数和头尾（missed）。
// - 盘中实时只看眼下：拿推来的这一笔跟上一笔比，没有进度，不补断线期间的，收盘也不再确认一遍。刚建、重启、断线重连、静默后恢复、
//   补来历史、已收的根被改正、换了数据源、参数或线变了，都从头看起：第一笔只记样子（observed 里换一段，见 bar-stream.ts 的 restart）。只比价格的缺了 K 线照判；指标、斜线等窗口补齐了再开始。
//   推来的每一笔按顺序逐个判，不合并；真忙不过来就写「盘中没跟上」，从头看起。
// - 判定在服务的主线程上跟下单、急停挤在一起，所以每一小段就让一次路；脚本在另一个线程里跑（research/script-runner.ts）。

import {
  MAX_SKIPPED,
  isSignal,
  judgeClosed,
  judgeLive,
  type AlertHit,
  type AlertSeries,
  type AlertWatch,
  type Hole,
  type Observed,
  type PriceAlert,
  type WatchData,
  type WatchFault,
} from '@katanaview/alerts'
import type { Bar } from '@katanaview/market/datafeed'
import { frameMs, parseFrame } from '@katanaview/market/frames'
import { computeWatchSeries, linePrices, studyAhead, loadCommunityStudies, studyDef } from '@katanaview/market/studies'
import type { ServedFeed } from '@katanaview/market/wire/source'
import { packBars, type ScriptRun } from '../research/script-runner.ts'
import { barCalendar } from './bar-calendar.ts'
import { createBarStream, type BarStream, type BarView } from './bar-stream.ts'

export type WatchedAlert = PriceAlert & { watch: AlertWatch }
export const isWatched = (alert: PriceAlert): alert is WatchedAlert => alert.watch !== undefined

/** 判定要跑的脚本运行器（research/script-runner.ts）；线程里挨个跑。 */
export type AlertScripts = {
  run(source: string, bars: Float64Array, slots: number, inputs: Float64Array): Promise<ScriptRun>
}

/** 一条提醒这一轮的结果：响了什么；收盘判定还有判断到哪一根、跳过了哪几处缺口（变了才给）。armedAt 对不上（中途改过）的作废。 */
export type WatchResult = {
  id: string
  armedAt: number
  bar: number | null
  skipped?: readonly Hole[]
  hits: AlertHit[]
}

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
  /** 到期之前收盘的每一根是不是都确认过、判完了（盘中实时是推来的都判完了；缺的放行以后才算）：判完才算到期。 */
  done(alert: WatchedAlert): boolean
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
const scriptKey = (series: AlertSeries | undefined) =>
  series && 'source' in series ? JSON.stringify([series.source, series.slots, series.inputs]) : null

/** closed 是收盘判定；push 是盘中推来的一笔；look 是盘中的提醒看看算不算得出来（写不写「没在看」），不记样子也不响。 */
type Job = { kind: 'closed' | 'push' | 'look'; view: BarView; epoch: number; at: number; round: number }
/** round：没跟上、从头看起一次加一，之前的活算完了也不要。 */
type Lane = { mark: string; jobs: Job[]; running: boolean; round: number }

/** 到期了还没判完的最多再等这么久（从该判完的时候算起）：数据源一直不来也得让它到期（起步值）。 */
const EXPIRE_WAIT = 24 * 3_600_000

export function createWatchAlerts(options: WatchAlertsOptions): WatchAlerts {
  const { now } = options
  const log = options.log ?? (() => {})
  const streams = new Map<string, BarStream>()
  /** 每条提醒自己的毛病（数据流的毛病现问现答）。 */
  const own = new Map<string, WatchFault>()
  const since = new Map<string, number>()
  const observed = new Map<string, Observed & { epoch: number }>()
  const lanes = new Map<string, Lane>()
  /** 跑过了时限的脚本（源码加参数）：过一阵才再给一次机会，不分是哪条提醒的。 */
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
        // 社区指标的算法按需下载：没下完先下，再算。
        // 下载失败按算不了报在提醒上，下一根再试。
        if (def?.ready && !def.ready())
          return (def.load ? def.load() : loadCommunityStudies()).then(made, () => ({ code: 'study' as const }))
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

  type Ready = { data: WatchData; ahead: number; lead: number; ended: boolean; bars: readonly Bar[] }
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
    const ready = (more: Pick<WatchData, 'lower' | 'upper'>, ended = false): Ready => ({
      data: { times, left: left.values, close: view.bars.map((bar) => bar.close), ...more },
      ahead,
      lead: Math.max(...starts),
      ended,
      bars: view.bars,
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
  /** 盘中判得先有历史：指标要算，画线除了一整条水平的都要对着 K 线定位置。 */
  const needsBars = (alert: WatchedAlert) => {
    const { line } = alert.watch
    return needsPast(alert) || (line !== undefined && !(line.shape === 'level' && line.extend[0]))
  }

  /** 看的线往左平移了几根。 */
  const aheadOf = ({ watch }: WatchedAlert): number =>
    Math.max(
      ...[watch.left, watch.right].map((series) =>
        series?.kind === 'study' ? studyAhead(series.study, series.inputs, series.plot) : 0,
      ),
    )

  // ---- 判 ----

  const hitOf = (alert: WatchedAlert, data: WatchData, bars: readonly Bar[], i: number): AlertHit => {
    const bar = bars[i]!
    const hasOhlcv =
      Number.isFinite(bar.open) && Number.isFinite(bar.high) && Number.isFinite(bar.low) && Number.isFinite(bar.close)
    return {
      id: alert.id,
      at: now(),
      last: bar.close,
      watch: {
        label: alert.watch.label,
        ...(alert.watch.against ? { against: alert.watch.against } : {}),
        interval: alert.watch.interval,
        timing: alert.watch.timing,
        bar: data.times[i]!,
        value: alert.condition === 'signal' ? null : (data.left[i] ?? null),
        bound: alert.condition === 'signal' ? null : (data.lower[i] ?? null),
        ...(hasOhlcv
          ? {
              ohlcv: {
                open: bar.open,
                high: bar.high,
                low: bar.low,
                close: bar.close,
                ...(Number.isFinite(bar.volume) ? { volume: bar.volume } : {}),
              },
            }
          : {}),
      },
    }
  }

  const setOwn = (alert: WatchedAlert, fault: WatchFault | null) => {
    if (fault) own.set(alert.id, fault)
    else own.delete(alert.id)
  }

  /** 跳过去的缺口里后来补上的：按完整的数据补判那几根，只记一笔。 */
  const filled = (
    alert: WatchedAlert,
    stream: BarStream,
    { data, ahead, lead, bars }: Ready,
    hole: Hole,
  ): AlertHit[] => {
    const inside = data.times.flatMap((time, i) =>
      time > hole.after && time < hole.before && stream.end(time) > alert.armedAt ? [i] : [],
    )
    if (inside.length === 0) return []
    const from: WatchedAlert = {
      ...alert,
      repeat: alert.repeat === 'minute' ? 'minute' : 'every',
      watch: { ...alert.watch, seen: hole.after, firedBar: null },
    }
    const { hits } = judgeClosed(from, data, { end: stream.end, ahead, lead })
    const should = inside.filter((i) => hits.includes(i))
    const hit = hitOf(alert, data, bars, should.at(-1) ?? inside.at(-1)!)
    const [first, last] = [data.times[inside[0]!]!, data.times[inside.at(-1)!]!]
    return [
      { ...hit, watch: { ...hit.watch!, late: { count: inside.length, from: first, to: last, hits: should.length } } },
    ]
  }

  const finishClosed = (alert: WatchedAlert, stream: BarStream, view: BarView, ready: Ready) => {
    const { data, ahead, lead, ended } = ready
    const { seen, skipped } = alert.watch
    const { hits, upTo, stuck } = judgeClosed(alert, data, {
      end: stream.end,
      ahead,
      lead,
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
      const partial = seen === null ? alert.armedAt < start : seen < start
      const [from, to] = [data.times[late[0]!]!, data.times[late.at(-1)!]!]
      out.unshift({ ...hit, watch: { ...hit.watch!, missed: { count: late.length, from, to, partial } } })
    }
    // 之前跳过去的缺口：补上了的补记一笔，不再记着。
    const back = skipped.filter((hole) => data.times.some((time) => time > hole.after && time < hole.before))
    out.unshift(...back.flatMap((hole) => filled(alert, stream, ready, hole)))
    const passed = stream
      .gaps(view)
      .filter(
        ({ at, after, before }) =>
          upTo !== null &&
          at <= upTo &&
          (seen === null || before > seen) &&
          stream.end(stream.next(after)) > alert.armedAt,
      )
      .map(({ after, before }) => ({ after, before }))
    const holes =
      back.length + passed.length > 0 ? [...skipped.filter((hole) => !back.includes(hole)), ...passed] : null
    const bar = upTo === null ? null : data.times[upTo]!
    if (out.length > 0 || holes || (bar !== null && bar !== seen))
      options.commit([
        {
          id: alert.id,
          armedAt: alert.armedAt,
          bar,
          ...(holes ? { skipped: holes.slice(-MAX_SKIPPED) } : {}),
          hits: out,
        },
      ])
  }

  const finishLive = (alert: WatchedAlert, stream: BarStream, job: Job, { data, ended, bars }: Ready) => {
    const mark = markOf(alert)
    const last = data.times.length - 1
    // 窗口里缺了根、最后一根上还算不出值：盘中没在看，好了从头看起。
    const gap = needsPast(alert) && stream.gapBefore(job.view, last, true)
    const empty = !isSignal(alert.watch.left) && alert.condition !== 'signal' && data.left[last] === null
    const fault: WatchFault | null = ended
      ? { code: 'ended' }
      : gap
        ? { code: 'gap' }
        : empty
          ? { code: 'novalue' }
          : null
    if (empty && !ended) stream.wantHead()
    setOwn(alert, fault)
    if (fault) observed.delete(mark)
    if (fault || job.kind === 'look' || (alert.expiresAt !== null && job.at > alert.expiresAt)) return
    const before = observed.get(mark)
    const { fire, now: seen } = judgeLive(alert, data, before?.epoch === job.epoch ? before : null, now())
    if (seen) observed.set(mark, { ...seen, epoch: job.epoch })
    if (fire)
      options.commit([{ id: alert.id, armedAt: alert.armedAt, bar: null, hits: [hitOf(alert, data, bars, last)] }])
  }

  const current = (lane: Lane, id: string): WatchedAlert | null => {
    const alert = options.alerts().find((item) => item.id === id)
    return !closed && alert?.status === 'active' && markOf(alert) === lane.mark && !changing(alert) ? alert : null
  }

  /** 一条提醒的活挨个干：盘中推来的一笔也不跳过。提醒停了、改了，剩下的作废。 */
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
        const { watch } = alert
        const scripts = [scriptKey(watch.left), scriptKey(watch.right)]
        const stuck = scripts.map((key) => (key ? hung.get(key) : undefined)).find((item) => item && now() < item.until)
        if (stuck) {
          setOwn(alert, { code: 'script', detail: stuck.detail })
          observed.delete(lane.mark)
          continue
        }
        const both = [
          compute(watch.left, job.view, stream.step),
          watch.right ? compute(watch.right, job.view, stream.step) : null,
        ] as const
        const sides = [await both[0], await both[1]] as const
        for (const [i, side] of sides.entries()) {
          const key = scripts[i]
          if (!key || !side) continue
          if (isFault(side) && side.detail?.startsWith('timeout'))
            hung.set(key, { until: now() + HUNG_RETRY_MS, detail: side.detail })
          else hung.delete(key)
        }
        // 跑脚本的工夫里提醒可能改了、停了；K 线也可能又来了几根，那是后面的活。
        const fresh = current(lane, id)
        if (!fresh || job.round !== lane.round) continue
        const ready = dataOf(fresh, stream, job.view, ...sides)
        if (isFault(ready)) {
          setOwn(fresh, ready)
          if (ready.code === 'novalue') stream.wantHead()
          observed.delete(lane.mark)
        } else if (job.kind === 'closed') finishClosed(fresh, stream, job.view, ready)
        else finishLive(fresh, stream, job, ready)
      }
    } finally {
      lane.running = false
    }
  }

  const enqueue = (alert: WatchedAlert, stream: BarStream, kind: Job['kind']) => {
    const view = kind === 'closed' || stream.liveView().bars.length === 0 ? stream.sureView() : stream.liveView()
    if (view.bars.length === 0) return
    const mark = markOf(alert)
    let lane = lanes.get(alert.id)
    if (lane?.mark !== mark) lanes.set(alert.id, (lane = { mark, jobs: [], running: false, round: 0 }))
    if (kind === 'push') {
      const waiting = lane.jobs.filter((job) => job.kind === 'push')
      if (waiting.length >= BEHIND_JOBS || (waiting[0] && now() - waiting[0].at > BEHIND_MS)) {
        lane.jobs = []
        lane.round++
        observed.delete(mark)
        setOwn(alert, { code: 'behind' })
        return
      }
      // 收盘的、看一眼的，后来的包着先来的：还没轮到的换成新的。
    } else lane.jobs = lane.jobs.filter((job) => job.kind !== kind)
    lane.jobs.push({ kind, view, epoch: stream.epoch(), at: now(), round: lane.round })
    if (!lane.running) track(drain(alert.id, lane, stream))
  }

  const live = ({ watch }: WatchedAlert) => watch.timing === 'live'
  /** K 线补来了、提醒是新的或改过的：收盘判定接着往后判；盘中的只看看算不算得出来。 */
  const judge = (alert: WatchedAlert, stream: BarStream) => {
    if (stream.loaded() && !changing(alert)) enqueue(alert, stream, live(alert) ? 'look' : 'closed')
  }
  const judgePush = (alert: WatchedAlert, stream: BarStream) => {
    if (live(alert) && !changing(alert) && (stream.loaded() || !needsBars(alert))) enqueue(alert, stream, 'push')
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
        const from = alertsOn(stream!).map((item) =>
          live(item) ? now() : (item.watch.seen ?? item.armedAt - stream!.step),
        )
        return from.length === 0 ? null : Math.min(...from)
      },
      track,
      onSure: () => {
        for (const item of alertsOn(stream!)) judge(item, stream!)
      },
      onPush: () => {
        for (const item of alertsOn(stream!)) judgePush(item, stream!)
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
    const pushOnly = live(alert) && (!needsBars(alert) || stream.loaded())
    const fault = stream.fault(pushOnly) ?? own.get(alert.id) ?? stream.stale(pushOnly)
    const settling = alert.expiresAt !== null && now() >= alert.expiresAt
    return settling && (!fault || fault.code === 'polling') ? { code: 'settling' } : (fault ?? null)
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
    // 图上正在改：改完（或者没改成）从头看起。
    for (const alert of alerts) if (changing(alert)) observed.delete(markOf(alert))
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
    done(alert) {
      const at = alert.expiresAt!
      const lane = lanes.get(alert.id)
      const busy = lane !== undefined && (lane.running || lane.jobs.length > 0)
      const calendar = barCalendar(alert.symbol, alert.watch.interval)
      if (!calendar || own.get(alert.id)?.code === 'script') return true
      // 往左平移的线要等后几根收了才定得下来：从那时候起再等 EXPIRE_WAIT。
      let last = at
      for (let i = aheadOf(alert); i > 0; i--) last = calendar.next(last)
      if (now() > Math.max(at, calendar.end(last)) + EXPIRE_WAIT) return true
      if (busy) return false
      if (live(alert)) return true
      const stream = streamOf(alert)
      if (!stream?.loaded()) return false
      const { bars } = stream.sureView()
      const newest = bars.at(-1)
      if (!newest || stream.end(stream.next(newest.time)) <= at) return false
      const view = stream.sureView()
      const seen = alert.watch.seen ?? -Infinity
      // 中间缺着、还没放行的那几根里有到期前收的：可能就是该响的那根。
      const waiting = stream
        .gaps(view)
        .some(
          (gap) =>
            gap.before > Math.max(seen, alert.armedAt) &&
            stream.end(stream.next(gap.after)) <= at &&
            stream.gapBefore(view, gap.at, false),
        )
      if (waiting) return false
      const target = bars.findLast((bar) => stream.end(bar.time) <= at)
      return !target || stream.end(target.time) <= alert.armedAt || seen >= target.time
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

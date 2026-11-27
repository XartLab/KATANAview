// SPDX-License-Identifier: AGPL-3.0-only
// 按周期判定的告警在服务里的那一半（#1991「告警对齐 TradingView」）：按（品种, 告警周期）订 K 线，先取一页历史（指标预热、「n 根内」要往回看），
// 之后每次 K 线更新判一次；判定的纯核心在 @katanaview/alerts（bars.ts），指标输出由 alerts/script-runner.ts 在自己的线程里跑出来。
// - 正在走的那根每次更新是 live；时间更新的一根来了，上一根算收线（close），先按收线判一次「收盘一次」，再判新的这根。
//   安静的品种收线要等下一根的第一次推送；按时间收线（周期结束加宽限）待定（#2018）。
// - 同一路 K 线的判定排着队一次一个（脚本是异步跑的）；排着的收线判定都留，每一根只留它最新的一次（中间的更新跳过，跟逐笔合批一个意思）。
// - 自选告警：列表里每个品种各订一路、各判各的，触发记录写的是哪个品种。

import {
  ALERT_HISTORY_BARS,
  alertHoldsAt,
  createBarState,
  decideBar,
  fillPlaceholders,
  seriesOf,
  type AlertHit,
  type AlertSeries,
  type BarRow,
  type BarState,
  type PriceAlert,
} from '@katanaview/alerts'
import type { ServedSource } from '@katanaview/market/wire/source'
import { BAR_FIELDS, type ScriptRunner } from '../alerts/script-runner.ts'

export type BarAlertsOptions = {
  /** 生效的、按周期判定的告警（每次判定前现取，触发记进去以后马上看得到）。 */
  alerts: () => readonly PriceAlert[]
  /** 这个品种由哪个数据源出 K 线；没有就先不盯（数据源清单变了会再 sync）。 */
  sourceFor: (symbol: string) => { id: string; source: ServedSource } | null
  runner: ScriptRunner
  now: () => number
  fire: (hits: AlertHit[]) => void
  /** 脚本跑不出来（超时、模块不合规）：每条告警报一次，由调用方记进事件流。 */
  scriptFailed: (alert: PriceAlert, error: string) => void
  log: (message: string, error?: unknown) => void
}

type Stream = {
  symbol: string
  interval: string
  source: string
  bars: BarRow[]
  /** 历史还没取回来之前到的实时更新，取回来再并进去。 */
  early: BarRow[]
  ready: boolean
  stop: () => void
  abort: AbortController
  busy: boolean
  /** 排着的判定：收线的每次都留，每一根只留它最新的一次。 */
  queued: Job[]
}

type Job = { phase: 'live' | 'close'; bars: BarRow[] }

export type BarAlerts = { sync(): void; close(): void }

const streamKey = (symbol: string, interval: string) => `${symbol}\u0000${interval}`
const symbolsOf = (alert: PriceAlert) => alert.symbols ?? [alert.symbol]
const scriptKey = (series: Extract<AlertSeries, { kind: 'plot' }>) =>
  `${series.script.wasm}\u0000${series.script.inputs.join(',')}`

export function createBarAlerts(options: BarAlertsOptions): BarAlerts {
  const streams = new Map<string, Stream>()
  /** 每条告警在每个品种上的状态：按「告警 + 生效时刻 + 品种」记，改过、恢复过的重新算（同逐笔判定的 held）。 */
  const states = new Map<string, BarState>()
  const failedOnce = new Set<string>()
  /**
   * 跑不出来的脚本（超时、模块不合规）：同一份脚本、同样的参数不再跑，免得每次 K 线更新都再卡一次线程；
   * 没有生效告警用它了（删了、改了）就忘掉，改过的告警换了模块会重新试。
   */
  const broken = new Map<string, string>()

  const merge = (stream: Stream, bar: BarRow): 'live' | 'new' | 'old' => {
    const last = stream.bars.at(-1)
    if (!last || bar.time > last.time) {
      stream.bars.push(bar)
      if (stream.bars.length > ALERT_HISTORY_BARS) stream.bars.shift()
      return last ? 'new' : 'live'
    }
    if (bar.time === last.time) {
      stream.bars[stream.bars.length - 1] = bar
      return 'live'
    }
    return 'old'
  }

  const evaluate = async (stream: Stream, { phase, bars }: Job) => {
    const mine = () =>
      options
        .alerts()
        .filter(
          (alert) =>
            alert.status === 'active' && alert.interval === stream.interval && symbolsOf(alert).includes(stream.symbol),
        )
    const wanted = mine()
    if (wanted.length === 0 || bars.length === 0) return
    // 要跑的脚本（同一份脚本、同样的参数只跑一次）。
    const runs = new Map<string, Extract<AlertSeries, { kind: 'plot' }>>()
    for (const alert of wanted)
      for (const series of seriesOf(alert)) if (series.kind === 'plot') runs.set(scriptKey(series), series)
    const columns = new Map<string, readonly number[]>()
    const failures = new Map<string, string>()
    for (const [key, error] of broken) if (runs.has(key)) failures.set(key, error)
    if (runs.size > 0) {
      for (const [key, series] of runs) {
        if (broken.has(key)) continue
        const packed = new Float64Array(bars.length * BAR_FIELDS)
        bars.forEach((bar, k) =>
          packed.set([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume], k * BAR_FIELDS),
        )
        const result = await options.runner.run(
          series.script.wasm,
          packed,
          series.script.outputs.length,
          series.script.inputs,
        )
        if (result.ok) result.outputs.forEach((column, slot) => columns.set(`${key}\u0000${slot}`, [...column]))
        else {
          failures.set(key, result.error)
          broken.set(key, result.error)
        }
      }
    }
    const closes = bars.map((bar) => bar.close)
    const valuesOf = (series: AlertSeries): readonly number[] =>
      series.kind === 'price' ? closes : (columns.get(`${scriptKey(series)}\u0000${series.output}`) ?? [])
    const now = options.now()
    const bar = bars.at(-1)!
    const hits: AlertHit[] = []
    // 跑脚本的时候告警可能被改、被停、已触发：现取一遍。
    for (const alert of mine()) {
      if (alert.expiresAt !== null && now >= alert.expiresAt) continue
      if (now < alert.armedAt) continue
      const broken = seriesOf(alert).find((series) => series.kind === 'plot' && failures.has(scriptKey(series)))
      if (broken?.kind === 'plot') {
        const tag = `${alert.id}@${alert.armedAt}`
        if (!failedOnce.has(tag)) {
          failedOnce.add(tag)
          options.scriptFailed(alert, failures.get(scriptKey(broken))!)
        }
        continue
      }
      const stateKey = `${alert.id}@${alert.armedAt}\u0000${stream.symbol}`
      let state = states.get(stateKey)
      if (!state) states.set(stateKey, (state = createBarState()))
      const holds = alertHoldsAt(alert, bars, valuesOf, bars.length - 1)
      if (!decideBar(alert.repeat, holds, phase, now, state)) continue
      const subject = alert.subject
      const plots =
        subject?.kind === 'plot'
          ? subject.script.outputs.map((_, slot) => valuesOf({ ...subject, output: slot }).at(-1) ?? Number.NaN)
          : []
      const context = {
        symbol: stream.symbol,
        interval: stream.interval,
        bar,
        now,
        plots,
        names: subject?.kind === 'plot' ? subject.script.outputs : [],
      }
      hits.push({
        id: alert.id,
        at: now,
        last: bar.close,
        symbol: stream.symbol,
        ...(alert.name ? { name: fillPlaceholders(alert.name, context) } : {}),
        ...(alert.message ? { message: fillPlaceholders(alert.message, context) } : {}),
      })
    }
    if (hits.length > 0) options.fire(hits)
  }

  /** 排队判定：在跑就排着，跑完接着跑。 */
  const schedule = (stream: Stream, jobs: Job[]) => {
    for (const job of jobs) {
      // 只顶掉最后一个 close 之后排着的 live（同一根的旧更新）；排在 close 前面的 live 属于上一根，那是它收线前的最后一次更新，要留着判。
      if (job.phase === 'live') {
        const fence = stream.queued.findLastIndex((item) => item.phase === 'close')
        stream.queued = stream.queued.filter((item, at) => item.phase !== 'live' || at < fence)
      }
      stream.queued.push(job)
    }
    if (stream.busy) return
    stream.busy = true
    void (async () => {
      while (stream.queued.length > 0 && streams.get(streamKey(stream.symbol, stream.interval)) === stream) {
        const job = stream.queued.shift()!
        try {
          await evaluate(stream, job)
        } catch (error) {
          options.log(`bar alert: evaluation failed for ${stream.symbol} ${stream.interval}`, error)
        }
      }
      stream.queued = []
      stream.busy = false
    })()
  }

  const take = (stream: Stream, bar: BarRow) => {
    if (!stream.ready) {
      stream.early.push(bar)
      return
    }
    const kind = merge(stream, bar)
    if (kind === 'old') return
    const jobs: Job[] = []
    // 新的一根来了：上一根收线，先按它收线时的样子判「收盘一次」。
    if (kind === 'new') jobs.push({ phase: 'close', bars: stream.bars.slice(0, -1) })
    jobs.push({ phase: 'live', bars: [...stream.bars] })
    schedule(stream, jobs)
  }

  const open = (symbol: string, interval: string, found: { id: string; source: ServedSource }): Stream | null => {
    const feed = found.source.feed
    if (!feed) return null
    const stream: Stream = {
      symbol,
      interval,
      source: found.id,
      bars: [],
      early: [],
      ready: false,
      stop: () => {},
      abort: new AbortController(),
      busy: false,
      queued: [],
    }
    try {
      stream.stop = feed.subscribeBars({ symbol, interval }, (bar) => take(stream, bar))
    } catch (error) {
      options.log(`bar alert: cannot subscribe ${symbol} ${interval}`, error)
      return null
    }
    void feed
      .getBars({ symbol, interval, limit: ALERT_HISTORY_BARS, signal: stream.abort.signal })
      .catch((error: unknown) => {
        // 取不到历史也照样判（指标会缺预热，「n 根内」从订上起算）。
        if (!stream.abort.signal.aborted) options.log(`bar alert: no history for ${symbol} ${interval}`, error)
        return []
      })
      .then((history) => {
        if (stream.abort.signal.aborted) return
        stream.bars = history.slice(-ALERT_HISTORY_BARS).map((item) => ({ ...item }))
        stream.ready = true
        const early = stream.early.splice(0)
        for (const bar of early) take(stream, bar)
      })
    return stream
  }

  return {
    sync() {
      const wanted = new Map<string, { symbol: string; interval: string }>()
      for (const alert of options.alerts())
        if (alert.status === 'active' && alert.interval !== undefined)
          for (const symbol of symbolsOf(alert))
            wanted.set(streamKey(symbol, alert.interval), { symbol, interval: alert.interval })
      for (const [key, stream] of streams) {
        const found = wanted.has(key) ? options.sourceFor(stream.symbol) : null
        if (found?.id === stream.source) continue
        stream.abort.abort()
        stream.stop()
        streams.delete(key)
      }
      for (const [key, { symbol, interval }] of wanted) {
        if (streams.has(key)) continue
        const found = options.sourceFor(symbol)
        if (!found) continue
        const stream = open(symbol, interval, found)
        if (stream) streams.set(key, stream)
      }
      // 删掉的、改过的告警的状态不留；自选里去掉的品种的也不留。
      const live = new Map(options.alerts().map((alert) => [`${alert.id}@${alert.armedAt}`, alert]))
      for (const key of states.keys()) {
        const [tag, symbol] = key.split('\u0000') as [string, string]
        const alert = live.get(tag)
        if (!alert || !symbolsOf(alert).includes(symbol)) states.delete(key)
      }
      for (const tag of failedOnce) if (!live.has(tag)) failedOnce.delete(tag)
      const used = new Set<string>()
      for (const alert of live.values())
        if (alert.status === 'active')
          for (const series of seriesOf(alert)) if (series.kind === 'plot') used.add(scriptKey(series))
      for (const key of broken.keys()) if (!used.has(key)) broken.delete(key)
    },
    close() {
      for (const stream of streams.values()) {
        stream.abort.abort()
        stream.stop()
      }
      streams.clear()
    },
  }
}

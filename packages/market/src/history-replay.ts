// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, BarsRequest, Trade, TradesRequest } from '@katanaview/chart/datafeed'
import { frameMs, parseFrame, type Frame } from './frames'
import { bucketRule, bucketStart, combineBars } from './resample'
import { textOf, type Text } from './wire/message'
import type { ServedFeed } from './wire/source'

// 真实历史的回放（#394）：把一个能按时间取历史的数据源（交易所的 REST：getBars / getTrades 带 start、end）按回放时钟放出来。
// 模拟市场是时间的纯函数，给它回放时钟就是回放；交易所不是，所以由这个包装把「现在」截在回放时刻：
// - K 线只给已经收盘的；正在走的那一根由回放时刻之前已经收盘的更细的柱合成（日 → 时 → 最细），不会提前露出这一根后来的最高最低价；
//   还没有更细的柱收盘时只露开盘价。
//   照 TradingView Bar Replay 的做法（一根一根放，不拆一根里面）与 NautilusTrader 的「柱在形成之前不可见」（bar-execution 文档，2026-10-18 读，见 #394 调研）。
// - 逐笔只给成交时间不晚于回放时刻的；实时订阅按时间窗向前读（窗口按每窗的笔数自己伸缩），每次推 (上次推到的时刻, 回放时刻]。
//   推完以后在后台往前预取回放时刻之后 PREFETCH_MS 的逐笔（读进缓冲，过了回放时刻才推）：底下的块缓存（history-cache.ts）
//   第一次取一块要连发几十个请求，回放走到块边界时不在那里卡住（#394 方案第 6 节的「回放时往前预取」）。
// - 盘口、强平、盘口历史、按价位汇总的成交：交易所没有这些的历史，回放里不给（数据源没有这个方法，面板显示不支持，不画假的）。
// 只依赖 Datafeed 的历史语义，不认任何交易所；交易所特有的限制（币安永续的逐笔只能取最近 48 小时）由数据源经 tradesFrom 告诉它。

export type ReplayClock = {
  now(): number
  /** 每 ms 毫秒调一次 tick，返回停止函数。 */
  every(ms: number, tick: () => void): () => void
}

export type HistoryReplayOptions = {
  /** 这个品种最细的原生周期（正在走的那根最后由它补到回放时刻）。 */
  finest: (symbol: string) => string
  /** 这个品种的逐笔最早能取到哪一刻，和取不到时给人看的原因；没有限制返回 null。 */
  tradesFrom?: (symbol: string) => { time: number; text: Text } | null
  /** 墙钟（测试注入）：回放追到现在时，还没定下来的那几秒不读。 */
  wall?: () => number
}

/** 订阅多久看一次回放时钟：同服务回放时最勤的定时（clock.ts 的 REPLAY_TICK_MS）。 */
const TICK_MS = 100
/** 一次最多补推多少根（回放一下跳得很远时，只推最近的这些）。同模拟市场。 */
const BAR_CATCHUP = 2000
/** 逐笔一次最多补推多久的（同模拟市场与线上续传的上限）。 */
const STREAM_CATCHUP_MS = 10 * 60_000
/** 逐笔每个时间窗最多要多少笔：到了上限说明这一窗可能被截（数据源给的是窗里最近的 limit 笔），窗减半重取。 */
const WINDOW_LIMIT = 5000
/** 每窗大约想要多少笔：少于一半就把窗放大一倍，多于两倍就缩小一半（交易所每页 100～1000 笔，一窗几页）。 */
const WINDOW_TARGET = 1000
const WINDOW_MIN_MS = 1000
const WINDOW_MAX_MS = 60 * 60_000
const WINDOW_START_MS = 60_000
/** 逐笔往回放时刻之后预取多久：一个逐笔块（history-cache.ts 的 TRADES_SPAN）。 */
const PREFETCH_MS = 5 * 60_000
/** 回放追到现在时，最近这么久的逐笔可能还没落库，先不读。 */
const SETTLE_MS = 2000
/** 合正在走的那一根时，从大到小用的周期（都整除一天、互相嵌套）。 */
const LADDER = ['D', 'H1', 'M1', 'S1']

const NO_BARS: Text = /*i18n*/ { id: 'market.replay.noBars', message: '回放时刻这里没有 K 线' }
const CATCHING_UP: Text = /*i18n*/ { id: 'market.replay.catchingUp', message: '正在取逐笔，还没跟上回放时刻' }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const sameBar = (a: Bar, b: Bar) =>
  a.time === b.time &&
  a.open === b.open &&
  a.high === b.high &&
  a.low === b.low &&
  a.close === b.close &&
  a.volume === b.volume

/** 周期的长度（月这类不定长的按 bucketEnd 算，这里只给比较大小用）。 */
const spanOf = (frame: Frame) => frameMs(frame) ?? 31 * 86_400_000

export function withHistoryReplay(feed: ServedFeed, clock: ReplayClock, options: HistoryReplayOptions): ServedFeed {
  const wall = options.wall ?? (() => Date.now())
  const now = () => Math.floor(clock.now())

  /**
   * 正在走的那一根（开盘 open，还没收盘）到 at 为止的样子：从大到小用 LADDER 里比它小、不比最细周期细的周期，
   * 每级只取完整收盘在 at 之前的柱，剩下的交给下一级。一根都没有（刚开盘、最细周期还没收第一根）返回 null。
   */
  async function forming(symbol: string, frame: Frame, open: number, at: number, signal: AbortSignal) {
    const finest = parseFrame(options.finest(symbol))
    if (!finest) return null
    const span = spanOf(frame)
    const finestMs = frameMs(finest) ?? Infinity
    const parts: Bar[] = []
    let cursor = open
    for (const id of LADDER) {
      const level = parseFrame(id)!
      const ms = frameMs(level)!
      if (ms >= span || ms < finestMs) continue
      // 这一级到哪为止是完整收盘的：at 所在那一格的开头。
      const upto = Math.floor(at / ms) * ms
      if (upto - ms < cursor) continue
      const bars = await feed.getBars({
        symbol,
        interval: id,
        start: cursor,
        end: upto - ms,
        limit: Math.ceil((upto - cursor) / ms),
        signal,
      })
      signal.throwIfAborted()
      parts.push(...bars.filter((bar) => bar.time >= cursor && bar.time + ms <= upto))
      cursor = upto
    }
    return parts.length ? combineBars(open, parts) : null
  }

  async function getBars(request: BarsRequest): Promise<Bar[]> {
    const at = now()
    const frame = parseFrame(request.interval)
    if (!frame) throw new Error(`不认得这个周期：${request.interval}`)
    const end = Math.min(request.end ?? at, at)
    if (request.start !== undefined && request.start > end) return []
    const bars = await feed.getBars({ ...request, end })
    request.signal.throwIfAborted()
    // 回放时刻所在的那一根（开盘不晚于回放时刻、还没收盘）：数据源给的是整根，换成截到回放时刻合出来的；
    // 刚开盘、还没有更细的柱收盘时只露开盘价（开盘那一刻就知道的，同模拟市场在开盘那一刻的样子）。
    const open = bucketStart(at, bucketRule(frame))
    const last = bars[bars.length - 1]
    if (!last || last.time < open) return bars
    bars.pop()
    const partial = await forming(request.symbol, frame, open, at, request.signal)
    bars.push(
      partial ?? {
        time: last.time,
        open: last.open,
        high: last.open,
        low: last.open,
        close: last.open,
        volume: 0,
        ...(last.buyVolume === undefined ? {} : { buyVolume: 0 }),
      },
    )
    return bars
  }

  async function getTrades(request: TradesRequest): Promise<Trade[]> {
    const at = now()
    const end = Math.min(request.end ?? at, at)
    const from = options.tradesFrom?.(request.symbol)
    if (from && end < from.time) throw new Error(textOf(from.text))
    const start = from ? Math.max(request.start ?? from.time, from.time) : request.start
    if (start !== undefined && start > end) return []
    return feed.getTrades!({ ...request, ...(start === undefined ? {} : { start }), end })
  }

  const replay: ServedFeed = {
    getBars,
    subscribeBars({ symbol, interval, every = false }, onBar, onStatus) {
      const span = every ? frameMs(interval) : null
      const abort = new AbortController()
      let last: Bar | null = null
      let seen = NaN
      /** every：这一刻之前的都取过了。 */
      let from = 0
      let busy = false
      let again = false
      let state: string | null = null
      const report = (up: boolean, message?: Text) => {
        const key = up ? `up|${message === undefined ? '' : textOf(message)}` : null
        if (key !== null && state === key) return
        state = key
        onStatus?.(up, message)
      }
      const tick = async () => {
        if (busy) {
          again = true
          return
        }
        busy = true
        try {
          do {
            again = false
            const at = now()
            if (at === seen) continue
            // 一根都不许跳的（every）：从上一根分段往前取到回放时刻；第一次只看这一根和前两根有没有。别的只取最近的一段。
            if (span && !last) from = Math.max(from, (seen || at) - 2 * span)
            for (let done = false; !done;) {
              const start: number | undefined = span ? Math.max(from, last?.time ?? 0) : last?.time
              const end: number = span ? Math.min(at, start! + (BAR_CATCHUP - 1) * span) : at
              const bars = await getBars({
                symbol,
                interval,
                ...(start === undefined ? {} : { start }),
                end,
                limit: start === undefined ? 1 : BAR_CATCHUP,
                signal: abort.signal,
              })
              if (abort.signal.aborted) return
              // 第一次只给最新的一根：之前的是订阅以前的。
              for (const bar of Number.isNaN(seen) ? bars.slice(-1) : bars) {
                if (last && (bar.time < last.time || sameBar(last, bar))) continue
                last = bar
                onBar(bar)
              }
              done = end >= at
              // 这一段取过了：一根都没有（交易所那时停了）也往前走。
              if (!done) from = end
            }
            seen = at
            // 回放时刻所在的这一根和前一根都没有：这里没有数据。只差一根的可能是刚收盘、交易所还没落库。
            const newest: number = last?.time ?? -Infinity
            if (span && newest + 2 * span <= at) report(true, NO_BARS)
            else report(true)
          } while (again && !abort.signal.aborted)
        } catch (error) {
          if (!abort.signal.aborted)
            report(
              false,
              /*i18n*/ {
                id: 'market.replay.barsFailed',
                message: '回放取 K 线失败：{reason}',
                values: { reason: errorText(error) },
              },
            )
        } finally {
          busy = false
        }
      }
      void tick()
      const stop = clock.every(TICK_MS, () => void tick())
      return () => {
        abort.abort()
        stop()
      }
    },
  }

  if (!feed.getTrades) return replay

  return {
    ...replay,
    getTrades,
    subscribeTrades({ symbol, every = false }, onTrades, onStatus) {
      const abort = new AbortController()
      /** 已经推到哪一刻（含）。 */
      let sent = now()
      /** 已经从数据源读到哪一刻（含）；buffer 是读到了、还没推的（升序）。 */
      let covered = sent
      let buffer: Trade[] = []
      let window = WINDOW_START_MS
      let busy = false
      let again = false
      let state: string | null = null
      const report = (up: boolean, message?: Text) => {
        const key = `${up}|${message === undefined ? '' : textOf(message)}`
        if (state === key) return
        state = key
        onStatus?.(up, message)
      }

      /**
       * 读到 at 为止（读一窗、多读一点也行：读到的只放在这里，过了回放时刻才推）。
       * 读是排队的（reading）：推送要的和后台预取要的接在同一条链上，不会两路同时改 covered 与 buffer。
       * 回放跳了（跳得太远、走进取不到逐笔的区间）就换一代（epoch），上一代还在路上的读回来以后丢掉，不碰新状态。
       */
      let epoch = 0
      let target = covered
      let reading: Promise<void> = Promise.resolve()
      // 每一代自己的取消：换代时上一代还在路上的请求一并取消，高速回放连着换代时请求不会跨代堆起来、把交易所限频打满。
      let generation = new AbortController()
      async function fill(at: number, mine: number) {
        const signal = generation.signal
        while (covered < at) {
          // 往前多读一窗省请求，但不读到还没定下来的最近几秒（回放时刻本身总要读到）。
          const end = Math.min(covered + window, Math.max(at, Math.floor(wall()) - SETTLE_MS))
          const trades = await feed.getTrades!({
            symbol,
            start: covered + 1,
            end,
            limit: WINDOW_LIMIT,
            signal,
          })
          signal.throwIfAborted()
          if (epoch !== mine) return
          if (trades.length >= WINDOW_LIMIT && window > WINDOW_MIN_MS) {
            window = Math.max(WINDOW_MIN_MS, Math.floor(window / 2))
            continue
          }
          buffer.push(...trades)
          covered = end
          if (trades.length < WINDOW_TARGET / 2) window = Math.min(WINDOW_MAX_MS, window * 2)
          else if (trades.length > WINDOW_TARGET * 2) window = Math.max(WINDOW_MIN_MS, Math.floor(window / 2))
        }
      }
      function readTo(to: number): Promise<void> {
        if (to <= target) return reading
        target = to
        const mine = epoch
        reading = reading
          .catch(() => {})
          .then(() => (epoch === mine ? fill(target, mine) : undefined))
          .catch((error: unknown) => {
            // 读失败：下次从读到的地方重来，不让失败的那一路把后面的请求一直挡着。
            if (epoch === mine) target = covered
            throw error
          })
        return reading
      }
      /** 回放跳了：换一代，从 covered 重新排队读。 */
      function restart() {
        generation.abort()
        generation = new AbortController()
        epoch += 1
        target = covered
        reading = Promise.resolve()
      }

      const tick = async () => {
        if (busy) {
          again = true
          // 过了一拍还没取完：落后于回放时刻了，说一声。
          if (every && sent < now()) report(true, CATCHING_UP)
          return
        }
        busy = true
        try {
          do {
            again = false
            const at = now()
            if (at <= sent) continue
            // 一下跳得很远：只推最近这一段，中间的不读。
            if (!every && at - sent > STREAM_CATCHUP_MS) {
              sent = at - STREAM_CATCHUP_MS
              buffer = buffer.filter((trade) => trade.time > sent)
              covered = Math.max(covered, sent)
              restart()
            }
            const from = options.tradesFrom?.(symbol)
            if (from && at < from.time) {
              // 这一刻数据源给不了逐笔：明说，不推，回放走进能取的区间后再接着推。
              sent = at
              covered = Math.max(covered, at)
              buffer = []
              restart()
              report(false, from.text)
              continue
            }
            // 能取的区间从中间开始：之前的不读（数据源会拒）。
            if (from && covered < from.time - 1) {
              covered = from.time - 1
              restart()
            }
            const push = (to: number) => {
              const ready = buffer.filter((trade) => trade.time <= to)
              buffer = buffer.slice(ready.length)
              sent = to
              if (ready.length) onTrades(ready)
            }
            // 一笔都不许跳的（every）：读到一窗推一窗，不把一整段攒在内存里。
            while (every && covered < at) {
              await readTo(Math.min(at, covered + window))
              push(Math.min(at, covered))
            }
            if (covered < at) await readTo(at)
            push(at)
            report(true)
            // 后台往前预取（不等它；失败了下一次推送时会重读并报出来）。
            const ahead = Math.min(at + PREFETCH_MS, Math.floor(wall()) - SETTLE_MS)
            if (ahead > covered) readTo(ahead).catch(() => {})
          } while (again && !abort.signal.aborted)
        } catch (error) {
          if (!abort.signal.aborted)
            report(
              false,
              /*i18n*/ {
                id: 'market.replay.tradesFailed',
                message: '回放取逐笔失败：{reason}',
                values: { reason: errorText(error) },
              },
            )
        } finally {
          busy = false
        }
      }
      void tick()
      const stop = clock.every(TICK_MS, () => void tick())
      return () => {
        abort.abort()
        generation.abort()
        stop()
      }
    },
  }
}

/** 已经收盘的一根 K 线（回放按 K 线估算撮合用，#394）：end 是收盘时刻（不含）。 */
export type ClosedBar = {
  time: number
  end: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/**
 * 回放里订一路 K 线（withHistoryReplay 的 subscribeBars：正在走的那一根会反复推），只往下交已经收盘的：
 * 后一根出现了，前一根才算收盘（后一根的开盘不晚于回放时刻，前一根的收盘也就不晚于它）。interval 要是定长的周期。
 * 返回给 subscribeBars 的 onBar。
 */
export function closedBars(interval: string, onBars: (bars: ClosedBar[]) => void): (bar: Bar) => void {
  const frame = parseFrame(interval)
  const ms = frame ? frameMs(frame) : null
  if (!ms) throw new Error(`不是定长的周期：${interval}`)
  let pending: Bar | null = null
  return (bar) => {
    if (pending && bar.time < pending.time) return
    if (pending && bar.time > pending.time) {
      const { time, open, high, low, close, volume } = pending
      onBars([{ time, end: time + ms, open, high, low, close, volume }])
    }
    pending = bar
  }
}

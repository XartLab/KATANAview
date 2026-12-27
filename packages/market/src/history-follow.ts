// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Trade } from '@katanaview/chart/datafeed'
import { frameMs } from './frames'
import { textOf, type Text } from './wire/message'
import type { MatchClock } from './wire/replay-matching'
import type { ServedFeed } from './wire/source'

// 回放撮合读行情的唯一一条路（决策记录 0032）：每个回放账户记着「已撮合到哪一刻」（after），这里只交 (after, 页面确认播到的那一刻] 之间的行情，
// 按时间先后、一笔一根不缺，交出去才往前推。所以：
// - 取数是异步的，交的时候按当下确认的那一刻截断：暂停、换周期以后才取回来的，多出来的留着，等回放走到再交；
// - 没取完、取失败，进度不动，下次从这里接着取；
// - 退出再继续，从存着的那一刻接着交，中间那段补上。
// 界面看的订阅（history-replay.ts）跳远了只推最近一段，不能拿来撮合。

/** 已经收盘的一根 K 线（按 K 线估算撮合用，#394）：end 是收盘时刻（不含）。 */
export type ClosedBar = {
  time: number
  end: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** 跟得上没有：loading 第一次取数还没回来（一开始就先报它）；null 跟得上；behind 还在取、落后于回放时刻；failed 取不到，会自己再试。 */
export type FollowState = null | 'loading' | 'behind' | { failed: Text }

export type Follower = {
  stop: () => void
  /** 交到现在该交的那一刻了，也取到过数据源的回答。 */
  caughtUp: () => boolean
  /** 见到的最新一笔（一根）的时刻，包括取到了、还没交的；一笔没有是 -Infinity。 */
  newest: () => number
}

export type FollowHandlers<T> = {
  /** through：到这一刻为止的行情都交完了（这一批可以是空的）。 */
  onItems: (items: T[], through: number) => void
  onState: (state: FollowState) => void
}

/** 看多久一次回放时钟：同服务回放时最勤的定时（clock.ts 的 REPLAY_TICK_MS）。 */
const TICK_MS = 100
/** 最近这么久的行情可能还没落库，先不读。 */
const SETTLE_MS = 2000
/** 往回放时刻之后预取多久（只放在这里，过了回放时刻才交）：走到块边界时不用停下来等。 */
const PREFETCH_MS = 5 * 60_000
/** 取失败、或者源里还没有最新这一根时，隔多久再试。 */
const RETRY_MS = 1000
const RETRY_MAX_MS = 15_000

/** 逐笔每窗最多要多少笔：到了上限说明可能被截（源给的是窗里最近的 limit 笔），窗减半重取。 */
const WINDOW_LIMIT = 5000
/** 每窗大约想要多少笔：少于一半窗放大一倍，多于两倍缩小一半。 */
const WINDOW_TARGET = 1000
const WINDOW_MIN_MS = 1
const WINDOW_MAX_MS = 60 * 60_000
const WINDOW_START_MS = 60_000
/** K 线一次要多少根。 */
const BARS_PAGE = 1000
/** 刚收盘这么久以内源里没有这一根，当成还没落库；更早还没有就是真没有（交易所停过）。 */
const LATE_BAR_MS = 60_000

/** 读 (after, …] 的下一段，最多读到 to；covered 是真读全了的那一刻，读不到新的就等于 after。 */
type Read<T> = (after: number, to: number, signal: AbortSignal) => Promise<{ items: T[]; covered: number }>

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

function follow<T>(
  clock: MatchClock,
  wall: () => number,
  after: number,
  read: Read<T>,
  timeOf: (item: T) => number,
  failedText: (reason: string) => Text,
  { onItems, onState }: FollowHandlers<T>,
): Follower {
  const abort = new AbortController()
  let cursor = after
  let covered = after
  let buffer: T[] = []
  let newest = -Infinity
  let busy = false
  let retryAt = 0
  let failures = 0
  /** 取到过一次：知道这里取不取得到了。 */
  let probed = false
  let state = ''
  const report = (next: FollowState) => {
    const key = JSON.stringify(next)
    if (key === state) return
    state = key
    onState(next)
  }
  /** 现在能交到哪一刻：每次都现读页面确认播到的那一刻，不用发起取数时的那个。 */
  const horizon = () => Math.min(Math.floor(clock.confirmed()), Math.floor(wall()) - SETTLE_MS)
  const deliver = (to = Math.min(horizon(), covered)) => {
    if (clock.paused?.()) return
    if (to <= cursor) return
    const ready = buffer.filter((item) => timeOf(item) <= to)
    try {
      onItems(ready, to)
    } catch (error) {
      clock.retry?.(() => tick(to))
      throw error
    }
    cursor = to
    buffer = buffer.filter((item) => timeOf(item) > to)
    clock.poke?.()
  }
  async function fetch() {
    busy = true
    try {
      while (covered < horizon() + PREFETCH_MS) {
        const to = Math.floor(wall()) - SETTLE_MS
        if (covered >= to) {
          probed = true
          break
        }
        const next = await read(covered, to, abort.signal)
        if (abort.signal.aborted) return
        failures = 0
        probed = true
        if (next.covered <= covered) {
          retryAt = wall() + RETRY_MS
          break
        }
        buffer.push(...next.items)
        if (next.items.length > 0) newest = timeOf(next.items[next.items.length - 1])
        covered = next.covered
        deliver()
        if (abort.signal.aborted) return
        if (cursor >= horizon()) report(null)
      }
    } catch (error) {
      if (abort.signal.aborted) return
      retryAt = wall() + Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** failures)
      failures += 1
      // 只是预取失败、撮合还跟得上：不用说，下次再取
      if (!probed || cursor < horizon()) report({ failed: failedText(errorText(error)) })
    } finally {
      busy = false
    }
  }
  const tick = (through?: number) => {
    if (abort.signal.aborted || clock.paused?.()) return
    deliver(through)
    if (abort.signal.aborted) return
    if (!probed) {
      if (failures === 0) report('loading')
    } else if (cursor >= horizon()) report(null)
    // 过了一拍还没取完：落后于回放时刻了（取不到的原因留着，不盖掉）
    else if (failures === 0) report('behind')
    if (!busy && wall() >= retryAt && covered < horizon() + PREFETCH_MS) void fetch()
  }
  const stop = clock.every(TICK_MS, tick)
  tick()
  return {
    caughtUp: () => probed && cursor >= horizon(),
    newest: () => newest,
    stop() {
      abort.abort()
      stop()
    },
  }
}

export type FollowSource = {
  feed: Pick<ServedFeed, 'getBars' | 'getTrades'>
  clock: MatchClock
  wall: () => number
  /** 逐笔最早能取到哪一刻和取不到的原因；没有限制是 null。 */
  tradesFrom?: (symbol: string) => { time: number; text: Text } | null
}

/** feed 要给整段历史（不按回放时刻截）：截断只在这里做一次。 */
export function followTrades(
  { feed, clock, wall, tradesFrom }: FollowSource,
  request: { symbol: string; after: number },
  handlers: FollowHandlers<Trade>,
): Follower {
  let window = WINDOW_START_MS
  const read: Read<Trade> = async (after, to, signal) => {
    const from = tradesFrom?.(request.symbol)
    // 接着的那一刻源已经给不了：明说，不跳过去
    if (from && after + 1 < from.time) throw new Error(textOf(from.text))
    for (;;) {
      const covered = Math.min(to, after + window)
      const items = await feed.getTrades!({
        symbol: request.symbol,
        start: after + 1,
        end: covered,
        limit: WINDOW_LIMIT,
        signal,
      })
      signal.throwIfAborted()
      if (items.length >= WINDOW_LIMIT && covered - after > WINDOW_MIN_MS) {
        window = Math.max(WINDOW_MIN_MS, Math.floor((covered - after) / 2))
        continue
      }
      if (items.length < WINDOW_TARGET / 2) window = Math.min(WINDOW_MAX_MS, window * 2)
      else if (items.length > WINDOW_TARGET * 2) window = Math.max(WINDOW_MIN_MS, Math.floor(window / 2))
      return { items, covered }
    }
  }
  return follow(
    clock,
    wall,
    request.after,
    read,
    (trade) => trade.time,
    (reason) => {
      return /*i18n*/ {
        id: 'market.replay.tradesFailed',
        message: '回放取逐笔失败：{reason}',
        values: { reason },
      }
    },
    handlers,
  )
}

/** interval 要是定长的周期。一根算在它收盘的那一刻：正走到一半的不交，收盘了整根交。 */
export function followBars(
  { feed, clock, wall }: FollowSource,
  request: { symbol: string; interval: string; after: number },
  handlers: FollowHandlers<ClosedBar>,
): Follower {
  const span = frameMs(request.interval)
  if (span === null) throw new Error(`不是定长的周期：${request.interval}`)
  const read: Read<ClosedBar> = async (after, to, signal) => {
    const first = Math.floor(after / span) * span
    const last = Math.min(Math.floor(to / span) * span - span, first + (BARS_PAGE - 1) * span)
    if (last < first) return { items: [], covered: to }
    const bars: Bar[] = await feed.getBars({
      symbol: request.symbol,
      interval: request.interval,
      start: first,
      end: last,
      limit: (last - first) / span + 1,
      signal,
    })
    signal.throwIfAborted()
    const items = bars
      .filter((bar) => bar.time >= first && bar.time <= last)
      .map(({ time, open, high, low, close, volume }) => ({ time, end: time + span, open, high, low, close, volume }))
    const newest = items.at(-1)?.end ?? after
    const late = newest < last + span && last + span > wall() - LATE_BAR_MS
    return { items, covered: late ? Math.max(after, newest) : last + span }
  }
  return follow(
    clock,
    wall,
    request.after,
    read,
    (bar) => bar.end,
    (reason) => {
      return /*i18n*/ { id: 'market.replay.barsFailed', message: '回放取 K 线失败：{reason}', values: { reason } }
    },
    handlers,
  )
}

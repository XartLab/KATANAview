// SPDX-License-Identifier: AGPL-3.0-only
import {
  tradeBars,
  type Bar,
  type BarProgress,
  type Datafeed,
  type Trade,
  type TradeBarRule,
  type TradeBars,
} from '@katanaview/chart'
import type { PackageMessage } from '../../../i18n/translate-message'

// 逐笔建柱的数据服务（#101、#102）：在订单流 Worker 里按天取逐笔、建柱，再接着实时成交往下建；图表只收建好的柱。
// 柱每个 UTC 日开头断开（图表包决策记录 0011），所以按整天取：先建今天（从 0 点到现在），出图，再一天一天往前补到「加载天数」
// （照 ATAS 每个周期的默认加载天数）。今天的柱要从 0 点算起，没法先出最近的几根；建的时候报进度。
// 先订实时再取历史：取历史期间到的实时成交先排着，今天建完再接上，按「历史取到的最后一毫秒 + 那一毫秒的成交 id」去重。

export const DAY = 86_400_000
/**
 * 取逐笔的时间窗（#347）：先取一分钟，之后按取到的笔数调整，目标每窗约 WINDOW_TARGET 笔，最宽一小时、一次最多放宽到四倍；
 * 一个窗里的成交撞上上限（可能被截掉了一段）就把窗减半重取。上一窗还在等的时候下一窗已经发出去（流水线）。
 */
const WINDOW_START = 60_000
const WINDOW_MAX = 60 * 60_000
const WINDOW_TARGET = 10_000
const LIMIT = 50_000
/** 一天最多建多少根：再多是柱子设得太小，图也看不清，还会把内存吃满。 */
export const MAX_BARS_PER_DAY = 20_000
/**
 * Order Flow（一笔一根）最多留多少根：实时一直往下建，到了这个数丢掉早的一半、整份重发（ATAS 的 Order Flow Indicator 留 2000 笔，
 * 到了丢掉早的 1000）。加载也按它算密不密。
 */
export const MAX_TRADE_BARS = 100_000
/** 连续算多久让一下，好处理关闭这类消息（毫秒）。 */
const SLICE_MS = 50

/** since：只加载今天最近多久的逐笔（毫秒，Order Flow 用）；null 从今天 0 点起。 */
export type SeriesOptions = {
  symbol: string
  rule: TradeBarRule
  tickSize: number
  days: number
  since: number | null
  /** 数据源没给主动方向的成交补推方向（图表包 tradeBars 的 inferSide）；不传是关。 */
  inferSide?: boolean
}

/**
 * 服务往外报的事：
 * - building：正在建第 day 天（0 是今天，1 是昨天…）的柱，done 是这一天建到了几成。
 * - bars：今天的柱建好了（整份），之后的实时更新按它的序号。
 * - update：实时成交改了今天的柱：从第 from 根起换成 bars（第一根可能是改前面的，其余是新开的），
 *   换完一共 from + bars.length 根，比原来少时多出来的去掉（Line break 暂定的线又不成立）。
 *   bars、update 都带正在形成的那根还差多少收柱（progress，照 ATAS 的 Bar Timer）。
 * - older：更早的一天建好了，接在左边。
 * - done：加载天数都补完了；更早的哪一天没建出来时带上原因（今天的柱照常，实时照常）。
 * - live：实时连接的状态；error：今天的柱建不出来，停了（退订实时）。
 */
export type SeriesEvent =
  | { type: 'building'; day: number; done: number }
  | { type: 'bars'; bars: Bar[]; progress: BarProgress | null }
  | { type: 'update'; from: number; bars: Bar[]; progress: BarProgress | null }
  | { type: 'older'; bars: Bar[] }
  | { type: 'done'; message?: PackageMessage | string }
  | { type: 'live'; live: boolean; message?: PackageMessage | string }
  | { type: 'error'; message: PackageMessage | string }

/** 时钟与让步：now 是现在的 epoch 毫秒（决定今天是哪天），clock 是单调时钟（切片用），pause 让出线程一下。 */
export type SeriesEnv = { now(): number; clock(): number; pause(): Promise<void> }

class TooDense extends Error {}

/** 打开一条柱序列：订实时、建今天、往前补；返回关闭函数（取消进行中的请求、退订）。 */
export function openTradeSeries(
  feed: Datafeed,
  options: SeriesOptions,
  emit: (event: SeriesEvent) => void,
  env: SeriesEnv,
): () => void {
  const getTrades = feed.getTrades?.bind(feed)
  const subscribeTrades = feed.subscribeTrades?.bind(feed)
  if (!getTrades || !subscribeTrades) {
    emit({
      type: 'error',
      message: /*i18n*/ { id: 'flow.noTrades', message: '这个数据源没有逐笔成交，建不了非时间柱。' },
    })
    return () => {}
  }
  const abort = new AbortController()
  const { signal } = abort
  const { symbol, rule, tickSize, inferSide } = options
  const today = tradeBars(rule, tickSize, { inferSide })
  const end = env.now()
  const start = Math.max(Math.floor(end / DAY) * DAY, options.since === null ? -Infinity : end - options.since)
  const limit = rule.type === 'trades' ? MAX_TRADE_BARS : MAX_BARS_PER_DAY
  // 今天的历史取到哪一毫秒、那一毫秒有哪几笔：实时成交里早于它的、同一毫秒已经算过的不再算。从今天 0 点前一毫秒起：
  // 今天还没有历史时，实时推来的昨天的成交（跨零点还在路上的、订阅时重放的）也不算进今天。
  let edge = { time: start - 1, ids: new Set<string>() }
  let queue: Trade[] | null = []

  const absorb = (batch: readonly Trade[]) =>
    today.push(batch.filter((trade) => trade.time > edge.time || (trade.time === edge.time && !edge.ids.has(trade.id))))
  // 实时成交照数据源的约定从订阅那一刻起不重不漏（断线补齐由数据源负责，跟盘口一样），所以历史取到订阅之后的 end 就接得上。
  let unsubscribe = () => {}
  try {
    unsubscribe = subscribeTrades(
      { symbol },
      (batch) => {
        if (signal.aborted) return
        if (queue) {
          queue.push(...batch)
          return
        }
        const before = today.bars.length
        const from = absorb(batch)
        if (today.bars.length > limit) {
          today.trim(limit / 2)
          emit({ type: 'bars', bars: [...today.bars], progress: today.progress() })
          return
        }
        if (from < today.bars.length || today.bars.length < before)
          emit({ type: 'update', from, bars: today.bars.slice(from), progress: today.progress() })
      },
      (live, message) => {
        if (!signal.aborted) emit({ type: 'live', live, message })
      },
    )
  } catch (error) {
    emit({ type: 'error', message: reason(error) })
    return () => {}
  }
  const stop = () => {
    abort.abort()
    unsubscribe()
  }

  /** 把 [from, to] 的逐笔按时间窗取来建进 builder；onTrades 看每一批（今天用它记历史的边）。 */
  const load = async (
    builder: TradeBars,
    day: number,
    from: number,
    to: number,
    onTrades?: (trades: readonly Trade[]) => void,
  ) => {
    type Window = { at: number; until: number; span: number; cancel: AbortController; trades: Promise<Trade[]> }
    /** 发一个窗的请求；窗各有自己的取消，被推翻（撞上限要重取）的窗不留在线上。 */
    const open = (at: number, span: number): Window => {
      const until = Math.min(at + span - 1, to)
      const cancel = new AbortController()
      const link = () => cancel.abort(signal.reason)
      signal.addEventListener('abort', link, { once: true })
      const trades = getTrades({ symbol, start: at, end: until, limit: LIMIT, signal: cancel.signal }).finally(() =>
        signal.removeEventListener('abort', link),
      )
      // 被推翻的窗没人再等它的结果：吞掉取消带来的拒绝，免得成未处理的拒绝。
      trades.catch(() => {})
      return { at, until, span, cancel, trades }
    }
    let width = WINDOW_START
    let current: Window | null = open(from, width)
    let slice = env.clock()
    while (current) {
      // 流水线：等这一窗的时候下一窗已经在路上（服务生成、编码，和这边解码、建柱各占一头，不再轮流等）。
      const next: Window | null = current.until < to ? open(current.until + 1, width) : null
      let trades: Trade[]
      try {
        trades = await current.trades
      } catch (error) {
        next?.cancel.abort()
        throw error
      }
      if (signal.aborted) {
        next?.cancel.abort()
        return
      }
      if (trades.length >= LIMIT) {
        next?.cancel.abort()
        if (current.until === current.at) throw new Error(`成交太密：同一毫秒超过 ${LIMIT} 笔，取不全。`)
        width = Math.max(1, Math.floor(current.span / 2))
        current = open(current.at, width)
        continue
      }
      builder.push(trades)
      if (builder.bars.length > limit) {
        next?.cancel.abort()
        throw new TooDense()
      }
      onTrades?.(trades)
      // 下一窗起的宽度按这一窗的密度定，目标每窗约 WINDOW_TARGET 笔，一次最多放宽到四倍。
      const fitted = trades.length === 0 ? Infinity : Math.floor((current.span * WINDOW_TARGET) / trades.length)
      width = Math.max(1, Math.min(fitted, current.span * 4, WINDOW_MAX))
      current = next
      if (env.clock() - slice >= SLICE_MS) {
        emit({ type: 'building', day, done: ((current?.at ?? to + 1) - from) / (to - from + 1) })
        await env.pause()
        if (signal.aborted) return
        slice = env.clock()
      }
    }
  }

  void (async () => {
    try {
      emit({ type: 'building', day: 0, done: 0 })
      await load(today, 0, start, end, (trades) => {
        if (trades.length === 0) return
        const last = trades[trades.length - 1].time
        if (last > edge.time) edge = { time: last, ids: new Set() }
        for (let i = trades.length - 1; i >= 0 && trades[i].time === last; i--) edge.ids.add(trades[i].id)
      })
    } catch (error) {
      // 今天的柱建不出来：停下来（退订，排着的实时成交也不留），告诉图表为什么。
      if (signal.aborted) return
      stop()
      emit({ type: 'error', message: reason(error, rule) })
      return
    }
    if (signal.aborted) return
    const queued = queue ?? []
    queue = null
    absorb(queued)
    emit({ type: 'bars', bars: [...today.bars], progress: today.progress() })
    // 更早的几天：没有成交的那天（周末、节假日、数据开始之前）跳过接着往前；哪一天建不出来就停在那里，今天的柱与实时照常。
    for (let day = 1; day < options.days; day++) {
      const older = tradeBars(rule, tickSize, { inferSide })
      const from = start - day * DAY
      emit({ type: 'building', day, done: 0 })
      try {
        await load(older, day, from, from + DAY - 1)
      } catch (error) {
        if (signal.aborted) return
        emit({
          type: 'done',
          message: /*i18n*/ {
            id: 'flow.olderFailed',
            message: '{day} 天前的柱没建出来：{reason}',
            values: { day, reason: reason(error, rule) },
          },
        })
        return
      }
      if (signal.aborted) return
      if (older.bars.length > 0) emit({ type: 'older', bars: [...older.bars] })
    }
    emit({ type: 'done' })
  })()

  return stop
}

function reason(error: unknown, rule?: TradeBarRule): PackageMessage | string {
  if (error instanceof TooDense && rule?.type === 'trades')
    return /*i18n*/ {
      id: 'flow.tooDenseTrades',
      message: '成交太密：超过 {max} 笔。少加载一些分钟。',
      values: { max: MAX_TRADE_BARS.toLocaleString('en-US') },
    }
  if (error instanceof TooDense)
    return /*i18n*/ {
      id: 'flow.tooDenseBars',
      message: '柱太密：一天超过 {max} 根。把柱子调大一些。',
      values: { max: MAX_BARS_PER_DAY.toLocaleString('en-US') },
    }
  return error instanceof Error ? error.message : String(error)
}

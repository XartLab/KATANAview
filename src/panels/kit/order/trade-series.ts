// SPDX-License-Identifier: AGPL-3.0-only
import {
  tradeBars,
  type Bar,
  type BarProgress,
  type Datafeed,
  type Trade,
  type TradeBarRule,
  type TradeBars,
  type RecordedBars,
  type TradeCoverage,
} from '@katanaview/chart'
import type { PackageMessage } from '../../../i18n/translate-message'

// 逐笔建柱的数据服务（#101、#102）：在订单流 Worker 里按天取逐笔、建柱，再接着实时成交往下建；图表只收建好的柱。
// 柱每个 UTC 日开头断开（图表包决策记录 0011），所以按整天取：先建今天（从 0 点到现在），出图，再一天一天往前补到「加载天数」
// （照 ATAS 每个周期的默认加载天数）。今天的柱要从 0 点算起，没法先出最近的几根；建的时候报进度。
// 数据源自己存着逐笔的（getTradeCoverage、getTradeBars，#1786）走两条快路：
// - 时间柱：柱由数据源从存着的逐笔建好直接给，一天几百万笔不用拉过来；按「加载天数 × 24 小时」滚动回溯（对齐到柱起点，跨 UTC 零点不留白），
//   还在往回补的那一段先出已有的，每隔几秒要一次新补上的，接在左边。
// - 别的柱：要从 0 点算起才准，存着的还没补到 0 点就先从补到的那一刻建起来出图，补全了再整份重建。
// 补到哪儿、哪一段没有，用 coverage 事件说出来：缺了成交的那几根不画，缺口前那一根标上 gapAfter，图上画断开，也不装作连续。
// 数据源断线重连后实时成交马上接着来，断着的那一段由它的存档去补（OKX 适配器）：补上以后这边整份重建。
// 先订实时再取历史：取历史期间到的实时成交先排着，今天建完再接上，按「历史取到的最后一毫秒 + 那一毫秒的成交 id」去重。

export const DAY = 86_400_000
/** time 所在那一根时间柱的起点（按每个 UTC 日 0 点对齐，同 trade-archive.ts / tradeBars）。 */
const barStart = (time: number, ms: number) => {
  const day = Math.floor(time / DAY) * DAY
  return day + Math.floor((time - day) / ms) * ms
}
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
/** 数据源还在往回补逐笔时，隔多久问一次又补到哪儿了：OKX 按限频一秒约 900 笔，3 秒够补出 BTC 永续几十秒到一分钟的成交。 */
const FILL_POLL_MS = 3_000
/** 图已经出了、取更早的失败时重试几次：每 3 秒一次共一分钟，本机服务重启（实测 8 秒内）等得过来。 */
const RECORD_RETRIES = 20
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
 * - coverage：数据源存着的逐笔从现在往回有到 from（null 是还没有）；filling 还在往回补；hole 是中间正在补的一段（更早的已经画了，
 *   补上后整份重建）；lost 是补不回来的几段；ended 是再早的不会有了。
 * - live：实时连接的状态；error：今天的柱建不出来，停了（退订实时）。
 */
export type SeriesEvent =
  | { type: 'building'; day: number; done: number }
  | { type: 'bars'; bars: Bar[]; progress: BarProgress | null }
  | { type: 'update'; from: number; bars: Bar[]; progress: BarProgress | null }
  | { type: 'older'; bars: Bar[] }
  | { type: 'done'; message?: PackageMessage | string }
  | { type: 'coverage'; coverage: SeriesCoverage }
  | { type: 'live'; live: boolean; message?: PackageMessage | string }
  | { type: 'error'; message: PackageMessage | string }

/** 数据源存着的逐笔覆盖到哪儿（coverage 事件）。 */
export type SeriesCoverage = {
  /** 报这一次时的现在（epoch 毫秒）：「已补到多久前」按它算。 */
  at: number
  from: number | null
  filling: boolean
  ended: boolean
  hole?: { from: number; to: number }
  lost: { from: number; to: number }[]
}

/** 时钟与让步：now 是现在的 epoch 毫秒（决定今天是哪天），clock 是单调时钟（切片用），pause 让出线程一下，wait 等一会儿（signal 取消时提前回来）。 */
export type SeriesEnv = {
  now(): number
  clock(): number
  pause(): Promise<void>
  wait(ms: number, signal: AbortSignal): Promise<void>
}

/** SeriesEnv 的 wait：等 ms 毫秒，signal 取消时提前回来。 */
export const waitFor = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })

class TooDense extends Error {}

/** 打开一条柱序列：订实时、建今天、往前补；返回关闭函数（取消进行中的请求、退订）。 */
export function openTradeSeries(
  feed: Datafeed,
  options: SeriesOptions,
  emit: (event: SeriesEvent) => void,
  env: SeriesEnv,
): () => void {
  let closed = false
  let stop = () => {}
  /** 开一轮；存着的逐笔后来补全了（again）就整份重建：新的一轮出了图再关旧的，中间旧图照常走。 */
  const round = (previous: () => void) => {
    let fresh = false
    const show = () => {
      if (fresh) return
      fresh = true
      previous()
    }
    const mine = openOnce(
      feed,
      options,
      (event) => {
        if (closed) return
        // 重建时：图出来以前的进度不报；建不出来就留着旧的那一轮。
        if (event.type === 'bars') show()
        if (fresh || previous === none) emit(event)
      },
      env,
      () => {
        if (closed) return
        const old = mine
        const next = round(old)
        stop = () => {
          old()
          next()
        }
      },
    )
    return mine
  }
  const none = () => {}
  stop = round(none)
  return () => {
    closed = true
    stop()
  }
}

function openOnce(
  feed: Datafeed,
  options: SeriesOptions,
  emit: (event: SeriesEvent) => void,
  env: SeriesEnv,
  again: () => void,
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
  /** 断过、还没重连上。 */
  let dropped = false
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
        if (signal.aborted) return
        emit({ type: 'live', live, message })
        if (!live) dropped = true
        else if (dropped) {
          dropped = false
          void rejoin()
        }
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
    let current: Window | null = from > to ? null : open(from, width)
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

  /** 历史建好了：接上排着的实时成交，出图。 */
  const ready = () => {
    const queued = queue ?? []
    queue = null
    absorb(queued)
    emit({ type: 'bars', bars: [...today.bars], progress: today.progress() })
  }

  const lost: { from: number; to: number }[] = []
  /** 中间正在补的一段：跳过它先画更早的，补上以后整份重建。最多记离现在最近的一段（数据源也是先补它）。 */
  let hole: { from: number; to: number } | null = null
  const report = (from: number | null, found: Pick<TradeCoverage, 'rest' | 'gaps' | 'lost'>) => {
    for (const gap of found.gaps) if (gap.lost) lost.push({ from: gap.from, to: gap.to })
    if (found.rest === 'lost' && found.lost) lost.push({ from: found.lost.from, to: found.lost.to })
    lost.sort((a, b) => a.from - b.from || a.to - b.to)
    const merged: { from: number; to: number }[] = []
    for (const item of lost) {
      const prev = merged.at(-1)
      if (prev && (item.from < prev.to || (item.from === prev.to && item.from === item.to))) {
        if (item.to > prev.to) prev.to = item.to
      } else merged.push({ from: item.from, to: item.to })
    }
    lost.length = 0
    lost.push(...merged)
    emit({
      type: 'coverage',
      coverage: {
        at: env.now(),
        from,
        filling: hole !== null || found.rest === 'filling',
        ended: found.rest === 'end',
        ...(hole ? { hole } : {}),
        lost: [...lost],
      },
    })
  }

  let rebuilding = false
  const rebuild = () => {
    if (rebuilding) return
    rebuilding = true
    again()
  }

  /** 断线重连上了：存着逐笔的数据源不把断着的那段推过来，等它的存档补上再整份重建；没在存的数据源自己补推，不用管。 */
  const rejoin = async () => {
    const last = today.bars.at(-1)
    const from = last?.lastTime ?? last?.time ?? start
    while (!signal.aborted) {
      const found = await feed
        .getTradeCoverage?.({ symbol, start: from, end: env.now(), signal })
        .catch(() => undefined)
      if (signal.aborted || found === null) return
      if (found) {
        if (found.rest !== 'filling') return rebuild()
        const gap = found.gaps.filter((each) => !each.lost).at(-1)
        const at = today.bars.filter((bar) => bar.time <= from).length - 1
        if (gap && !hole && at >= 0 && at < today.bars.length - 1) {
          hole = { from: gap.from, to: gap.to }
          Object.assign(today.bars[at], { gapAfter: true })
          emit({ type: 'update', from: at, bars: today.bars.slice(at), progress: today.progress() })
          report(found.from > env.now() ? null : found.from, found)
        }
      } else if (!feed.getTradeCoverage) return
      await env.wait(FILL_POLL_MS, signal)
    }
  }

  /** 时间柱从数据源存着的逐笔直接要；这个品种没有在存回 false，走下面现取现建的老路。 */
  const fromRecord = async (ms: number): Promise<boolean> => {
    const getTradeBars = feed.getTradeBars?.bind(feed)
    if (!getTradeBars) return false
    const ask = async (from: number, to?: number): Promise<RecordedBars | null> => {
      const got = await getTradeBars({
        symbol,
        ms,
        tickSize,
        start: from,
        ...(to === undefined ? {} : { end: to }),
        signal,
      })
      if (!got || got.bars.every((bar) => bar.orderSizes && bar.bigOrders)) return got
      // 旧版服务汇总的柱不带单笔大小，不能让按单笔算的指标把它当成一笔大单都没有：今天的当成没有在存，走现取现建的老路；
      // 更早的（今天还没有成交，没认出来）这一段从逐笔重建。
      if (to === undefined) return null
      const older = tradeBars(rule, tickSize, { inferSide })
      await load(older, Math.max(1, Math.ceil((start - from) / DAY)), got.from, to)
      return { ...got, bars: [...older.bars] }
    }
    const first = await ask(start)
    if (!first) return false
    if (signal.aborted) return true
    today.resume(first.bars, first.edge.order)
    edge = { time: first.edge.time, ids: new Set(first.edge.ids) }
    ready()
    let shown = first.from
    let shownBars = first.bars.length
    let found: TradeCoverage = first
    /** 从现在往回不缺的到哪儿（跳过一段以后就停在那一段上面）；现在这一根都还不全就是 null。 */
    let contiguous = first.bars.length === 0 && (first.rest === 'filling' || first.from > end) ? null : shown
    report(contiguous, found)
    // 按加载天数 × 24 小时滚动回溯（对齐到柱边界）：UTC 换日后今天只有几分钟或 0 根柱时，昨天存着的柱照样画出来（#3769）。
    const floor = barStart(end - options.days * DAY, ms)
    /** 还没出的那一段的末尾（不含）；一次最多要一个 UTC 日。 */
    let head = found.rest === 'complete' ? start : first.from
    /** 从这一刻起补全了就整份重建：跳过了一段，或者现在这一根还缺开头（刚开始录、刚断过，1 小时的柱要补几分钟）。 */
    let since: number | null = null
    /** 还没出的那一段和已经出的之间缺着：出的时候在最后一根上标出来。 */
    let broken = false
    if (first.bars.length === 0 && found.rest === 'filling') {
      const current = barStart(env.now(), ms)
      const serverBar = Math.max(start, barStart(first.from - 1, ms))
      head = Math.max(current, serverBar)
      since = Math.min(current, serverBar)
    }
    const healed = async (): Promise<boolean> => {
      if (since === null) return false
      const now = await feed.getTradeCoverage?.({ symbol, start: since, end: env.now(), signal }).catch(() => null)
      return !!now && now.rest !== 'filling' && now.gaps.every((gap) => gap.lost)
    }
    while (!signal.aborted) {
      const gap: TradeCoverage['gaps'][number] | undefined =
        found.rest === 'filling' ? found.gaps.filter((each) => !each.lost && each.to <= shown).at(-1) : undefined
      if (gap) {
        if (!hole) hole = { from: gap.from, to: gap.to }
        else if (gap.to >= hole.from - 1 && gap.from <= hole.to + 1)
          hole = { from: Math.min(hole.from, gap.from), to: Math.max(hole.to, gap.to) }
        since = since === null ? gap.from : Math.min(since, gap.from)
        report(contiguous, found)
        const before = barStart(gap.from, ms)
        // 相等是只缺现在这一根里的一截：它前面的照样接着取。
        if (before > head) break
        head = before
        broken = true
      } else if (found.rest === 'filling') {
        await env.wait(FILL_POLL_MS, signal)
        if (signal.aborted) return true
        if (await healed()) {
          rebuild()
          return true
        }
      } else if (found.rest === 'end') break
      else if (found.rest === 'lost' && found.lost) {
        // 跳过补不回来的那一段：缺口两头的柱都不全，从缺口前面最后一根整的接着。
        const before = barStart(found.lost.from, ms)
        if (before > head || (before === head && found !== first)) break
        head = before
        broken = true
      }
      if (signal.aborted || head <= floor) break
      const from = Math.max(floor, Math.floor((head - 1) / DAY) * DAY)
      emit({ type: 'building', day: Math.max(1, Math.ceil((start - from) / DAY)), done: 0 })
      let next: RecordedBars | null = null
      for (let failures = 0; ; failures++) {
        try {
          next = await ask(from, head - 1)
          break
        } catch (error) {
          if (signal.aborted) return true
          // 图已经出了：服务断一下就歇一会儿再取；一直取不到才停下说原因，已有的柱与实时照常。
          if (failures >= RECORD_RETRIES) {
            emit({ type: 'done', message: olderFailed(Math.max(1, Math.ceil((start - from) / DAY)), error, rule) })
            return true
          }
          await env.wait(FILL_POLL_MS, signal)
          if (signal.aborted) return true
        }
      }
      if (!next || signal.aborted) break
      const edgeBar = next.bars.at(-1)
      if (edgeBar) {
        // 已经出的那一份是空的（现在这一根都还不全）就没有断口可画。
        const cut = broken && shownBars > 0
        broken = false
        shownBars += next.bars.length
        emit({ type: 'older', bars: cut ? [...next.bars.slice(0, -1), { ...edgeBar, gapAfter: true }] : next.bars })
      }
      shown = next.from
      if (next.from < head) head = next.from
      if (next.rest === 'complete') head = from
      found = next
      if (!hole && since === null) contiguous = shown
      report(contiguous, found)
    }
    if (signal.aborted) return true
    emit({ type: 'done' })
    while (since !== null) {
      await env.wait(FILL_POLL_MS, signal)
      if (signal.aborted) return true
      if (await healed()) {
        rebuild()
        return true
      }
    }
    return true
  }

  /**
   * 存着的逐笔在 [from, to] 里补到哪儿了；数据源不存、这个品种没在存、末尾就没有又不会补的，都当不用等。
   * from 可能比 to 还晚：一笔都还没有（刚重启），但会补上。
   */
  const coverageOf = async (from: number, to: number): Promise<TradeCoverage | null> => {
    const found = await feed.getTradeCoverage?.({ symbol, start: from, end: to, signal })
    return found && (found.from <= to || found.rest === 'filling') ? found : null
  }

  void (async () => {
    let partial: TradeCoverage | null = null
    try {
      emit({ type: 'building', day: 0, done: 0 })
      if (rule.type === 'time' && options.since === null && (await fromRecord(rule.ms))) return
      const covered = await coverageOf(start, end)
      if (covered && covered.from > start) {
        partial = covered
        report(covered.from > end ? null : covered.from, covered)
      }
      await load(today, 0, partial?.from ?? start, end, (trades) => {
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
    ready()
    // 今天只建了后面一截：等存着的补到开头，整份重建（更早的几天等那一轮再补）。补不全的就到这里，缺在哪儿 coverage 说了。
    while (partial?.rest === 'filling') {
      await env.wait(FILL_POLL_MS, signal)
      if (signal.aborted) return
      partial = await coverageOf(start, end).catch(() => partial)
      if (!partial || partial.from <= start) return rebuild()
      report(partial.from > end ? null : partial.from, partial)
    }
    if (partial) {
      emit({ type: 'done' })
      return
    }
    // 更早的几天：没有成交的那天（周末、节假日、数据开始之前）跳过接着往前；哪一天建不出来就停在那里，今天的柱与实时照常。
    for (let day = 1; day < options.days; day++) {
      const older = tradeBars(rule, tickSize, { inferSide })
      const from = start - day * DAY
      emit({ type: 'building', day, done: 0 })
      try {
        let covered = await coverageOf(from, from + DAY - 1)
        while (covered?.rest === 'filling') {
          report(covered.from, covered)
          await env.wait(FILL_POLL_MS, signal)
          if (signal.aborted) return
          covered = await coverageOf(from, from + DAY - 1)
        }
        if (covered) report(covered.from, covered)
        await load(older, day, covered?.from ?? from, from + DAY - 1)
      } catch (error) {
        if (signal.aborted) return
        emit({
          type: 'done',
          message: olderFailed(day, error, rule),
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

const olderFailed = (day: number, error: unknown, rule: TradeBarRule): PackageMessage => {
  return /*i18n*/ {
    id: 'flow.olderFailed',
    message: '{day} 天前的柱没建出来：{reason}',
    values: { day, reason: reason(error, rule) },
  }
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

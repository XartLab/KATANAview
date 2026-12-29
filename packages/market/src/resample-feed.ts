// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, BarsRequest, BarsSubscription } from '@katanaview/chart/datafeed'
import { compareFrames, frameLabel, frameMs, frameTag, parseFrame, type Frame } from './frames'
import { bucketEnd, bucketRule, bucketStart, combineBars, type BucketRule } from './resample'
import { messageText, type Message } from './wire/message'
import type { ServedFeed, ServedStatusListener } from './wire/source'

// 数据源的周期合成（#225）：数据源只声明自己原生有哪些周期，别的周期从更小的原生周期合出来；原生就有的直接透传，不合成。
//
// 行为出处（只参考行为，不抄代码；2026-10-15 读自 TradingView Charting Library 文档
// https://www.tradingview.com/charting-library-docs/latest/connecting_data/time-and-sessions/configure-datafeed-resolutions/ ）：
// - 数据源声明自己给哪些周期（supported_resolutions、intraday_multipliers 等），库可以把小周期合成大周期，
//   但不能从日内合成日 / 周 / 月（日历边界要交易所日历，我们这里是 #193），也不能拿别的单位凑秒。
// - 多个小周期都能合时选哪个文档没写（待核对），选法是我们自己定的（pickBase，用户 2026-10-15 在 #225 里确认）。
// - 取数语义与原生一致：升序返回开盘时间在 [start, end] 里最近的 limit 根（图表包的 Datafeed.getBars）。

/** 数据源声明的原生周期：一张周期 id 的清单；'all' 是任何合法周期都原生给（模拟市场：它本来就能算任意桶，包装不多此一举）。 */
export type NativeFrames = readonly string[] | 'all'

export type ResampleOptions = {
  /** 这个品种原生有哪些周期。 */
  native: (symbol: string) => NativeFrames
  /** 向底周期取数一次最多要多少根，默认 1000（常见数据源每页的上限）。 */
  page?: number
}

const DAY = 86_400_000
/** 月没有定长，估底柱根数用平均月长（与 frames.ts 比大小用的一致）。 */
const AVERAGE_MONTH = 30.4375 * DAY
const DEFAULT_PAGE = 1000
const INTRADAY = new Set<Frame['unit']>(['S', 'M', 'H'])

const spanOf = (frame: Frame) => (frame.unit === 'MN' ? frame.n * AVERAGE_MONTH : frameMs(frame)!)

/**
 * 以哪个原生周期为底合出 target；合不出来返回 null。target 本身就是原生的，返回它自己。
 * - 秒、分、时：原生周期里比 target 短、能整除 target、又整除一天的最大那个（桶都从每个 UTC 日 0 点起算，整除就嵌套得上；
 *   单位不同也行：45 分钟可以从 15 分钟合，3 小时从 1 小时合；秒只能从秒合，所以没有能整除的秒级原生周期就不提供，不拿分钟凑）。
 * - 日以上只从日以上合，绝不从日内合：N 日只从 1 日，N 周先 1 周再 1 日，N 月（含 Y）先 1 月再 1 日。
 *   原生的 D3、W2 这类多日 / 多周 / 多月的周期不当底：它从哪天起算各家不同，没法保证嵌进我们的桶里。
 */
export function pickBase(target: string, native: NativeFrames): string | null {
  const frame = parseFrame(target)
  if (!frame) return null
  if (native === 'all' || native.includes(target)) return target
  if (INTRADAY.has(frame.unit)) {
    const size = frameMs(frame)!
    let best: { id: string; ms: number } | null = null
    for (const id of native) {
      const candidate = parseFrame(id)
      if (!candidate || !INTRADAY.has(candidate.unit)) continue
      const ms = frameMs(candidate)!
      if (ms >= size || size % ms !== 0 || DAY % ms !== 0) continue
      if (!best || ms > best.ms) best = { id, ms }
    }
    return best?.id ?? null
  }
  const bases = frame.unit === 'D' ? ['D'] : frame.unit === 'W' ? ['W', 'D'] : ['MN', 'D']
  return bases.find((id) => native.includes(id)) ?? null
}

/**
 * 图表要的周期不是数据源原生的、但能从它原生的周期合出来时，是从哪个原生周期合的；原生就有的、合不出来的是 null。
 * 界面据此在图上标「由 1m 合成」（用户 2026-11-22 定，照 TradingView 与 Databento 的重采样：缺的周期由声明了的较细周期合成）。
 */
export function synthesisBase(target: string, native: readonly string[]): string | null {
  const base = pickBase(target, native)
  return base === null || base === target ? null : base
}

/** 合不出来的报错：说清要的周期没有，也说清这个数据源有哪些（按从短到长列）。 */
function unsupportedMessage(interval: string, native: readonly string[]): Message {
  const available = native
    .flatMap((id) => {
      const frame = parseFrame(id)
      return frame ? [{ id, frame }] : []
    })
    .sort((a, b) => compareFrames(a.frame, b.frame))
    .map((item) => frameTag(item.id))
    .join(', ')
  return /*i18n*/ {
    id: 'market.resample.unsupported',
    message: '这个数据源没有 {interval} 周期，也合不出来；它有的周期：{available}',
    values: { interval: frameLabel(interval), available: available || '-' },
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Plan = { interval: string; rule: BucketRule; base: string; ratio: number }

function planFor(interval: string, native: NativeFrames): Plan | null {
  const base = pickBase(interval, native)
  const frame = parseFrame(interval)
  const baseFrame = base && parseFrame(base)
  if (!frame || !base || !baseFrame) return null
  return { interval, rule: bucketRule(frame), base, ratio: Math.max(1, Math.ceil(spanOf(frame) / spanOf(baseFrame))) }
}

/**
 * 给只有部分原生周期的数据源套上周期合成。getBars 与 subscribeBars 对不原生的周期从更小的原生周期合出来，其余方法原样透传。
 * 合不出来的周期（秒级没有能整除的秒级原生周期、日以上没有日线）：getBars 报错，subscribeBars 报未连接并不订阅。
 * 要求 feed 是普通对象（方法不依赖 this）。
 */
export function withResample(feed: ServedFeed, { native, page = DEFAULT_PAGE }: ResampleOptions): ServedFeed {
  // Error 的文字不翻（docs/contributing/i18n.md「日志、Error 不翻」），取消息的中文源文；订阅的状态文字走描述符，界面按语言翻。
  const unsupported = (interval: string, natives: readonly string[]) =>
    new Error(messageText(unsupportedMessage(interval, natives)))

  async function getBars(request: BarsRequest): Promise<Bar[]> {
    const natives = native(request.symbol)
    if (natives === 'all' || natives.includes(request.interval)) return feed.getBars(request)
    const plan = planFor(request.interval, natives)
    if (!plan) throw unsupported(request.interval, natives)
    return foldBars(feed, plan, request, page)
  }

  function subscribeBars(
    request: BarsSubscription,
    onBar: (bar: Bar, backfill?: boolean) => void,
    onStatus?: ServedStatusListener,
    onResetCacheNeeded?: () => void,
  ): () => void {
    const natives = native(request.symbol)
    if (natives === 'all' || natives.includes(request.interval))
      return feed.subscribeBars(request, onBar, onStatus, onResetCacheNeeded)
    const plan = planFor(request.interval, natives)
    if (!plan) {
      onStatus?.(false, unsupportedMessage(request.interval, natives))
      return () => {}
    }
    return liveBars(feed, plan, request, onBar, onStatus, onResetCacheNeeded)
  }

  return { ...feed, getBars, subscribeBars }
}

/**
 * 历史：从右往左一页一页向底周期取，按页折叠，只留合好的桶，不留底柱（内存 O(输出)）。
 * 开盘时间在 [start, end] 里最近的 limit 根，规则同原生：
 * - end 落在桶中间时，底的请求截止到那个桶的结束，这个桶是整桶；start 落在桶中间时，从下一个桶起。
 * - 往左取时最老那个桶可能残缺，继续往左取到桶的开头（或数据源没有更早的了）才吐出来；
 *   数据源没有更早的时，最老的桶就是残缺的（桶里只有数据开始之后的底柱）。
 */
async function foldBars(feed: ServedFeed, plan: Plan, request: BarsRequest, page: number): Promise<Bar[]> {
  const { symbol, start, end, limit, signal, adjust } = request
  signal.throwIfAborted()
  if (!(limit > 0)) return []
  const { rule, base, ratio } = plan
  const lower = start === undefined ? undefined : firstBucketAtOrAfter(start, rule)
  let cursor = end === undefined ? undefined : bucketEnd(bucketStart(end, rule), rule) - 1
  /** 新 → 老，已经定稿的桶。 */
  const done: Bar[] = []
  /** 最老那个桶目前合出来的（可能残缺）和它里面最老一根底柱的开盘时间。 */
  let open: { bar: Bar; oldest: number } | null = null
  /** 前面的页已经是离线数据（本机文件只到某一天）。 */
  let offline = false
  const allow = request.offline
  while (done.length < limit) {
    if (open && open.oldest <= open.bar.time) {
      done.push(open.bar)
      open = null
      continue
    }
    if (lower !== undefined && cursor !== undefined && cursor < lower) break
    signal.throwIfAborted()
    const want = Math.min(page, Math.ceil((limit - done.length) * ratio) + ratio)
    let bars: Bar[]
    try {
      bars = await feed.getBars({
        symbol,
        interval: base,
        // 复权原样带给底周期：合出来的桶就是复权好的底柱合的。离线许可也照带。
        ...(adjust === undefined ? {} : { adjust }),
        ...(allow
          ? {
              offline: (data) => {
                offline = true
                allow(data)
              },
            }
          : {}),
        ...(lower === undefined ? {} : { start: lower }),
        ...(cursor === undefined ? {} : { end: cursor }),
        limit: want,
        signal,
      })
    } catch (error) {
      // 离线数据往前翻到本机尽头：合好的照给，取了一半的那个桶不给；一个都没合出来（更早那次请求）照旧报错。
      if (!offline || done.length === 0 || signal.aborted) throw error
      open = null
      break
    }
    signal.throwIfAborted()
    if (bars.length === 0) break
    if (cursor !== undefined && bars[bars.length - 1].time > cursor)
      throw new Error(`底周期 ${base} 返回了请求范围之外的柱`)
    const groups = groupByBucket(bars, rule)
    // 新 → 老：最新一组先跟上一页留下的残桶接上（同一个桶），不是同一个桶就说明残桶已经完整。
    let newest = true
    for (let index = groups.length - 1; index >= 0; index -= 1) {
      let bar = groups[index]
      if (newest) {
        newest = false
        if (open && open.bar.time === bar.time) bar = combineBars(bar.time, [bar, open.bar])
        else if (open) done.push(open.bar)
        open = null
      }
      if (index > 0) done.push(bar)
      else open = { bar, oldest: bars[0].time }
    }
    cursor = bars[0].time - 1
  }
  if (open && done.length < limit) done.push(open.bar)
  done.length = Math.min(done.length, limit)
  return done.reverse()
}

/** 第一个开盘时间 ≥ time 的桶的开头。 */
function firstBucketAtOrAfter(time: number, rule: BucketRule): number {
  const start = bucketStart(time, rule)
  return start === time ? start : bucketEnd(start, rule)
}

/** 升序的底柱按桶分组（相邻同桶的并成一根），每组一根合好的桶柱。 */
function groupByBucket(bars: readonly Bar[], rule: BucketRule): Bar[] {
  const out: Bar[] = []
  let from = 0
  let current = bucketStart(bars[0].time, rule)
  for (let index = 1; index <= bars.length; index += 1) {
    const time = index < bars.length ? bucketStart(bars[index].time, rule) : NaN
    if (time === current) continue
    out.push(combineBars(current, bars.slice(from, index)))
    from = index
    current = time
  }
  return out
}

/**
 * 实时：订阅底周期，缓存当前桶里已有的底柱（底开盘时间 → 底柱），每次更新重算这一根推给 onBar。
 * - 第一条更新到了，才知道在哪个桶：先订阅（订阅期间到的更新排队），再用一次 getBars 补出这个桶里在它之前已收线的底柱，补完按序放出排队的，不重不漏。
 *   补不到（报错）就丢掉排队的，报未连接，下一条更新再补一次；补到了报已连接。
 * - 底柱开盘 ≥ 桶的结束就换桶：缓存清空。旧桶的最后一次更新已经推过，所以换桶不再多推一次；换桶之后还到的旧桶更新丢掉。
 * - 底周期缺柱（无成交的秒）时，合成柱的开盘取桶里第一根存在的底柱的开盘价，不补空柱；buyVolume 有一根没有就不带（combineBars）。
 * - 返回的取消函数停掉订阅，也取消还在途的补数。
 */
function liveBars(
  feed: ServedFeed,
  plan: Plan,
  { symbol, adjust, offline }: BarsSubscription,
  onBar: (bar: Bar, backfill?: boolean) => void,
  onStatus?: ServedStatusListener,
  onResetCacheNeeded?: () => void,
): () => void {
  const { rule, base, ratio } = plan
  const withAdjust = adjust === undefined ? {} : { adjust }
  const abort = new AbortController()
  let stopped = false
  /** 补数还没完成时到的更新。 */
  let queue: [Bar, boolean | undefined][] | null = null
  let ready = false
  let failed = false
  let bucket = NaN
  const bars = new Map<number, Bar>()

  const apply = (bar: Bar, backfill?: boolean) => {
    const at = bucketStart(bar.time, rule)
    if (at < bucket) return
    if (at > bucket) {
      bucket = at
      bars.clear()
    }
    bars.set(bar.time, bar)
    const sorted = [...bars.entries()].sort((a, b) => a[0] - b[0]).map(([, item]) => item)
    onBar(combineBars(bucket, sorted), backfill)
  }

  const fill = (first: Bar, backfill?: boolean) => {
    queue = [[first, backfill]]
    ready = false
    bucket = bucketStart(first.time, rule)
    bars.clear()
    feed
      .getBars({
        symbol,
        interval: base,
        ...withAdjust,
        start: bucket,
        end: first.time - 1,
        limit: ratio,
        signal: abort.signal,
      })
      .then(
        (past) => {
          if (stopped) return
          for (const item of past) if (bucketStart(item.time, rule) === bucket) bars.set(item.time, item)
          const waiting = queue ?? []
          queue = null
          ready = true
          if (failed) {
            failed = false
            onStatus?.(true)
          }
          for (const item of waiting) apply(...item)
        },
        (error: unknown) => {
          if (stopped) return
          queue = null
          failed = true
          onStatus?.(
            false,
            /*i18n*/ {
              id: 'market.resample.baseFailed',
              message: '合成 {interval} 时补桶内的底柱失败：{reason}',
              values: { interval: plan.interval, reason: errorText(error) },
            },
          )
        },
      )
  }

  const unsubscribe = feed.subscribeBars(
    { symbol, interval: base, ...withAdjust, ...(offline ? { offline } : {}) },
    (bar, backfill) => {
      if (stopped) return
      if (ready) apply(bar, backfill)
      else if (queue) queue.push([bar, backfill])
      else fill(bar, backfill)
    },
    onStatus,
    onResetCacheNeeded,
  )
  return () => {
    stopped = true
    abort.abort()
    unsubscribe()
  }
}

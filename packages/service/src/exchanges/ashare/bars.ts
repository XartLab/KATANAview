// SPDX-License-Identifier: AGPL-3.0-only
// A 股的 K 线（Datafeed 的 getBars / subscribeBars）：沪深先腾讯，断了换新浪、再换东方财富；北交所先东方财富，再新浪（规则在 failover.ts）。
// - 日、周、月线：没给区间、要的不超过 640 根时一次取最近的；否则从 end 往回一段一段拉（每段不超过 640 根），拉够 limit 根、过了 start、
//   或者已经拉到过数据之后碰到一段空的（上市之前）就停。
// - 分钟线（#3031）：腾讯只有最近 320 根；要的超出这个窗口（往回翻、或一次要的多于 320 根）时，窗口之前的向东方财富一段一段往回取（minuteHistory），
//   拼起来按时间去重。北交所本来就只走东方财富。东方财富也有回溯的尽头（5 分钟约 31 个交易日，见 eastmoney.ts 的实测；别的周期待核对），
//   到了尽头返回空，图表当到头了，界面写明「东方财富最早到哪天」（ChartBody 的状态牌）；不补假柱、不插值。
//   开盘集合竞价若单成一根（1 分钟线里标 09:30 的那根，真接口待核对），并进开盘第一根（市场包 cn-minute-day.ts 的口径）。
// - 实时：A 股公开接口没有推送，按周期轮询最近两根（盘中 10 秒、收盘后 5 分钟一次），有变化才推。盘中间隔与实时行情开关每轮现读
//   （refresh/settings.ts 的 PollingSettings，设置页改的）：改了马上按新的重排，开关关了不再排，订阅时那一次照取。
// 单位已在解析时统一：量是股，时间是柱的开盘时间（periods.ts）。

import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { createRefreshStore, pollingOf, type PollingSettings } from '../../refresh/settings.ts'
import { createBasisLedger, createHealthBook, type Basis, type Choice } from './failover.ts'
import { EASTMONEY_MAX, type Eastmoney } from './eastmoney.ts'
import { UpstreamError } from '../http.ts'
import { beijingDate, isoDate, marketHours, periodOf, type Period } from './periods.ts'
import { parseRef, type AshareSymbol } from './symbols.ts'
import { createMinuteHistory, touchesSession } from './minute-history.ts'
import { SINA_BARS_MAX, sinaServes, type SinaBars } from './sina-bars.ts'
import { DAILY_MAX, DAILY_SPAN_DAYS, type Tencent } from './tencent.ts'

const DAY = 86_400_000
/** 往回拉日线时，连续几段空的就当到头（还没拉到任何数据时：end 落在上市之前、长期停牌）。 */
const EMPTY_WINDOWS = 3
/** 往回最早拉到上交所开业那天。 */
const FIRST_DATE = '1990-12-19'

export type BarSource = 'tencent' | 'sina' | 'eastmoney'
/** 先后：腾讯；新浪（只有最近一段、没有周月线）；东方财富放最后，它限流最严（2026-12-30 实测几十个请求就断开连接）。 */
const ORDER: readonly BarSource[] = ['tencent', 'sina', 'eastmoney']
/** 北交所的 K 线腾讯没有。 */
const BJSE_ORDER: readonly BarSource[] = ['eastmoney', 'sina']

export type BarsOptions = {
  tencent: Tencent
  /** 不给就没有新浪这一家。 */
  sina?: SinaBars
  eastmoney: Eastmoney
  now?: () => number
  /** 盘中间隔与实时行情开关；不给就是默认的 10 秒、开着。 */
  polling?: PollingSettings
  /** 非交易时段的间隔：不开放给设置。 */
  idleMs?: number
  log?: (message: string, error?: unknown) => void
}

/** 一次取柱的结果与来源：fallback 是腾讯没取到、转用了东方财富。 */
export type BarsFrom = {
  bars: Bar[]
  provider: BarSource
  fallback: boolean
  /** 转用备源时腾讯那边报的原因。 */
  cause?: string
}

/** 同 BarsFrom，fallback 换成给人看的一句（换源的原因与口径差别，#2661）；用主源是 null。cn.dailyBars 据此写表的来源。 */
export type SourcedBars = { bars: Bar[]; provider: BarSource; fallback: string | null }

export type AshareBars = {
  getBars(request: BarsRequest): Promise<Bar[]>
  getBarsFrom(request: BarsRequest): Promise<BarsFrom>
  getBarsSourced(request: BarsRequest): Promise<SourcedBars>
  subscribeBars(
    request: { symbol: string; interval: string },
    onBar: (bar: Bar) => void,
    onStatus?: ServedStatusListener,
  ): () => void
  /** 沪深的 K 线现在用哪家、为什么。 */
  using(): Choice
}

const ymd = (date: string) => date.replaceAll('-', '')

/** count 根柱大约跨多少个自然日（交易日按自然日的 5/8 算，一天 240 分钟）。 */
function calendarDays(period: Period, count: number): number {
  if (period.kind === 'daily') return Math.ceil(count * (period.unit === 'day' ? 1.6 : period.unit === 'week' ? 7 : 31))
  return Math.ceil(Math.ceil((count * period.minutes) / 240) * 1.6)
}
const shift = (date: string, days: number) => isoDate(Date.parse(`${date}T00:00:00Z`) + days * DAY)

/** 按时间去重、升序，截到 [start, end] 里最近的 limit 根。 */
function clip(bars: readonly Bar[], request: Pick<BarsRequest, 'start' | 'end' | 'limit'>): Bar[] {
  const byTime = new Map<number, Bar>()
  for (const bar of bars) {
    if (request.start !== undefined && bar.time < request.start) continue
    if (request.end !== undefined && bar.time > request.end) continue
    byTime.set(bar.time, bar)
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-request.limit)
}

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进失败原因的名字，不进界面的翻译
const NAMES: Record<BarSource, string> = { tencent: '腾讯', sina: '新浪', eastmoney: '东方财富' }
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** 换过来的这家跟图上已有的口径对不上，或者没有重叠的可比：这次不用它，但它没坏，不记停用。 */
class BasisError extends UpstreamError {
  constructor(provider: BarSource, basis: Basis) {
    super(
      basis === 'different'
        ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
          `${NAMES[provider]}的价格口径跟图上已有的对不上，不换`
        : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          `${NAMES[provider]}给的跟图上已有的没有重叠，没法核对口径，不换`,
    )
  }
}

/** 备用的最新一天比图上的旧：没坏，这次不用它。 */
class BehindError extends UpstreamError {
  constructor(provider: BarSource) {
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    super(`${NAMES[provider]}的日线比图上的旧，不换`)
  }
}

/** 要的比新浪给得出的还早。 */
class ReachError extends UpstreamError {
  constructor() {
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
    super(`新浪 K 线只有最近 ${SINA_BARS_MAX} 根，要的更早`)
  }
}

/** 这几种是这一次不合用，不是这家坏了。 */
const NOT_BROKEN = [BasisError, BehindError, ReachError]

export function createBars(options: BarsOptions): AshareBars {
  const { tencent, eastmoney } = options
  const now = options.now ?? Date.now
  const settings = options.polling ?? pollingOf(createRefreshStore())
  const idleMs = options.idleMs ?? 300_000
  const book = createHealthBook((source, until) =>
    options.log?.(`A 股 K 线：${source} 停用到 ${new Date(until).toISOString()}，先用另一家`),
  )
  /** 每张图最近给出去的几根、哪家给的：换一家来接之前拿它核对口径。 */
  const shown = createBasisLedger<Bar>()

  async function tencentDaily(symbol: AshareSymbol, unit: 'day' | 'week' | 'month', request: BarsRequest) {
    if (request.start === undefined && request.end === undefined && request.limit <= DAILY_MAX)
      return tencent.daily(symbol, unit, { from: '', to: '', count: request.limit }, request.signal)
    // 周、月线上游的日期是那根柱的最后一个交易日，比柱的开盘时间晚：止点往后放一段，再按开盘时间截。
    const pad = unit === 'day' ? 0 : unit === 'week' ? 6 : 31
    const stop = request.start === undefined ? FIRST_DATE : isoDate(request.start)
    let to = request.end === undefined ? beijingDate(now()) : shift(isoDate(request.end), pad)
    const collected: Bar[] = []
    let empty = 0
    while (to >= stop && to >= FIRST_DATE) {
      const from = [shift(to, -(DAILY_SPAN_DAYS[unit] - 1)), stop, FIRST_DATE].sort().at(-1)!
      const bars = await tencent.daily(symbol, unit, { from, to, count: DAILY_MAX }, request.signal)
      collected.push(...bars)
      if (bars.length === 0 && (collected.length > 0 || ++empty >= EMPTY_WINDOWS)) break
      if (clip(collected, request).length >= request.limit) break
      to = shift(from, -1)
    }
    return collected
  }

  const minutes = createMinuteHistory({ tencent, eastmoney, now })

  async function fromTencent(symbol: AshareSymbol, period: Period, request: BarsRequest) {
    if (period.kind === 'daily') return tencentDaily(symbol, period.unit, request)
    return minutes.get(symbol, period, request, 'tencent')
  }

  function fromEastmoney(symbol: AshareSymbol, period: Period, request: BarsRequest) {
    if (period.kind === 'minute') return minutes.get(symbol, period, request, 'eastmoney')
    const date = isoDate
    const pad = 31
    const last = request.end === undefined ? beijingDate(now()) : shift(date(request.end), pad)
    const end = request.end === undefined ? '20500101' : ymd(last)
    // 东方财富在 beg=0 时不管 lmt、回全部历史（2026-10-23 实测：lmt=5 回了 973 根日线、1488 根 5 分钟线）：
    // 没给起点时按要的根数往回估一个起点（交易日约占自然日的 5/8，留余量），只取这一段。不限根数的才从头取。
    const begin =
      request.start !== undefined
        ? ymd(date(request.start))
        : Number.isFinite(request.limit)
          ? ymd(shift(last, -(calendarDays(period, request.limit + pad) + 10)))
          : '0'
    return eastmoney.klines(symbol, period, begin, end, Math.min(request.limit + pad, EASTMONEY_MAX), request.signal)
  }

  async function getBars(request: BarsRequest): Promise<Bar[]> {
    return (await getBarsFrom(request)).bars
  }

  async function getBarsSourced(request: BarsRequest): Promise<SourcedBars> {
    const { bars, provider, fallback, cause } = await getBarsFrom(request)
    return {
      bars,
      provider,
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 备源的口径说明，同失败原因直接给人看，不进界面的翻译
      fallback: fallback ? `首选的 K 线没取到（${cause}），用${NAMES[provider]}补：同样不复权，量已统一成股` : null,
    }
  }

  /** 同 getBars，另带回柱是哪家给的：北交所只有东方财富（primary），沪深是腾讯，腾讯失败转东方财富（fallback）。 */
  async function getBarsFrom(request: BarsRequest): Promise<BarsFrom> {
    const symbol = parseRef(request.symbol)
    if (!symbol) throw new Error(`不是 A 股的品种：${request.symbol}`)
    const period = periodOf(request.interval)
    if (!period) throw new Error(`A 股公开数据不提供这个周期：${request.interval}`)
    // 分钟线问的这一段里一个交易时段都没有（周末、长假；历史块缓存按天切块，会一天一天地问）：不问上游。
    if (period.kind === 'minute' && !touchesSession(request))
      return { bars: [], provider: symbol.venue === 'BJSE' ? 'eastmoney' : 'tencent', fallback: false }
    const order = (symbol.venue === 'BJSE' ? BJSE_ORDER : ORDER).filter(
      (item) => item !== 'sina' || (options.sina !== undefined && sinaServes(period)),
    )
    let first: unknown
    const others: string[] = []
    for (const provider of book.plan(order, now()) as BarSource[]) {
      try {
        const bars = await checked(provider, symbol, period, request)
        book.ok(provider, now())
        if (provider === order[0]) return { bars, provider, fallback: false }
        // 首选停用着、这次没问它时没有当次的原因。
        return {
          bars,
          provider,
          fallback: true,
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 备源的口径说明，同失败原因直接给人看，不进界面的翻译
          cause: first === undefined ? '刚才连着没取到，先停用' : message(first),
        }
      } catch (error) {
        if (request.signal.aborted || !(error instanceof UpstreamError)) throw error
        // 内容认不得可能只是这一只票的事，不停用整家。
        if (!NOT_BROKEN.some((kind) => error instanceof kind) && error.failure !== 'format_changed')
          book.fail(provider, now())
        if (first === undefined) first = error
        else others.push(message(error))
      }
    }
    if (others.length === 0) throw first
    throw new UpstreamError(`${message(first)}；备源也没取到：${others.join('；')}`)
  }

  const fetchFrom = (provider: BarSource, symbol: AshareSymbol, period: Period, request: BarsRequest) =>
    provider === 'tencent'
      ? fromTencent(symbol, period, request)
      : provider === 'sina'
        ? fromSina(symbol, period, request)
        : fromEastmoney(symbol, period, request)

  /** 新浪只给最近一段：要的比它最早一根还早、又没凑够根数，就说够不着，让下一家来，不当成「没有更早的了」。 */
  async function fromSina(symbol: AshareSymbol, period: Period, request: BarsRequest): Promise<Bar[]> {
    const recentOnly = request.end === undefined && request.start === undefined && Number.isFinite(request.limit)
    const count = recentOnly ? Math.min(request.limit + 1, SINA_BARS_MAX) : SINA_BARS_MAX
    const bars = await options.sina!.recent(symbol, period, count, request.signal)
    const oldest = bars[0]?.time ?? Infinity
    const short = bars.length >= count && (request.start === undefined || request.start < oldest)
    if (short && clip(bars, request).length < request.limit) throw new ReachError()
    return bars
  }

  /** 取一段；这张图上一次是另一家给的，先核对口径（sameBasis），对不上就当没取到。 */
  async function checked(provider: BarSource, symbol: AshareSymbol, period: Period, request: BarsRequest) {
    const bars = clip(await fetchFrom(provider, symbol, period, request), request)
    const chart = `${request.symbol}|${request.interval}`
    const basis = await shown.admits(chart, provider, bars, async (range) => {
      const overlap = { ...request, ...range }
      return clip(await fetchFrom(provider, symbol, period, overlap), overlap)
    })
    // 日线备用的最新一天比图上的还旧（比如当天的还没出）：换过去图会倒退一天，不换。
    const latest = period.kind === 'daily' && request.end === undefined ? shown.latest(chart) : null
    if (latest !== null && bars.length > 0 && bars.at(-1)!.time < latest) throw new BehindError(provider)
    if (basis !== 'same') {
      options.log?.(`A 股 K 线：${chart} 不换到${NAMES[provider]}（${basis}，拿到 ${bars.length} 根）`)
      throw new BasisError(provider, basis)
    }
    shown.keep(chart, provider, bars)
    return bars
  }

  function subscribeBars(
    request: { symbol: string; interval: string },
    onBar: (bar: Bar) => void,
    onStatus?: ServedStatusListener,
  ): () => void {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let inFlight = false
    let enabled = settings.enabled()
    let last: Bar | null = null
    const same = (a: Bar, b: Bar) =>
      a.time === b.time &&
      a.open === b.open &&
      a.high === b.high &&
      a.low === b.low &&
      a.close === b.close &&
      a.volume === b.volume
    const poll = async () => {
      inFlight = true
      try {
        const bars = await getBars({ ...request, limit: 2, signal: abort.signal })
        if (abort.signal.aborted) return
        onStatus?.(true)
        for (const bar of bars) {
          if (last && (bar.time < last.time || same(bar, last))) continue
          last = bar
          onBar(bar)
        }
      } catch (error) {
        if (abort.signal.aborted) return
        onStatus?.(false, message(error))
      }
      inFlight = false
      arm()
    }
    const arm = () => {
      clearTimeout(timer)
      if (!abort.signal.aborted && settings.enabled())
        timer = setTimeout(poll, marketHours(now()) ? settings.barMs() : idleMs)
    }
    const stopWatching = settings.onChange(() => {
      const was = enabled
      enabled = settings.enabled()
      if (inFlight) return
      if (enabled && !was) void poll()
      else arm()
    })
    void poll()
    return () => {
      abort.abort()
      clearTimeout(timer)
      stopWatching()
    }
  }

  return {
    getBars,
    getBarsFrom,
    getBarsSourced,
    subscribeBars,
    using: () => book.choose(options.sina ? ORDER : ORDER.filter((item) => item !== 'sina'), now()),
  }
}

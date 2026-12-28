// SPDX-License-Identifier: AGPL-3.0-only
// 盘中分钟信号的两张表（#3043，TSP G03 / G04）：cn.minuteFeatures 逐分钟读数、cn.minuteReplay 条件回放（定义在 market wire/cn/minute-signals.ts）。
// 算法全在市场包（cn-minute-features.ts、cn-minute-replay.ts、cn-minute-rows.ts），这里只管取分钟 K、缓存、限并发、出错时写原因。
// 取分钟 K 的办法由调用方给（load）：A 股公开数据用腾讯（ashareMinuteLoader），模拟源用模拟市场的 K 线（dev/sim-ashare-minute.ts）。
//
// 腾讯能回看到哪天（2026-12-24 实测 sh600000，写进数据集与界面的「回看到哪天」）：
// - 分时 /appstock/app/day/query：最近 5 个交易日，每分钟「价 累计量 累计额」，带每天的昨收。有成交额（分时均价要它）。
// - 一分钟 K /appstock/app/kline/mkline：只给最近 320 根（一天 241 根：09:30 竞价那一点 + 240），所以只够今天加前一天的后半段。有开高低。
// 一天按分时拼成分钟柱（量、额是相邻两点累计值之差，13:00 那一点跟 11:30 同值、并进 13:01），一分钟 K 从开盘起覆盖了这一天的，开高低收与量换成一分钟 K 的，
// 额仍按分时。320 根盖不到的那几天：接了本地通达信（tdx-local）就用它的一分钟 K，没接就只有每分钟收盘价（ohlc: false）；取数失败的那天同样标只有收盘价，原因记 barsError。

import { minuteFeatureRows, minuteReplayRows } from '@katanaview/market/cn-minute-rows'
import type { MinuteBar, MinuteDay } from '@katanaview/market/cn-minute-features'
import type { SymbolHistory } from '@katanaview/market/cn-minute-replay'
import { limitPrices, rulesFor } from '@katanaview/market/rules'
import type { Instrument } from '@katanaview/market/instruments'
import type { Bar } from '@katanaview/market/datafeed'
import { CN_MINUTE_FEATURES, CN_MINUTE_REPLAY } from '@katanaview/market/wire/cn/minute-signals'
import {
  describeDataset,
  type DatasetOrigin,
  type DatasetSpec,
  type DatasetTable,
} from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { UpstreamError } from '../http.ts'
import { marketHours } from './periods.ts'
import { parseRef, toInstrument, volumeScale } from './symbols.ts'
import { MINUTE_MAX, type Tencent, type TencentDay } from './tencent.ts'

const BEIJING = 8 * 3_600_000
const MINUTE = 60_000

/** 一只股票取到的分钟历史（新旧次序不限）与名字；provider 是给数的那家。 */
export type MinuteHistory = { name: string | null; days: MinuteDay[] }
export type MinuteLoader = (symbol: string, signal?: AbortSignal) => Promise<MinuteHistory>

/**
 * 同一只多久之内再要给缓存的：盘中 30 秒（分钟柱一分钟走完一根，30 秒内再要拿到的最多差半根），盘后 10 分钟（同全市场快照的 IDLE_TTL）。
 * 回放一次最多 200 只，同时最多取 4 只（腾讯的请求口本来就串行、至少隔 150 毫秒，再多并发只是排队；4 只让一只慢了别的还能走）。
 */
const LIVE_TTL = 30_000
const IDLE_TTL = 600_000
const CONCURRENCY = 4
/** 共用的那次取数自己的时限。 */
const LOAD_TIMEOUT = 120_000

export type MinuteSignals = {
  specs(): DatasetSpec[]
  handles(dataset: string): boolean
  query(dataset: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<DatasetTable>
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** 只让这一个调用方不再等；共用的那次取数照跑。 */
function unlessAborted<T>(value: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return value
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason as Error)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    void value.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

/** 交易日 → 那天的北京时间正午（rulesFor 按时刻取规则）。 */
const noonOf = (date: string) => Date.parse(`${date}T12:00:00Z`) - BEIJING

/** 这一天的涨跌停价：按交易所规则与昨收算（同全站 rules.ts 一份）；没有规则或没有昨收是 null。 */
export function dayLimits(
  instrument: Instrument | null,
  date: string,
  prevClose: number | null,
): { limitUp: number | null; limitDown: number | null } {
  if (!instrument || prevClose === null) return { limitUp: null, limitDown: null }
  const rules = rulesFor(instrument, noonOf(date))
  const limit = rules ? limitPrices(rules, prevClose, rules.tickSize ?? instrument.tickSize) : null
  return limit ? { limitUp: limit.up, limitDown: limit.down } : { limitUp: null, limitDown: null }
}

/** 柱的开盘时刻 → 北京时间的日子与收盘钟点（09:30 开盘那一分钟的柱写 09:31）。 */
export function clockOfBar(time: number): { date: string; clock: string } {
  const iso = new Date(time + MINUTE + BEIJING).toISOString()
  return { date: iso.slice(0, 10), clock: iso.slice(11, 16) }
}

/** K 线的一分钟柱按北京时间的日子分组（每组按时间排好）。 */
export function minuteBarsByDate(bars: readonly Bar[], amount?: (bar: Bar) => number | null): Map<string, MinuteBar[]> {
  const out = new Map<string, MinuteBar[]>()
  for (const bar of [...bars].sort((a, b) => a.time - b.time)) {
    const { date, clock } = clockOfBar(bar.time)
    const list = out.get(date) ?? []
    list.push({
      clock,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume,
      amount: amount ? amount(bar) : null,
    })
    out.set(date, list)
  }
  return out
}

/**
 * 腾讯分时的一天 → 分钟柱：每个点的价当收盘（开高低也写它），量、额是跟上一点累计值的差（第一点 09:30 是开盘竞价，量额就是它自己的累计值）。
 * 13:00 那一点是午休后的头一个点，跟 11:30 同值，不单出一根：它跟 11:30 的差（一般是 0）算进 13:01。scale 把上游的量换成股（手 × 100，科创板本来是股）。
 */
export function barsFromPoints(day: TencentDay, scale: number): MinuteBar[] {
  const bars: MinuteBar[] = []
  let volume = 0
  let amount: number | null = 0
  for (const point of day.points) {
    const cumVolume = point.cumVolume ?? null
    if (point.clock === '13:00' || cumVolume === null) continue
    const shares = cumVolume * scale
    bars.push({
      clock: point.clock,
      open: point.price,
      high: point.price,
      low: point.price,
      close: point.price,
      volume: Math.max(0, shares - volume),
      amount: point.cumAmount === null || amount === null ? null : Math.max(0, point.cumAmount - amount),
    })
    volume = shares
    amount = point.cumAmount
  }
  return bars
}

/** 向分钟历史要的一段：不给两头是最近的 limit 根。 */
export type MinuteBarsRequest = { start?: number; end?: number; limit: number; signal: AbortSignal }

/** 日 K 不到这么多根就当作刚上市，第一根那天是上市日（不设涨跌幅的头几天最长 5 个交易日，加上回看的 5 天）。 */
const NEW_LISTING_BARS = 12
/** 认上市日要的日 K 根数：比上面宽，停过牌的老股不至于被当成新股。 */
const LISTING_PROBE = 30

type MinuteBarsLoad = (symbol: string, request: MinuteBarsRequest) => Promise<readonly Bar[]>

/** A 股公开数据的取法：腾讯分时（5 个交易日，带额与昨收）加一分钟 K（最近 320 根；更早的只有接了本地通达信才有开高低），见文件头。 */
export function ashareMinuteLoader(deps: {
  tencent: Pick<Tencent, 'days'>
  minuteBars: MinuteBarsLoad
  dailyBars: MinuteBarsLoad
  /** 本地通达信现在能用时给它的取数，不能用是 null。 */
  localBars?: () => MinuteBarsLoad | null
  now?: () => number
}): MinuteLoader {
  const now = deps.now ?? Date.now
  // 上市日不会变：一只股票一个交易日认一次。没取到的不记。
  const listings = new Map<string, { day: string; listedOn: string | undefined }>()

  async function listing(symbol: string, signal: AbortSignal): Promise<{ listedOn?: string; error?: string }> {
    const day = new Date(now() + BEIJING).toISOString().slice(0, 10)
    const known = listings.get(symbol)
    if (known?.day === day) return known
    try {
      const daily = await deps.dailyBars(symbol, { limit: LISTING_PROBE, signal })
      const listedOn = daily.length > 0 && daily.length < NEW_LISTING_BARS ? clockOfBar(daily[0].time).date : undefined
      listings.set(symbol, { day, listedOn })
      return { listedOn }
    } catch (error) {
      if (signal.aborted) throw error
      return { error: message(error) }
    }
  }

  return async (symbol, signal = new AbortController().signal) => {
    const ref = parseRef(symbol)
    if (!ref) throw new WireError('invalid_request', `不是 A 股的品种：${symbol}`)
    const scale = volumeScale(ref)
    let barsError: string | undefined
    // 一分钟 K 取不到不丢掉价与量：没盖到的那几天记下原因。
    const tried = (load: MinuteBarsLoad, request: Omit<MinuteBarsRequest, 'signal'>) =>
      load(symbol, { ...request, signal }).catch((error: unknown) => {
        if (signal.aborted) throw error
        barsError = message(error)
        return [] as readonly Bar[]
      })
    const [fetched, recent, listed] = await Promise.all([
      deps.tencent.days(ref, signal),
      tried(deps.minuteBars, { limit: MINUTE_MAX }),
      listing(symbol, signal),
    ])
    const withPoints = fetched.days.filter((day) => day.points.length > 0)
    const m1 = minuteBarsByDate(recent)
    // 从开盘给起（第一根是 09:30 竞价或 09:31）才算整天的柱。
    const whole = (bars: MinuteBar[] | undefined) => bars !== undefined && bars.length > 0 && bars[0].clock <= '09:31'
    const local = deps.localBars?.()
    const missing = withPoints.map((day) => day.date).filter((date) => !whole(m1.get(date)))
    if (local && missing.length > 0) {
      const start = Date.parse(`${missing.sort()[0]}T09:00:00+08:00`)
      const older = minuteBarsByDate(await tried(local, { start, limit: withPoints.length * 241 }))
      // 本地文件可能停在半路（盘后没下全）：要盖住分时里有的每一分钟才整天用它，否则整天按分时（不混着拼）。
      for (const day of withPoints.filter((one) => missing.includes(one.date))) {
        const bars = older.get(day.date)
        if (!whole(bars)) continue
        const have = new Set(bars!.map((bar) => bar.clock))
        // 09:30 那一点并在 09:31 那根里。
        if (barsFromPoints(day, scale).every((bar) => bar.clock === '09:30' || have.has(bar.clock)))
          m1.set(day.date, bars!)
      }
    }
    const instrument = toInstrument(ref, fetched.name ?? '')
    if (instrument && listed.listedOn !== undefined) instrument.listedOn = listed.listedOn
    const days = withPoints.map((day): MinuteDay => {
      const fromPoints = barsFromPoints(day, scale)
      const amounts = new Map(fromPoints.map((bar) => [bar.clock, bar.amount]))
      const ohlc = m1.get(day.date)
      const full = whole(ohlc)
      // 主线的分钟取数把开盘竞价的量并进了 09:31：额也并进去，量与额算的是同一批成交。
      const merged = full && ohlc![0].clock === '09:31' && amounts.has('09:30')
      const amountAt = (clock: string) => {
        const own = amounts.get(clock) ?? null
        if (!merged || clock !== '09:31') return own
        const auction = amounts.get('09:30') ?? null
        return own === null || auction === null ? null : own + auction
      }
      return {
        symbol,
        date: day.date,
        prevClose: day.prevClose,
        ...(listed.error === undefined
          ? dayLimits(instrument, day.date, day.prevClose)
          : { limitUp: null, limitDown: null, limitError: listed.error }),
        bars: full ? ohlc!.map((bar) => ({ ...bar, amount: amountAt(bar.clock) })) : fromPoints,
        ohlc: full,
        ...(!full && barsError !== undefined ? { barsError } : {}),
      }
    })
    return { name: fetched.name, days }
  }
}

/** A 股公开数据的这两张表的出处。 */
export const ASHARE_MINUTE_ORIGIN: DatasetOrigin = {
  provider: 'tencent',
  official: false,
  note: 'Tencent intraday ticks (5 trading days) and 1-minute bars (latest 320; older days only from a local TDX folder), public web data, not an official API',
}

/** 两张表的能力声明：读数每分钟取一次，回放只取一次（点了「回放」才取）。 */
export const minuteSignalSpecs = (origin: DatasetOrigin): DatasetSpec[] => [
  describeDataset(CN_MINUTE_FEATURES, { refresh: { kind: 'interval', seconds: 60 }, origin }),
  describeDataset(CN_MINUTE_REPLAY, { refresh: { kind: 'once' }, origin }),
]

export function createMinuteSignals(options: {
  load: MinuteLoader
  now?: () => number
  origin: DatasetOrigin
  /** 表的来源写哪家。 */
  provider: string
}): MinuteSignals {
  const now = options.now ?? Date.now
  const cache = new Map<string, { at: number; value: Promise<MinuteHistory> }>()

  // at 是取数那一刻：算「哪些分钟走完了」要按它，不按现在——缓存里取数时还在走的那一根只有半分钟的数。
  function history(symbol: string, signal?: AbortSignal): { at: number; value: Promise<MinuteHistory> } {
    const at = now()
    const ttl = marketHours(at) ? LIVE_TTL : IDLE_TTL
    const hit = cache.get(symbol)
    if (hit && at - hit.at < ttl) return { at: hit.at, value: unlessAborted(hit.value, signal) }
    // 这次取数大家共用：不挂调用方的中断信号，一个面板关掉不让别的也失败。
    const value = options.load(symbol, AbortSignal.timeout(LOAD_TIMEOUT))
    const entry = { at, value }
    cache.set(symbol, entry)
    // 没要到的不留着：下一次再要。
    const drop = () => {
      if (cache.get(symbol) === entry) cache.delete(symbol)
    }
    value.then((loaded) => loaded.days.some((day) => (day.barsError ?? day.limitError) !== undefined) && drop(), drop)
    return { at, value: unlessAborted(value, signal) }
  }

  const table = (dataset: string, rows: DatasetTable['rows'], asOf: number): DatasetTable => ({
    dataset,
    asOf,
    availableAt: now(),
    source: { provider: options.provider, fallback: false },
    rows,
  })

  async function features(params: Record<string, unknown>, signal?: AbortSignal): Promise<DatasetTable> {
    const parsed = CN_MINUTE_FEATURES.params.safeParse(params)
    if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
    const { symbol, date } = parsed.data
    const entry = history(symbol, signal)
    let loaded: MinuteHistory
    try {
      loaded = await entry.value
    } catch (error) {
      if (error instanceof UpstreamError)
        throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
      throw error
    }
    const built = minuteFeatureRows(symbol, loaded.name, loaded.days, entry.at, date)
    if (!built) {
      const earliest = loaded.days.map((day) => day.date).sort()[0]
      throw new WireError(
        'not_found',
        date === undefined
          ? `${symbol} 没有分钟 K`
          : `${symbol} 在 ${date} 没有分钟 K（能回看到 ${earliest ?? '—'}，再早的数据源不给）`,
      )
    }
    return table(CN_MINUTE_FEATURES.id, built.rows, built.asOf)
  }

  async function replay(params: Record<string, unknown>, signal?: AbortSignal): Promise<DatasetTable> {
    const parsed = CN_MINUTE_REPLAY.params.safeParse(params)
    if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
    const symbols = [...new Set(parsed.data.symbols)]
    const histories: SymbolHistory[] = new Array(symbols.length)
    let next = 0
    // 整张按最早一次取数的时刻算（各只最多差一个缓存时长）。
    let at = now()
    // 限并发地逐只取：一只取不到不整张失败，写进这一只的 error（界面单列写原因）。
    const worker = async () => {
      while (next < symbols.length) {
        const index = next++
        const symbol = symbols[index]
        try {
          const entry = history(symbol, signal)
          const loaded = await entry.value
          at = Math.min(at, entry.at)
          histories[index] = { symbol, name: loaded.name, days: loaded.days }
        } catch (error) {
          if (signal?.aborted) throw error
          histories[index] = { symbol, name: null, days: [], error: message(error) }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, symbols.length) }, worker))
    return table(CN_MINUTE_REPLAY.id, minuteReplayRows({ ...parsed.data, symbols }, histories, at), at)
  }

  return {
    specs: () => minuteSignalSpecs(options.origin),
    handles: (dataset) => dataset === CN_MINUTE_FEATURES.id || dataset === CN_MINUTE_REPLAY.id,
    query: (dataset, params, signal) =>
      dataset === CN_MINUTE_FEATURES.id ? features(params, signal) : replay(params, signal),
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// 2026-12-22 核对 BIT 的 /docs/quote/stocks/{static,quote,history-candlestick} 和
// /docs/quote/subscribe/{subscribe,quote}（https://securities.bit.com），接口以 longbridge 5.2.2 为准。
// 只消费注入的 QuoteContext。这里不建 Config、不读环境变量、不连接别的行情源。
import type { Candlestick, Period as BitPeriod, PushQuote, QuoteContext, SecurityQuote } from 'longbridge'
import { formatSymbolRef } from '@katanaview/market/catalog'
import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { WireError } from '@katanaview/market/wire/protocol'
import type { Directory, ServedStatusListener } from '@katanaview/market/wire/source'
import type { Message } from '@katanaview/market/wire/message'

export type BitQuoteSession = { quote: QuoteContext; symbols: readonly string[] }
// SDK 的声明为 ambient const enum，按运行时导出的同名表读取，避免编译时内联厂商枚举值。
type Sdk = typeof import('longbridge')
type Enums = 'Period' | 'AdjustType' | 'SubType' | 'TradeSession' | 'TradeSessions'
let NaiveDate: Sdk['NaiveDate'], NaiveDatetime: Sdk['NaiveDatetime'], Time: Sdk['Time']
let Period: Record<keyof Sdk['Period'], number>
let AdjustType: Record<keyof Sdk['AdjustType'], number>
let SubType: Record<keyof Sdk['SubType'], number>
let TradeSession: Record<keyof Sdk['TradeSession'], number>
let TradeSessions: Record<keyof Sdk['TradeSessions'], number>
const PERIOD_KEYS = [
  ['M1', 'Min_1'],
  ['M2', 'Min_2'],
  ['M3', 'Min_3'],
  ['M5', 'Min_5'],
  ['M10', 'Min_10'],
  ['M15', 'Min_15'],
  ['M20', 'Min_20'],
  ['M30', 'Min_30'],
  ['M45', 'Min_45'],
  ['H1', 'Min_60'],
  ['H2', 'Min_120'],
  ['H3', 'Min_180'],
  ['H4', 'Min_240'],
  ['D', 'Day'],
  ['W', 'Week'],
  ['MN', 'Month'],
  ['MN3', 'Quarter'],
  ['Y', 'Year'],
] as const
export const bitIntervals: string[] = PERIOD_KEYS.map(([interval]) => interval)
let periods = new Map<string, BitPeriod>()

/**
 * 原生 SDK 用到时才装载：没带原生模块的环境（桌面安装包）照样能启动，只是连不上 BIT。
 * 建行情会话之前必须先调（securities.ts）。
 */
export async function loadBitSdk(): Promise<void> {
  const sdk = await import('longbridge')
  ;({ NaiveDate, NaiveDatetime, Time } = sdk)
  ;({ Period, AdjustType, SubType, TradeSession, TradeSessions } = sdk as unknown as {
    [K in Enums]: Record<keyof Sdk[K], number>
  })
  periods = new Map<string, BitPeriod>(PERIOD_KEYS.map(([interval, key]) => [interval, Period[key]]))
}
const PAGE = 1000 // BIT 历史 K 线单次上限
const BATCH = 500 // BIT 行情、静态信息、订阅的单次上限
const noQuote: Message = /*i18n*/ { id: 'service.bit.noQuote', message: 'BIT 未返回有效行情，请检查品种和行情权限' }
const invalid: Message = /*i18n*/ { id: 'service.bit.invalidSymbol', message: '该美股不在 BIT 行情品种列表内' }
export const changed: Message = /*i18n*/ { id: 'service.bit.sessionChanged', message: 'BIT 行情连接已切换' }
export function quoteError(error: unknown): WireError {
  if (error instanceof WireError) return error
  // SDK 错误可能包含连接细节，不把原始报错或凭证透传到前端。
  const raw = error instanceof Error ? error.message : String(error)
  const code = raw.match(/\b301\d{3}\b/)?.[0]
  const denied = code === '301604' || /permission|no access|forbidden|无权限|未授权/i.test(raw)
  const text = denied
    ? /*i18n*/ { id: 'service.bit.denied', message: 'BIT 行情权限不足，请检查证券账户的行情订阅' }
    : code === '301606' || code === '301607'
      ? /*i18n*/ { id: 'service.bit.quota', message: 'BIT 行情请求超出频率或品种额度' }
      : code === '301603'
        ? noQuote
        : /*i18n*/ { id: 'service.bit.failed', message: 'BIT 行情请求失败，请检查连接和行情权限' }
  return new WireError(
    code === '301606' ? 'rate_limited' : 'source_error',
    text.message,
    { code: denied ? 'tier_insufficient' : 'error', text },
    undefined,
    code ? { code } : undefined,
  )
}

export function symbolMap(symbols: readonly string[]) {
  const map = new Map<string, string>()
  for (const value of symbols) {
    const symbol = value.trim().toUpperCase()
    if (!/^[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)?\.US$/.test(symbol)) throw new WireError('invalid_request', invalid.message)
    map.set(formatSymbolRef(symbol.slice(0, -3), 'BIT'), symbol)
  }
  return map
}

export function symbolOf(map: Map<string, string>, ref: string) {
  const symbol = map.get(ref)
  if (!symbol) throw new WireError('not_found', invalid.message)
  return symbol
}

function quoteOf(row: SecurityQuote | PushQuote, prevClose: number): Quote24h | null {
  const last = row.lastDone.toNumber()
  const quoteVolume = row.turnover.toNumber()
  if (![last, prevClose, quoteVolume].every(Number.isFinite) || last <= 0 || prevClose <= 0 || quoteVolume < 0)
    return null
  return { last, prevClose, changePercent: ((last - prevClose) / prevClose) * 100, quoteVolume }
}

export async function directory({ quote, symbols }: BitQuoteSession, signal: AbortSignal): Promise<Directory> {
  const map = symbolMap(symbols)
  const list = [...map.values()]
  const instruments: Instrument[] = []
  const quotes = new Map<string, Quote24h>()
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH)
    const details = await quote.staticInfo(batch)
    signal.throwIfAborted()
    const prices = new Map((await quote.quote(batch)).map((item) => [item.symbol, item]))
    signal.throwIfAborted()
    for (const item of details) {
      if (!batch.includes(item.symbol) || item.currency !== 'USD') continue
      const code = item.symbol.slice(0, -3)
      const ref = formatSymbolRef(code, 'BIT')
      // BIT 静态信息不含变动价位。沿用本仓美股显示精度（决策 0051），不据此推算交易限制。
      instruments.push({
        ref,
        code,
        symbol: item.symbol,
        venue: 'BIT',
        category: 'stocks',
        product: 'spot',
        base: code,
        quote: item.currency,
        precision: 4,
        tickSize: 0.0001,
        name: item.nameCn || item.nameEn || code,
      })
      const row = prices.get(item.symbol)
      const value = row && quoteOf(row, row.prevClose.toNumber())
      if (value) quotes.set(ref, value)
    }
  }
  if (list.length && !instruments.length) throw new WireError('not_found', invalid.message)
  return { instruments, quotes }
}

function barOf(row: Candlestick): Bar | null {
  const bar = {
    time: row.timestamp.getTime(),
    open: row.open.toNumber(),
    high: row.high.toNumber(),
    low: row.low.toNumber(),
    close: row.close.toNumber(),
    volume: row.volume,
  }
  return Object.values(bar).every(Number.isFinite) &&
    bar.low > 0 &&
    bar.volume >= 0 &&
    bar.low <= Math.min(bar.open, bar.close) &&
    bar.high >= Math.max(bar.open, bar.close)
    ? bar
    : null
}

const sessionDate = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York' })
const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  minute: '2-digit',
})
function cursor(time: number, previousDate: boolean) {
  const parts = Object.fromEntries(eastern.formatToParts(time).map((p) => [p.type, Number(p.value)]))
  if (previousDate) {
    // BIT 日线及以上按日期定位，不能只减一毫秒后继续请求同一天。
    const prior = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - 1))
    return new NaiveDatetime(
      new NaiveDate(prior.getUTCFullYear(), prior.getUTCMonth() + 1, prior.getUTCDate()),
      new Time(23, 59, 0),
    )
  }
  return new NaiveDatetime(new NaiveDate(parts.year, parts.month, parts.day), new Time(parts.hour, parts.minute, 0))
}

export function periodOf({ interval, adjust }: Pick<BarsRequest, 'interval' | 'adjust'>): BitPeriod {
  const period = periods.get(interval)
  if (period === undefined || (adjust && adjust !== 'none'))
    throw new WireError('unsupported', 'BIT 不支持该周期或复权方式')
  return period
}

export async function readBars({ quote, symbols }: BitQuoteSession, request: BarsRequest): Promise<Bar[]> {
  const { start, end, limit, signal } = request
  signal.throwIfAborted()
  const symbol = symbolOf(symbolMap(symbols), request.symbol)
  const period = periodOf(request)
  let until = end
  let previousDate = false
  const bars = new Map<number, Bar>()
  while (bars.size < limit && (until === undefined || start === undefined || until >= start)) {
    const count = Math.min(PAGE, Math.floor(limit) - bars.size)
    if (count < 1) break
    const rows =
      until === undefined
        ? await quote.candlesticks(symbol, period, count, AdjustType.NoAdjust, TradeSessions.Intraday)
        : await quote.historyCandlesticksByOffset(
            symbol,
            period,
            AdjustType.NoAdjust,
            false,
            cursor(until, previousDate),
            count,
            TradeSessions.Intraday,
          )
    signal.throwIfAborted()
    if (!rows.length) break
    let earliest = Infinity
    for (const row of rows) {
      const bar = barOf(row)
      if (!bar) throw new WireError('source_error', noQuote.message)
      earliest = Math.min(earliest, bar.time)
      if ((start === undefined || bar.time >= start) && (end === undefined || bar.time <= end)) bars.set(bar.time, bar)
    }
    if (rows.length < count || (until !== undefined && earliest > until)) break
    previousDate = period >= Period.Day && sessionDate.format(earliest) === sessionDate.format(earliest - 1)
    until = earliest - 1
  }
  return [...bars.values()].sort((a, b) => a.time - b.time).slice(-limit)
}

type Listener<T> = { data(value: T, backfill?: boolean): void; status?: ServedStatusListener }
type Channel<T> = { listeners: Set<Listener<T>>; last?: T; failure?: WireError }
type PriceChannel = Channel<Quote24h> & { time?: number; pending?: PushQuote }
// SDK 没有 removeListener。最后一位离开时换掉原生回调，释放对该会话的引用。
const detached = () => {}
/** backfill：订阅时给的现成的一份，不是刚推来的。 */
function publish<T>(channel: Channel<T>, value: T, backfill = false) {
  const ready = !channel.last || channel.failure
  channel.last = value
  channel.failure = undefined
  for (const listener of channel.listeners) {
    if (ready) listener.status?.(true)
    listener.data(value, backfill)
  }
}
function fail<T>(channel: Channel<T>, error: unknown) {
  const failure = quoteError(error)
  channel.failure = failure
  for (const listener of channel.listeners) listener.status?.(false, failure.reason?.text ?? failure.message)
}
function attach<T>(channel: Channel<T>, listener: Listener<T>) {
  channel.listeners.add(listener)
  if (channel.failure) listener.status?.(false, channel.failure.reason?.text ?? channel.failure.message)
  else if (channel.last) {
    listener.status?.(true)
    listener.data(channel.last, true)
  }
}

// SDK 的每种推送只有一个回调。同一会话按品种与周期共享订阅，最后一个窗口离开才退订。
export function quoteStreams(quote: QuoteContext) {
  const prices = new Map<string, PriceChannel>()
  const candles = new Map<string, Channel<Bar>>()
  // 原生订阅与退订都是异步的，保证快速关开时旧退订不会覆盖新订阅。
  let queue = Promise.resolve()
  const enqueue = (run: () => Promise<void>) => {
    queue = queue.then(run).catch(() => {})
  }
  const update = (channel: PriceChannel, row: SecurityQuote | PushQuote, prev: number) => {
    const time = row.timestamp.getTime()
    if (channel.time !== undefined && channel.time > time) return
    const value = quoteOf(row, prev)
    if (!value || !Number.isFinite(time)) return fail(channel, new WireError('source_error', noQuote.message))
    channel.time = time
    publish(channel, value)
  }
  async function refresh(symbols: string[]) {
    const channels = symbols.map((symbol) => [symbol, prices.get(symbol)] as const)
    try {
      const snapshot = new Map((await quote.quote(symbols)).map((row) => [row.symbol, row]))
      for (const [symbol, channel] of channels) {
        if (!channel || prices.get(symbol) !== channel) continue
        const row = snapshot.get(symbol)
        const push = channel.pending
        channel.pending = undefined
        if (!row) {
          fail(channel, new WireError('source_error', noQuote.message))
          continue
        }
        if (
          push &&
          push.timestamp > row.timestamp &&
          sessionDate.format(push.timestamp) !== sessionDate.format(row.timestamp)
        ) {
          fail(channel, new WireError('source_error', noQuote.message))
          continue
        }
        update(channel, push && push.timestamp >= row.timestamp ? push : row, row.prevClose.toNumber())
      }
    } catch (error) {
      for (const [, channel] of channels)
        if (channel) {
          channel.pending = undefined
          fail(channel, error)
        }
    }
  }
  const onPush: Parameters<QuoteContext['setOnQuote']>[0] = (error, event) => {
    if (error) {
      for (const channel of prices.values()) fail(channel, error)
      return
    }
    const channel = prices.get(event.symbol)
    if (!channel || event.data.tradeSession !== TradeSession.Intraday) return
    const time = event.data.timestamp.getTime()
    if (!Number.isFinite(time) || (channel.time !== undefined && time < channel.time)) return
    // 推送不带昨收。跨交易日重新拉官方快照，不用旧日收盘价推算。
    if (!channel.last || channel.time === undefined || sessionDate.format(channel.time) !== sessionDate.format(time)) {
      const waiting = !!channel.pending
      if (!channel.pending || channel.pending.timestamp <= event.data.timestamp) channel.pending = event.data
      if ((channel.last || channel.failure) && !waiting) void refresh([event.symbol])
    } else update(channel, event.data, channel.last.prevClose!)
  }
  const keyOf = (symbol: string, period: BitPeriod) => symbol + ':' + period
  const onCandle: Parameters<QuoteContext['setOnCandlestick']>[0] = (error, event) => {
    if (error) {
      for (const channel of candles.values()) fail(channel, error)
      return
    }
    const channel = candles.get(keyOf(event.symbol, event.data.period))
    if (!channel || event.data.candlestick.tradeSession !== TradeSession.Intraday) return
    const bar = barOf(event.data.candlestick)
    if (!bar) return fail(channel, new WireError('source_error', noQuote.message))
    if (!channel.last || bar.time >= channel.last.time) publish(channel, bar)
  }

  function subscribeQuotes(
    symbols: string[],
    onQuote: (symbol: string, price: Quote24h) => void,
    status?: ServedStatusListener,
  ) {
    const fresh: string[] = []
    if (!prices.size && symbols.length) quote.setOnQuote(onPush)
    const entries = symbols.map((symbol) => {
      const listener: Listener<Quote24h> = { data: (value) => onQuote(symbol, value), status }
      let channel = prices.get(symbol)
      if (!channel) {
        channel = { listeners: new Set() }
        prices.set(symbol, channel)
        fresh.push(symbol)
      }
      attach(channel, listener)
      return { symbol, channel, listener }
    })
    for (let i = 0; i < fresh.length; i += BATCH) {
      const batch = fresh.slice(i, i + BATCH)
      enqueue(async () => {
        try {
          await quote.subscribe(batch, [SubType.Quote])
          const active = batch.filter((symbol) =>
            entries.some((e) => e.symbol === symbol && e.channel === prices.get(symbol)),
          )
          if (active.length) await refresh(active)
        } catch (error) {
          for (const { symbol, channel } of entries) if (batch.includes(symbol)) fail(channel, error)
        }
      })
    }
    return () => {
      const drop: string[] = []
      for (const { symbol, channel, listener } of entries) {
        channel.listeners.delete(listener)
        if (!channel.listeners.size) {
          prices.delete(symbol)
          drop.push(symbol)
        }
      }
      for (let i = 0; i < drop.length; i += BATCH)
        enqueue(() => quote.unsubscribe(drop.slice(i, i + BATCH), [SubType.Quote]))
      if (!prices.size && drop.length) quote.setOnQuote(detached)
    }
  }
  function subscribeBars(
    symbol: string,
    period: BitPeriod,
    data: Listener<Bar>['data'],
    status?: ServedStatusListener,
  ) {
    const key = keyOf(symbol, period)
    const listener = { data, status }
    const channel: Channel<Bar> = candles.get(key) ?? { listeners: new Set() }
    if (!candles.has(key)) {
      if (!candles.size) quote.setOnCandlestick(onCandle)
      candles.set(key, channel)
      enqueue(async () => {
        try {
          const rows = await quote.subscribeCandlesticks(symbol, period, TradeSessions.Intraday)
          if (candles.get(key) !== channel || channel.last) return
          const last = rows.at(-1)
          if (!last) {
            for (const item of channel.listeners) item.status?.(true)
            return
          }
          const bar = barOf(last)
          if (bar) publish(channel, bar, true)
          else fail(channel, new WireError('source_error', noQuote.message))
        } catch (error) {
          fail(channel, error)
        }
      })
    }
    attach(channel, listener)
    return () => {
      channel.listeners.delete(listener)
      if (channel.listeners.size) return
      candles.delete(key)
      if (!candles.size) quote.setOnCandlestick(detached)
      enqueue(() => quote.unsubscribeCandlesticks(symbol, period))
    }
  }
  return { subscribeBars, subscribeQuotes }
}

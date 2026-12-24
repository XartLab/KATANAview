// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 返回给 Agent 的结果与说明，不是界面文案（同 agent-datasets.ts） */
import type { Adjust, Bar } from '@katanaview/chart/datafeed'
import { MAX_RESULT_CHARS } from './agent-result-limit'
import { emptyFilter, isCnVenue, parseSymbolRef, venueById } from './catalog'
import { cnRefOf } from './cn-code'
import { searchInstruments, type Instrument, type Quote24h } from './instruments'
import { parseSymbolQuery } from './query'
import { isTradingDay, limitPrices, localClock, rulesFor, tickSizeOf } from './rules'
import { textOf } from './wire/message'

// Agent 的两个只读行情工具（#3105，TSP O06 / H02）：market.search（品种搜索）与 market.bars（K 线）的结果怎么成形。
// 取数（品种目录、getBars）由应用给（src/agent/market.ts）；这里不碰存储、不碰界面、不碰 Node 与 DOM，以后可以照搬成 Rust。
// 输出由 agent-market.golden.json 钉住（输入是手写的，期望由这里跑出后逐条人工核对过数字）。
//
// 口径参考（只看思路，按本仓库架构重写，没搬代码）：
// - TSP mcp-server/src/tsp_mcp_server/server.py 88–100（search_instrument(query, limit=8)、get_kline(symbol, days=30) 只给前复权日 K、
//   get_index_kline 单列一个工具）；它打的后端 backend/app/api/kline.py 228–300（/instruments/search：代码前缀 → 拼音首字母 → 名称包含）
//   与 501–590（/daily：前复权 OHLCV + amount，最新在后，默认回溯 120 个自然日）。tick-stock-panel 2f9c84f，MIT，2026-12-24 读。
// - QuantDinger mcp_server/src/quantdinger_mcp/server.py 333–360（search_symbols、get_klines 把 limit 夹在区间里再请求）。3a8289f，Apache-2.0，2026-12-24 读。
// 跟 TSP 不同：一个 K 线工具覆盖个股、指数、分钟到月线；复权方式可选、结果里写明用的哪种；涨跌停按不复权价与交易所的板块规则判
// （rules.ts 的 rulesFor、limitPrices，同图表的涨跌停标记），除权除息日的前收用除权参考价，不会被复权价骗；停牌日不造柱、单列；
// 每次带连接、数据时刻、是否截断。

/** 搜索默认交回几条：照 TSP search_instrument 的 limit=8（server.py 88 行）。 */
export const MARKET_SEARCH_DEFAULT = 8
/** 搜索最多交回几条：#3105 定 20。每条约 150 字（代码、名称、场所、类型、连接），20 条约 3000 字，远在一次工具结果的预算之内；
 * 再多对「找到要的那只」没有帮助（搜不到就换个写法，不是翻页）。 */
export const MARKET_SEARCH_MAX = 20
/** K 线默认几根：照 TSP /daily 的默认回溯 120（kline.py 504 行；它是自然日，这里是根数，日线约半年）。 */
export const MARKET_BARS_DEFAULT = 120
/**
 * K 线最多几根：#3105 定 500。推导：一根日线成形后约 115 字（时刻、开高低收、量、涨跌幅、涨跌停标记；金样例里截断那次
 * 500 根整个结果 57705 字），在一次工具结果的上限 MAX_RESULT_CHARS（20 万字，agent-result-limit.ts）之内留足余量；按每 token 约 3 个字符的
 * 常见估法约 2 万 token，放进 128k 上下文的模型还剩大半。日线 500 根约两年（A 股一年约 242 个交易日），分钟线 500 根约两天。
 * 根数是估算，没有在真实模型上量过（待定，测量票 #2385 一起量）。
 */
export const MARKET_BARS_MAX = 500

/** 给模型的周期写法 → 周期 id（frames.ts 的文法）。 */
export const BAR_PERIODS = {
  '1m': 'M1',
  '5m': 'M5',
  '15m': 'M15',
  '30m': 'M30',
  '60m': 'H1',
  '1d': 'D',
  '1w': 'W',
  '1mo': 'MN',
} as const satisfies Record<string, string>
export type BarPeriod = keyof typeof BAR_PERIODS

const ADJUSTS: readonly Adjust[] = ['none', 'forward', 'backward']

/** 结果里写的连接：数据源 id 与给人看的名字（「模拟行情」这样的）。 */
export type AgentConnection = { id: string; name: string }

// ---- 品种搜索 ----

/** 搜索结果的一条。type 是 stock / index / etf / fund / convertible / future / perp / option，别的写资产类别。 */
export type AgentInstrumentHit = {
  symbol: string
  code: string
  name: string | null
  venue: string
  market: string
  type: string
  /** 这只现在由哪个连接取数；没有开着的连接是 null（要先在「连接」里开）。 */
  connection: AgentConnection | null
}

export type MarketSearch =
  | {
      ok: true
      query: string
      limit: number
      count: number
      results: AgentInstrumentHit[]
      note?: string
      /** 品种目录没取到的数据源（部分没取到时）：它们的品种可能不在结果里。 */
      missingSources?: DirectoryMissing[]
    }
  | { ok: false; message: string }

/** 品种的类型（给模型看，英文短词）。ETF 与别的基金按简称里有没有 ETF 分：目录里基金只有一个类别。 */
export function instrumentType(instrument: Pick<Instrument, 'category' | 'product' | 'kind' | 'name'>): string {
  if (instrument.category === 'indices') return 'index'
  if (instrument.kind === 'fund') return /ETF/i.test(instrument.name ?? '') ? 'etf' : 'fund'
  if (instrument.kind === 'convertible') return 'convertible'
  if (instrument.product === 'perp') return 'perp'
  if (instrument.product === 'future' || instrument.category === 'futures') return 'future'
  if (instrument.product === 'option' || instrument.category === 'options') return 'option'
  if (instrument.category === 'stocks') return 'stock'
  return instrument.category
}

const marketOf = (venue: string) => {
  const found = venueById(venue)
  return found ? textOf(found.name) : venue
}

/** 个数参数：不写用默认，写了要是正整数；超过上限夹到上限（照 QuantDinger 的 max(1, min(上限, n))），并说明。 */
function countOf(
  value: unknown,
  fallback: number,
  max: number,
  what: string,
): { ok: true; n: number; capped: boolean } | { ok: false; message: string } {
  if (value === undefined || value === null) return { ok: true, n: fallback, capped: false }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    return { ok: false, message: `${what} 要写正整数（1–${max}），收到 ${JSON.stringify(value)}` }
  return value > max ? { ok: true, n: max, capped: true } : { ok: true, n: value, capped: false }
}

/**
 * 在品种目录里搜：代码（600519、sh600519、600519.SH、600519.XSHG，北交所 920 / 8 / 4 开头）、名称、拼音全拼或首字母。
 * 排序照品种搜索窗（instruments.ts 的 searchInstruments，代码 → 简称 → 拼音）；代码写法认得出的，那一只排第一，
 * 同一个六位代码在别的场所的（000001 的上证指数与平安银行）跟在后面。不另建索引。
 */
export function searchAgentMarket(input: {
  instruments: readonly Instrument[]
  quotes?: ReadonlyMap<string, Quote24h>
  text: unknown
  options?: unknown
  connectionOf: (ref: string) => AgentConnection | null
}): MarketSearch {
  const { text } = input
  if (typeof text !== 'string' || text.trim() === '')
    return { ok: false, message: '要搜的文字不能是空的：写代码（600519）、名称（贵州茅台）或拼音首字母（gzmt）' }
  const options = input.options ?? {}
  if (typeof options !== 'object' || Array.isArray(options)) return { ok: false, message: '第二个参数是 { limit? }' }
  const limit = countOf((options as { limit?: unknown }).limit, MARKET_SEARCH_DEFAULT, MARKET_SEARCH_MAX, 'limit')
  if (!limit.ok) return limit
  const ref = cnRefOf(text)
  // 写成 sh600519、600519.SH 的，按六位代码搜（目录里的代码就是六位），认出的那一只再提到最前。
  const query = parseSymbolQuery(ref ? ref.slice(0, 6) : text)
  const found = searchInstruments(
    input.instruments,
    input.quotes ?? new Map(),
    query,
    emptyFilter(),
    60,
    'volume',
  ).flatMap((row) => row.instruments.map((item) => item.instrument))
  const ordered = ref
    ? [...found.filter((item) => item.ref === ref), ...found.filter((item) => item.ref !== ref)]
    : found
  const results = ordered.slice(0, limit.n).map((instrument): AgentInstrumentHit => ({
    symbol: instrument.ref,
    code: instrument.code,
    name: instrument.name ?? null,
    venue: instrument.venue,
    market: marketOf(instrument.venue),
    type: instrumentType(instrument),
    connection: input.connectionOf(instrument.ref),
  }))
  const notes = [
    ...(limit.capped
      ? [`limit is at most ${MARKET_SEARCH_MAX}; ${MARKET_SEARCH_MAX} results at most are returned.`]
      : []),
    ...(results.length === 0
      ? [
          'Nothing in the instrument directory matches. The directory only has instruments of open connections; try another spelling (code, name or pinyin initials).',
        ]
      : []),
  ]
  return {
    ok: true,
    query: text,
    limit: limit.n,
    count: results.length,
    results,
    ...(notes.length ? { note: notes.join(' ') } : {}),
  }
}

// ---- K 线 ----

/** 认参数后的请求：周期、几根、实际用的复权方式；要了却给不了的复权写在 adjustNote。 */
export type AgentBarsRequest = {
  period: BarPeriod
  interval: string
  count: number
  /** 要了几根（超过上限时比 count 大）。 */
  requested: number
  adjust: Adjust
  adjustNote?: string
}

/** 这只是不是要带涨跌停的 A 股（沪深北的股票、基金、可转债；指数不算）。 */
export const isCnSecurity = (instrument: Pick<Instrument, 'venue' | 'category'>): boolean =>
  isCnVenue(instrument.venue) && instrument.category !== 'indices'

/**
 * 认 market.bars 的第二个参数 { period?, count?, adjust? }。周期默认 1d、根数默认 MARKET_BARS_DEFAULT（超过上限夹到上限并在结果里写明）；
 * 复权：A 股（不含指数）默认前复权，别的默认不复权；数据源不能复权、或是指数时用不复权，并写明为什么。
 */
export function parseBarsOptions(
  options: unknown,
  context: { instrument: Pick<Instrument, 'venue' | 'category'>; canAdjust: boolean },
): ({ ok: true } & AgentBarsRequest) | { ok: false; message: string } {
  const value = options ?? {}
  if (typeof value !== 'object' || Array.isArray(value))
    return { ok: false, message: '第二个参数是 { period?, count?, adjust? }' }
  const { period = '1d', count, adjust } = value as { period?: unknown; count?: unknown; adjust?: unknown }
  if (typeof period !== 'string' || !Object.hasOwn(BAR_PERIODS, period))
    return { ok: false, message: `period 只认 ${Object.keys(BAR_PERIODS).join(' / ')}，收到 ${JSON.stringify(period)}` }
  const n = countOf(count, MARKET_BARS_DEFAULT, MARKET_BARS_MAX, 'count')
  if (!n.ok) return n
  if (adjust !== undefined && !ADJUSTS.includes(adjust as Adjust))
    return { ok: false, message: `adjust 只认 ${ADJUSTS.join(' / ')}，收到 ${JSON.stringify(adjust)}` }
  const security = isCnSecurity(context.instrument)
  const wanted = (adjust as Adjust | undefined) ?? (security ? 'forward' : 'none')
  const base = {
    ok: true as const,
    period: period as BarPeriod,
    interval: BAR_PERIODS[period as BarPeriod],
    count: n.n,
    requested: typeof count === 'number' ? count : n.n,
  }
  if (wanted === 'none') return { ...base, adjust: 'none' }
  if (context.instrument.category === 'indices')
    return { ...base, adjust: 'none', adjustNote: 'Indices are not adjusted; prices are index points.' }
  if (!context.canAdjust)
    return {
      ...base,
      adjust: 'none',
      adjustNote: `Asked for ${wanted} adjustment, but this connection cannot adjust prices: these are unadjusted prices. Say so when you compare prices across ex-dividend dates.`,
    }
  return { ...base, adjust: wanted }
}

/** 一根交给模型的 K 线。time 是交易所当地时间（A 股北京时间）：日、周、月线写日期，分钟线写到分钟。 */
export type AgentBar = {
  time: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  /** A 股日线：涨跌幅（%，按不复权收盘与前收，除权除息日的前收是除权参考价）。 */
  changePct?: number | null
  /** A 股日线（不含指数）：up 收在涨停价、down 收在跌停价、broken 盘中摸到涨停价没封住（炸板）；没有就是 null；当天不设涨跌幅（新股窗口）也是 null。 */
  limit?: 'up' | 'down' | 'broken' | null
}

export type MarketBars =
  | {
      ok: true
      symbol: string
      name: string | null
      type: string
      period: BarPeriod
      interval: string
      adjust: Adjust
      adjustNote?: string
      /** 取数的连接与数据时刻：asOf 是最后一根的开始时刻、fetchedAt 是取数那一刻（都是 UTC 毫秒），zone 是 time 写的时区。 */
      connection: AgentConnection
      asOf: number | null
      fetchedAt: number
      zone: string
      /** 交回几根；totalRows 是交回的加上截掉的（要了 600 根、上限 500 时是 600），会话面板的足迹据此写「500 / 600 行」。
       * 连接本来就没有那么多根（新股）不算截掉：要 120 根只有 30 根时两个都是 30。 */
      rowCount: number
      totalRows: number
      truncated?: { omittedRows: number; note: string }
      /** A 股日线：这一段里交易所开市、这只却没有柱的日子（停牌），不造柱。 */
      haltedDays?: string[]
      notes: string[]
      bars: AgentBar[]
      /** 品种目录没取到的别的数据源（这一只照常取到了）。 */
      missingSources?: DirectoryMissing[]
    }
  | { ok: false; message: string }

export type AgentBarsInput = {
  symbol: string
  instrument: Instrument
  request: AgentBarsRequest
  /** 按 request.adjust 口径取回的柱，时间升序；可以比 count 多（多出的更早的那根给第一根当前收）。 */
  bars: readonly Bar[]
  /** 同一段的不复权柱（A 股日线判涨跌停用）；request.adjust 是 none 时可以不给（就是 bars）。 */
  raw?: readonly Bar[] | null
  /** 同一段的任一种复权柱（前复权或后复权都行），只用来推除权除息日的除权参考价；request.adjust 不是 none 时可以不给（就是 bars）。 */
  adjusted?: readonly Bar[] | null
  connection: AgentConnection
  fetchedAt: number
}

/** 几位小数：不复权按价格精度；复权价不取整到最小价位（同 adjust.ts），多留两位。 */
const roundTo = (value: number, places: number) => Number(value.toFixed(places))

/** 一根柱的交易所当地日期（日线的时间戳是那天的 UTC 0 点，换到北京时间还是同一天）。 */
const dayOf = (time: number, zone: string) => localClock(time, zone).date

/** 交易所当地正午（取那天的规则用，同 rules.ts 的 rulesOn）。 */
const noonOf = (date: string) => Date.parse(`${date}T04:00:00Z`)

/**
 * 涨跌停与涨跌幅（A 股日线）：按不复权价判，复权只影响显示价。前收是前一根的不复权收盘；除权除息日（两根之间复权比例变了）用除权参考价
 * = 前收 × 前一根的比例 ÷ 这一根的比例（比例 = 复权价 ÷ 不复权价；比例口径的复权，adjust.ts），四舍五入到最小价位，同交易所的参考价。
 * 涨跌停价用 limitPrices（深交所《交易规则（2026年修订）》3.3.14、3.3.19），涨跌幅按那天的板块规则（rulesFor，含 ST、新股窗口、北交所 30%）；
 * 收盘离涨停价不到半个价位算涨停（同 cn-limit-window.ts 的判定，口径出自 TSP pipeline.py 914–958）。
 */
function limitStateOf(
  instrument: Instrument,
  date: string,
  raw: Bar,
  prevRaw: Bar | undefined,
  ratio: { today: number; prev: number } | null,
  security: boolean,
): { changePct: number | null; limit: AgentBar['limit'] } {
  if (!prevRaw || !(prevRaw.close > 0)) return { changePct: null, limit: null }
  const at = noonOf(date)
  const tick = tickSizeOf(instrument, at)
  const reference =
    ratio && Math.abs(ratio.prev / ratio.today - 1) > 1e-9
      ? roundTo(Math.round((prevRaw.close * ratio.prev) / ratio.today / tick) * tick, 6)
      : prevRaw.close
  const changePct = roundTo(((raw.close - reference) / reference) * 100, 2)
  if (!security) return { changePct, limit: null }
  const percent = rulesFor(instrument, at)?.priceLimitPercent ?? null
  const limits = limitPrices({ priceLimitPercent: percent }, reference, tick)
  if (!limits) return { changePct, limit: null }
  const tolerance = tick / 2
  if (raw.close >= limits.up - tolerance) return { changePct, limit: 'up' }
  if (raw.close <= limits.down + tolerance) return { changePct, limit: 'down' }
  if (raw.high >= limits.up - tolerance) return { changePct, limit: 'broken' }
  return { changePct, limit: null }
}

/**
 * K 线成形：留最近 count 根（按时间升序，最新在后），每根写交易所当地时刻与开高低收、量；A 股日线另带涨跌幅与涨跌停标记、单列停牌日。
 * 结果头写品种、周期、复权方式、连接、数据时刻、交回几根；要的超过上限或放不下一次工具结果时截掉更早的，写明截了几根。
 */
export function shapeAgentBars(input: AgentBarsInput): MarketBars {
  const { instrument, request } = input
  const zone = venueById(instrument.venue)?.timeZone ?? 'UTC'
  const daily = request.interval === 'D'
  const cn = isCnVenue(instrument.venue)
  const security = isCnSecurity(instrument)
  const intraday = request.interval.startsWith('M') && request.interval !== 'MN'
  const hourly = request.interval.startsWith('H')
  const places = Math.max(0, instrument.precision) + (request.adjust === 'none' ? 0 : 2)
  const sorted = [...input.bars].sort((a, b) => a.time - b.time)
  const raw = request.adjust === 'none' ? sorted : [...(input.raw ?? [])].sort((a, b) => a.time - b.time)
  const adjusted = request.adjust === 'none' ? [...(input.adjusted ?? [])] : sorted
  const rawAt = new Map(raw.map((bar, index) => [bar.time, index]))
  const adjustedAt = new Map(adjusted.map((bar) => [bar.time, bar]))
  const ratioOf = (bar: Bar | undefined) => {
    const scaled = bar && adjustedAt.get(bar.time)
    return bar && scaled && bar.close > 0 ? scaled.close / bar.close : null
  }
  const notes: string[] = []
  const flagged = cn && daily && (request.adjust === 'none' || raw.length > 0)
  if (cn && daily && !flagged && sorted.length > 0)
    notes.push('Unadjusted bars were not available, so changePct and limit flags are left out.')

  const all = sorted.map((bar): AgentBar => {
    const date = dayOf(bar.time, zone)
    const clock = localClock(bar.time, zone).clock
    const row: AgentBar = {
      time: intraday || hourly ? `${date} ${clock}` : date,
      open: roundTo(bar.open, places),
      high: roundTo(bar.high, places),
      low: roundTo(bar.low, places),
      close: roundTo(bar.close, places),
      // A 股的量是股数，是整数；模拟源给的是带小数的平均值（sim/minute.ts），取整省字、不改意思。别的市场原样（加密的量是基础币数量，有小数）。
      volume: cn ? Math.round(bar.volume) : bar.volume,
    }
    if (!flagged) return row
    const index = rawAt.get(bar.time)
    const own = index === undefined ? undefined : raw[index]
    if (!own) return { ...row, changePct: null, ...(security ? { limit: null } : {}) }
    const prev = index! > 0 ? raw[index! - 1] : undefined
    const today = ratioOf(own)
    const before = ratioOf(prev)
    const state = limitStateOf(instrument, date, own, prev, today && before ? { today, prev: before } : null, security)
    return { ...row, changePct: state.changePct, ...(security ? { limit: state.limit } : {}) }
  })
  // 多取的那根（给第一根当前收）不交出去；要的超过上限的，最早的那几根本来就没取。
  const wanted = Math.min(request.count, all.length)
  let kept = all.slice(all.length - wanted)
  const available = kept.length

  // 停牌日：A 股日线这一段里开市、却没有柱的交易日（指数不停牌，不列）。
  let haltedDays: string[] | undefined
  if (security && daily && kept.length > 0) {
    const calendar = rulesFor(instrument, noonOf(kept[0].time))?.calendar
    const have = new Set(kept.map((bar) => bar.time))
    haltedDays = []
    for (
      let at = Date.parse(`${kept[0].time}T00:00:00Z`);
      at <= Date.parse(`${kept.at(-1)!.time}T00:00:00Z`);
      at += 86_400_000
    ) {
      const date = new Date(at).toISOString().slice(0, 10)
      if (isTradingDay(date, calendar) && !have.has(date)) haltedDays.push(date)
    }
  }
  if (flagged && security)
    notes.push(
      'limit flags and changePct use unadjusted prices and the exchange limit rules of that day (board, ST, new-listing window); on ex-dividend days the previous close is the ex-rights reference price.',
    )
  if (haltedDays?.length)
    notes.push('haltedDays are trading days with no bar (suspended); no bars are made up for them.')
  notes.push(
    'Volume is as reported by the source. Turnover (amount) is not provided by this connection; do not estimate it.',
  )

  const build = (rows: AgentBar[]): MarketBars => {
    // 截掉的：放不下一次工具结果而丢的更早的几根，加上要的超过上限的那几根（连接给满了上限才算：给不满说明本来就没有更早的）。
    const capped = available >= request.count ? request.requested - request.count : 0
    const omitted = available - rows.length + capped
    const short = omitted > 0
    return {
      ok: true,
      symbol: input.symbol,
      name: instrument.name ?? null,
      type: instrumentType(instrument),
      period: request.period,
      interval: request.interval,
      adjust: request.adjust,
      ...(request.adjustNote ? { adjustNote: request.adjustNote } : {}),
      connection: input.connection,
      asOf: sorted.length ? sorted.at(-1)!.time : null,
      fetchedAt: input.fetchedAt,
      zone,
      rowCount: rows.length,
      totalRows: rows.length + (short ? omitted : 0),
      ...(short
        ? {
            truncated: {
              omittedRows: omitted,
              note: `Only the latest ${rows.length} of the ${request.requested} bars asked for are included (at most ${MARKET_BARS_MAX} per call${rows.length < available ? ', and the result had to fit the tool result size' : ''}); earlier bars are left out. Say so when you answer.`,
            },
          }
        : {}),
      ...(haltedDays ? { haltedDays } : {}),
      notes,
      bars: rows,
    }
  }
  if (sorted.length === 0) notes.push('The connection returned no bars for this symbol and period.')
  let result = build(kept)
  // 整个结果要在一次工具结果的预算里（agent-result-limit.ts）：500 根放得下（见 MARKET_BARS_MAX），这里是兜底，按比例截掉更早的。
  for (let length = JSON.stringify(result).length; kept.length > 0 && length > MAX_RESULT_CHARS;) {
    const keep = Math.max(0, Math.min(kept.length - 1, Math.floor((kept.length * MAX_RESULT_CHARS) / length) - 1))
    kept = kept.slice(kept.length - keep)
    result = build(kept)
    length = JSON.stringify(result).length
  }
  return result
}

// ---- 工具调用：上下文 → 结果 ----

/** 一个品种的连接：名字、能不能复权、按周期与复权方式取最近 limit 根（升序）。 */
export type AgentBarsConnection = {
  connection: AgentConnection
  canAdjust: boolean
  fetch(interval: string, adjust: Adjust, limit: number): Promise<Bar[]>
  /** 这个连接的时钟（毫秒）：结果头的 fetchedAt。 */
  now(): number
}

/** 品种目录没取到的一个数据源（应用 data-sources.ts 的 DirectoryFailure：一个源坏了只坏它自己，决策记录 0037）。 */
export type DirectoryMissing = { source: string; name: string; message: string }

/** 应用（页面）给的上下文：品种目录、按品种找连接。以后服务直接执行时给它自己的那一份（同 agent-datasets.ts 的 AgentDatasetsContext）。 */
export type AgentMarketContext = {
  /**
   * 品种目录（开着的连接合起来的那一份）；目录还没到时应用先等它到。failures 是没取到、手里也没有上次结果的数据源：
   * 全部没取到时回读取错误，部分没取到时照常用能用的那些、结果里写明缺哪些（#3108 评审），不把取数故障说成「没有这只」。
   */
  instruments(): Promise<{
    instruments: readonly Instrument[]
    quotes?: ReadonlyMap<string, Quote24h>
    failures?: readonly DirectoryMissing[]
  }>
  /** 现在由哪个连接取这只的数；没有开着的连接是 null。 */
  connection(ref: string): AgentBarsConnection | null
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * 品种的写法认成品种 id：A 股代码的各种写法归一（cn-code.ts）；已经是「代码.场所」的原样用。代码里可以带点（BRK.B.BIT）：
 * 同 catalog.ts 的 parseSymbolRef 按最后一个点分代码与场所，场所要认得（#3108 评审）。
 */
export function agentSymbolRef(text: unknown): string | null {
  if (typeof text !== 'string' || text.trim() === '') return null
  const cn = cnRefOf(text)
  if (cn) return cn
  const trimmed = text.trim()
  return !/\s/.test(trimmed) && parseSymbolRef(trimmed).venue !== null ? trimmed : null
}

/** 没取到的数据源写成一句：名字（id）：原因，几个用分号连。 */
const missingText = (failures: readonly DirectoryMissing[]) =>
  failures.map((item) => `${item.name}（${item.source}）：${item.message}`).join('；')

const MISSING_NOTE =
  'missingSources lists connections whose instrument directory could not be read; instruments of those connections may be missing from this result. Say so instead of claiming an instrument does not exist.'

/** market.search：在品种目录里搜。 */
export async function agentMarketSearch(
  context: AgentMarketContext,
  text: unknown,
  options?: unknown,
): Promise<MarketSearch> {
  let directory: Awaited<ReturnType<AgentMarketContext['instruments']>>
  try {
    directory = await context.instruments()
  } catch (error) {
    return { ok: false, message: `品种目录没取到：${reasonOf(error)}` }
  }
  const failures = directory.failures ?? []
  if (directory.instruments.length === 0 && failures.length > 0)
    return { ok: false, message: `品种目录没取到：${missingText(failures)}` }
  const result = searchAgentMarket({
    ...directory,
    text,
    options,
    connectionOf: (ref) => context.connection(ref)?.connection ?? null,
  })
  if (!result.ok || failures.length === 0) return result
  return {
    ...result,
    note: result.note ? `${MISSING_NOTE} ${result.note}` : MISSING_NOTE,
    missingSources: [...failures],
  }
}

/**
 * market.bars 要取哪几份柱：显示用的那一份（请求的复权口径）；A 股日线还要不复权的（判涨跌停），请求是不复权、连接能复权时
 * 再取一份前复权的（只用来推除权参考价）。A 股日线多取一根，给第一根当前收。
 */
export function agentBarsPlan(
  request: AgentBarsRequest,
  instrument: Pick<Instrument, 'venue' | 'category'>,
  canAdjust: boolean,
): { limit: number; adjusts: Adjust[] } {
  const cnDaily = isCnVenue(instrument.venue) && request.interval === 'D'
  const adjusts: Adjust[] = [request.adjust]
  if (cnDaily && request.adjust !== 'none') adjusts.push('none')
  if (cnDaily && request.adjust === 'none' && canAdjust && isCnSecurity(instrument)) adjusts.push('forward')
  return { limit: request.count + (cnDaily ? 1 : 0), adjusts }
}

/** market.bars：取一只的 K 线。认不出代码、目录里没有、没有连接、取数出错都回 ok: false 和原因，不回空表冒充。 */
export async function agentMarketBars(
  context: AgentMarketContext,
  symbol: unknown,
  options?: unknown,
): Promise<MarketBars> {
  const ref = agentSymbolRef(symbol)
  if (!ref)
    return {
      ok: false,
      message: `认不出品种：${JSON.stringify(symbol)}。写 600519、sh600519、600519.SH 或 600519.XSHG 这类；名称或拼音先用 market_search 找代码。`,
    }
  const link = context.connection(ref)
  if (!link) return { ok: false, message: `没有开着的连接提供 ${ref} 的行情：先在「连接」里打开它所在市场的数据源` }
  let directory: Awaited<ReturnType<AgentMarketContext['instruments']>>
  try {
    directory = await context.instruments()
  } catch (error) {
    return { ok: false, message: `品种目录没取到：${reasonOf(error)}` }
  }
  const failures = directory.failures ?? []
  const instrument = directory.instruments.find((item) => item.ref === ref) ?? null
  if (!instrument) {
    // 这一只所在连接的目录没取到：说没取到，不说目录里没有（取数故障不当成品种不存在）。
    const own = failures.filter((item) => item.source === link.connection.id)
    if (own.length > 0) return { ok: false, message: `${ref} 所在连接的品种目录没取到：${missingText(own)}` }
    const others = failures.length > 0 ? `（另外这些数据源的品种目录没取到：${missingText(failures)}）` : ''
    return { ok: false, message: `品种目录里没有 ${ref}：用 market_search 按代码、名称或拼音找${others}` }
  }
  const request = parseBarsOptions(options, { instrument, canAdjust: link.canAdjust })
  if (!request.ok) return request
  const plan = agentBarsPlan(request, instrument, link.canAdjust)
  let series: Bar[][]
  try {
    series = await Promise.all(plan.adjusts.map((adjust) => link.fetch(request.interval, adjust, plan.limit)))
  } catch (error) {
    return { ok: false, message: `取 K 线出错：${reasonOf(error)}` }
  }
  const byAdjust = new Map(plan.adjusts.map((adjust, index) => [adjust, series[index]]))
  const shaped = shapeAgentBars({
    symbol: ref,
    instrument,
    request,
    bars: byAdjust.get(request.adjust) ?? [],
    raw: byAdjust.get('none') ?? null,
    adjusted: byAdjust.get('forward') ?? byAdjust.get('backward') ?? null,
    connection: link.connection,
    fetchedAt: link.now(),
  })
  return shaped.ok && failures.length > 0
    ? { ...shaped, notes: [...shaped.notes, MISSING_NOTE], missingSources: [...failures] }
    : shaped
}

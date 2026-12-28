// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument } from './instruments'
import { boardOf, flagsOf, limitPrices, rulesFor, type Board } from './rules'
import type { DatasetCell, DatasetRow } from './wire/dataset'

// A 股盘中异动的信号聚合（#2689，对齐表 TSP A03）：全市场快照逐只判七种信号，一只票命中几种合成一行，按优先级排。纯函数，本机服务与模拟源跑同一份。
// 口径照 tick-stock-panel（MIT，shy3130/tick-stock-panel@2fcd397，2026-12-21 读）：
// - 信号与优先级：backend/app/services/abnormal_moves.py 的 _INTRADAY_SIGNALS 与 build_intraday（涨停 > 炸板 > 跌停翘板 > 跌停 > 60 日新高 > 60 日新低 > 放量），
//   同级按 |涨跌幅| 从大到小；我们再按代码排，同数时次序固定（TSP 没写，polars 的 sort 不保证稳定）。
// - 各信号的判定：backend/app/strategy/signal_seeds.py（涨停 收 ≥ 涨停价；炸板 最高 ≥ 涨停价且收 < 涨停价；翘板 最低 ≤ 跌停价、收 > 跌停价且收 > 开；
//   跌停 收 ≤ 跌停价；新高 收 ≥ 近 60 日收盘最高；新低 收 ≤ 近 60 日收盘最低；放量 量比 ≥ 2）。
// 跟 TSP 不同的地方（都是我们定的）：
// - 涨跌停价不另写一套，用规则表 rulesFor 与取整 limitPrices（板块、ST 改制日、北交所 30%、新股前几日不设），跟下单与图上画的是同一套。
//   上市日不知道时按简称前缀认新股：N（上市首日）、C（注册制新股上市第 2–5 日）不设涨跌幅（沪深交易所对新股简称的惯例，条号待核对）。
// - TSP 读收盘后的 enriched 快照，这里读盘中快照，最新价就是「收」；停牌（没有价或成交量是 0）的不判，免得停牌票顶着新高新低。
// - 60 日新高新低：近 60 日 = 今天加前 59 个交易日（TSP 的 rolling_max(60) 含当天）；前 59 天的收盘由调用方给，已调到今天的口径（复权），只用今天以前的（PIT）。
//   不够 59 天的不判（TSP 的 rolling_max 不满 60 行是空）。
// - 量比用快照的量比（行情源给的标准量比：每分钟均量 ÷ 前 5 日每分钟均量）；TSP 是成交量 ÷ 前 5 日均量、盘中按已交易分钟折算全天，口径相同。

/** 七种信号，按优先级从高到低。 */
export const CN_SIGNALS = ['limitUp', 'broken', 'recovery', 'limitDown', 'newHigh', 'newLow', 'volumeSurge'] as const
export type CnSignal = (typeof CN_SIGNALS)[number]

/** 新高新低看近几个交易日（含今天）：60。依据：出处，TSP signal_seeds.py 的 n_day_high / n_day_low 比 high_60d / low_60d（pipeline.py rolling_max(60)）。 */
export const CN_HIGH_LOW_DAYS = 60
/** 量比到多少算放量：2。依据：出处，TSP signal_seeds.py 的 volume_surge（vol_ratio_5d ≥ 2）。 */
export const CN_VOLUME_SURGE_RATIO = 2

/** 一只票此刻的行情（元；涨跌幅是 %）。listedOn 是上市日（YYYY-MM-DD），不知道就不给。 */
export type CnSignalQuote = {
  symbol: string
  name: string
  last: number | null
  prevClose: number | null
  open: number | null
  high: number | null
  low: number | null
  changePercent: number | null
  volume: number | null
  volumeRatio: number | null
  listedOn?: string | null
  /** 快照自己写着的板块；没有就按代码认。 */
  board?: Board | null
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** 品种编号（600519.XSHG）+ 简称 → 规则表要的品种；认不出板块（基金、指数、B 股）是 null。 */
export function instrumentOf({
  symbol,
  name,
  listedOn,
  board: given,
}: Pick<CnSignalQuote, 'symbol' | 'name' | 'listedOn' | 'board'>): Instrument | null {
  const match = /^(\d{6})\.(XSHG|XSHE|BJSE)$/.exec(symbol)
  if (!match) return null
  const [, code, venue] = match as unknown as [string, string, string]
  const board = given ?? boardOf(venue, code)
  if (!board) return null
  const flags = flagsOf(name)
  return {
    ref: symbol,
    code,
    symbol: code,
    venue,
    category: 'stocks',
    product: 'spot',
    base: code,
    quote: 'CNY',
    precision: 2,
    tickSize: 0.01,
    name,
    board,
    ...(flags.length > 0 ? { flags } : {}),
    ...(listedOn ? { listedOn } : {}),
  }
}

/** 简称前缀是新股的（N 首日、C 注册制第 2–5 日）：不设涨跌幅。只在不知道上市日时用。 */
const isNewListingName = (name: string): boolean => /^[NC]/.test(name.trim())

/**
 * 这只票今天的涨跌停价（元）；不设涨跌幅（新股前几日）、认不出板块、没有昨收是 null。time 是此刻（毫秒），定规则用哪一天的（如主板 ST 2026-07-06 改 10%）。
 */
export function cnLimitPricesOf(
  quote: Pick<CnSignalQuote, 'symbol' | 'name' | 'prevClose' | 'listedOn' | 'board'>,
  time: number,
): { up: number; down: number; tick: number } | null {
  if (!finite(quote.prevClose) || quote.prevClose <= 0) return null
  if (!quote.listedOn && isNewListingName(quote.name)) return null
  const instrument = instrumentOf(quote)
  const rules = instrument && rulesFor(instrument, time)
  if (!instrument || !rules) return null
  const prices = limitPrices(rules, quote.prevClose, instrument.tickSize)
  return prices && { ...prices, tick: instrument.tickSize }
}

/**
 * 一只票命中的信号，按优先级排。limits 是 cnLimitPricesOf 的结果；closes 是前几个交易日调到今天口径的收盘（从早到晚，不含今天）。
 * 价格比较留半个价位的余量（TSP 的判定价同样留 0.005），免得浮点把正好在涨停价上的判成没到。
 */
export function cnSignalsOf(
  quote: CnSignalQuote,
  limits: { up: number; down: number; tick: number } | null,
  closes: readonly number[] | null,
): CnSignal[] {
  const { last, open, high, low } = quote
  if (!finite(last) || last <= 0 || quote.volume === 0) return []
  const hits = new Set<CnSignal>()
  if (limits) {
    const slack = limits.tick / 2
    const atUp = (price: number) => price >= limits.up - slack
    const atDown = (price: number) => price <= limits.down + slack
    if (atUp(last)) hits.add('limitUp')
    else if (finite(high) && atUp(high)) hits.add('broken')
    if (atDown(last)) hits.add('limitDown')
    else if (finite(low) && atDown(low) && finite(open) && last > open) hits.add('recovery')
  }
  const window = closes ? closes.slice(-(CN_HIGH_LOW_DAYS - 1)).filter(finite) : []
  if (closes && window.length === CN_HIGH_LOW_DAYS - 1 && closes.length >= CN_HIGH_LOW_DAYS - 1) {
    if (last >= Math.max(...window)) hits.add('newHigh')
    if (last <= Math.min(...window)) hits.add('newLow')
  }
  if (finite(quote.volumeRatio) && quote.volumeRatio >= CN_VOLUME_SURGE_RATIO) hits.add('volumeSurge')
  return CN_SIGNALS.filter((signal) => hits.has(signal))
}

/** 聚合后的一行：快照的行加命中的信号（按优先级）与最高的那一种。 */
export type CnSignalRow = CnSignalQuote & { signals: CnSignal[]; top: CnSignal }

/** 各种信号命中几只（一只票命中几种各算一次，同 TSP 的 counts）。 */
export type CnSignalCounts = Record<CnSignal, number>

const priority = (signal: CnSignal) => CN_SIGNALS.indexOf(signal)

/** 排序：最高信号的优先级，同级 |涨跌幅| 从大到小（没有涨跌幅当 0，同 TSP），再按代码。 */
export function compareSignalRows(
  a: Pick<CnSignalRow, 'top' | 'changePercent' | 'symbol'>,
  b: Pick<CnSignalRow, 'top' | 'changePercent' | 'symbol'>,
): number {
  return (
    priority(a.top) - priority(b.top) ||
    Math.abs(b.changePercent ?? 0) - Math.abs(a.changePercent ?? 0) ||
    a.symbol.localeCompare(b.symbol)
  )
}

/** 各信号的命中数。 */
export function cnSignalCounts(rows: readonly { signals: readonly CnSignal[] }[]): CnSignalCounts {
  const counts = Object.fromEntries(CN_SIGNALS.map((signal) => [signal, 0])) as CnSignalCounts
  for (const row of rows) for (const signal of row.signals) counts[signal] += 1
  return counts
}

/**
 * 全市场聚合：每只票判信号，命中的留下合成一行，排好；另给各类计数。closesOf 给这只票前几个交易日调到今天口径的收盘（没有是 null，新高新低不判）。
 */
export function cnIntradaySignals(
  quotes: readonly CnSignalQuote[],
  closesOf: (symbol: string) => readonly number[] | null,
  time: number,
): { rows: CnSignalRow[]; counts: CnSignalCounts } {
  const rows: CnSignalRow[] = []
  for (const quote of quotes) {
    const signals = cnSignalsOf(quote, cnLimitPricesOf(quote, time), closesOf(quote.symbol))
    if (signals.length > 0) rows.push({ ...quote, signals, top: signals[0]! })
  }
  rows.sort(compareSignalRows)
  return { rows, counts: cnSignalCounts(rows) }
}

const BOARDS: readonly unknown[] = ['main', 'chinext', 'star', 'bse'] satisfies Board[]
const isBoard = (cell: unknown): cell is Board => BOARDS.includes(cell)
const numberCell = (cell: DatasetCell | undefined): number | null => (finite(cell) ? cell : null)

/** 快照（cn.snapshot）的一行 → 判信号要的行情；没有代码或简称的是 null。 */
export function signalQuoteOf(row: DatasetRow, listedOn?: string | null): CnSignalQuote | null {
  if (typeof row.symbol !== 'string' || typeof row.name !== 'string') return null
  return {
    symbol: row.symbol,
    name: row.name,
    last: numberCell(row.last),
    prevClose: numberCell(row.prevClose),
    open: numberCell(row.open),
    high: numberCell(row.high),
    low: numberCell(row.low),
    changePercent: numberCell(row.changePercent),
    volume: numberCell(row.volume),
    volumeRatio: numberCell(row.volumeRatio),
    ...(isBoard(row.board) ? { board: row.board } : {}),
    ...(listedOn ? { listedOn } : {}),
  }
}

/** 聚合结果 → cn.intradaySignals 的行：signals 写成逗号连起来的编号（按优先级），快照原有的列照带。 */
export function signalTableRows(rows: readonly CnSignalRow[], snapshot: ReadonlyMap<string, DatasetRow>): DatasetRow[] {
  return rows.map((row) => {
    const source = snapshot.get(row.symbol)
    return {
      symbol: row.symbol,
      name: row.name,
      board: typeof source?.board === 'string' ? source.board : null,
      last: row.last,
      changePercent: row.changePercent,
      amount: numberCell(source?.amount),
      turnoverRate: numberCell(source?.turnoverRate),
      volumeRatio: row.volumeRatio,
      signals: row.signals.join(','),
      top: row.top,
      priority: priority(row.top),
    }
  })
}

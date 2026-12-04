// SPDX-License-Identifier: AGPL-3.0-only AND ISC
//
// 照搬部分（报表名、列、过滤与排序写法、行的字段对应）出自 stock-sdk，原许可证如下：
//   ISC License
//   Copyright (c) 2025 chengzuopeng
//   Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby
//   granted, provided that the above copyright notice and this permission notice appear in all copies.
//   THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL
//   IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
//   INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
//   ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE
//   OF THIS SOFTWARE.
//
// 东方财富龙虎榜（#628）：日榜 cn.dragonTiger 与一只票的席位 cn.dragonTigerSeats，换成 market wire/cn/dragon-tiger.ts 的标准数据集。
// 报表 RPT_DAILYBILLBOARD_DETAILSNEW、RPT_BILLBOARD_DAILYDETAILSBUY / SELL 的列、过滤、排序与行的字段对应，
// 以及 datacenter-web 的分页请求，照搬 stock-sdk（chengzuopeng/stock-sdk 2.4.6，src/providers/eastmoney/dragonTiger.ts 的
// getDragonTigerDetail、getDragonTigerStockSeatDetail 与 datacenter.ts 的 fetchDatacenter，ISC License，2026-10-26 读），不装它：
// 它把没有 result 的响应当空表（datacenter.ts 的 fetchPage 返回 null），也不看 code。这里分清：
//   - code=9201：上游说没有数据，空表；
//   - code 是别的非 0 值：失败（参与熔断，原因传到前端）；
//   - 没有 result、result.data 不是数组：格式变了，失败；
//   - 日榜里有一行的上榜日不是请求的那天：上游拿别的日子顶上，失败（不冒充）。
// 列的次序和席位字段另外参照 TSP（shy3130/tick-stock-panel，MIT，backend/app/services/dragon_tiger.py，2026-10-26 读）：它取的是另一家上游
// （fuyao），没有东方财富的列名，只借了它「三榜：全部 / 机构 / 游资席位」的分法和机构席位单独标出的做法。
// 金额是元，百分比是「3.66 表示 3.66%」；机构专用席位的营业部代码是 "0"（#447 调研笔记第 3 节）。请求走东方财富那一个请求口（串行、限频、熔断，http.ts）。

import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import {
  CN_DRAGON_TIGER,
  CN_DRAGON_TIGER_DATASETS,
  CN_DRAGON_TIGER_DAY,
  CN_DRAGON_TIGER_SEAT_TRADES,
  CN_DRAGON_TIGER_SEATS,
  CN_DRAGON_TIGER_STOCKS,
  SEAT_TRADES_DAYS,
} from '@katanaview/market/wire/cn/dragon-tiger'
import {
  dragonTigerDayRows,
  dragonTigerStockRows,
  firstRows,
  seatKindOf,
  seatShortOf,
} from '@katanaview/market/cn-dragon-tiger-derived'
import { decodeJson, UpstreamError, type Provider } from '../http.ts'
import { createArchive, type Archive } from './archive.ts'
import { beijingDate } from './periods.ts'
import { closeOf, outsideDirectory, outsideNote, PoolUnavailableError, stockRef, tradeDate } from './pools.ts'

export const EASTMONEY_DATACENTER_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get'

/** datacenter-web 说「没有数据」的码（#447 调研笔记第 3 节）。 */
const NO_DATA = 9201
const BEIJING = 8 * 3_600_000
// 上游给机构专用席位的名字（调研笔记第 3 节）；用码点拼，源码里不放中文字面量（决策记录 0034）。
const INSTITUTION_NAME = String.fromCodePoint(0x673a, 0x6784, 0x4e13, 0x7528)
/** 一次最多翻几页（日榜通常一页；死循环的安全阀）。 */
const MAX_PAGES = 20
/**
 * 当天的龙虎榜几点出，两家文档都没写（待核对，#447）；在这之前的空表不当成「今天没人上榜」，回 not_ready。
 * 自定的保守值：北京时间 18:00（收盘后的龙虎榜通常傍晚才齐）。
 */
const PUBLISHED_AFTER = 18 * 60

const DAILY_COLUMNS =
  'SECURITY_CODE,SECUCODE,SECURITY_NAME_ABBR,TRADE_DATE,EXPLAIN,CLOSE_PRICE,CHANGE_RATE,BILLBOARD_NET_AMT,BILLBOARD_BUY_AMT,BILLBOARD_SELL_AMT,BILLBOARD_DEAL_AMT,ACCUM_AMOUNT,DEAL_NET_RATIO,DEAL_AMOUNT_RATIO,TURNOVERRATE,FREE_MARKET_CAP,EXPLANATION,D1_CLOSE_ADJCHRATE,D2_CLOSE_ADJCHRATE,D5_CLOSE_ADJCHRATE,D10_CLOSE_ADJCHRATE'

export const dragonTigerSpecs = (): DatasetSpec[] =>
  CN_DRAGON_TIGER_DATASETS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 300 },
      origin: {
        provider: 'eastmoney',
        official: false,
        note: 'Eastmoney datacenter-web public data (not an official API); published after the close, the time is not documented',
      },
    }),
  )

const changed = (report: string) =>
  new UpstreamError(`东方财富龙虎榜 ${report} 的格式不对，接口可能变了`, 'format_changed')

const num = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '' || value === '-') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 第一个有值的列（上游同一个意思有两种列名，stock-sdk 也是这样 ?? 过去的）。 */
const pick = (item: Record<string, unknown>, ...keys: string[]): number | null => {
  for (const key of keys) {
    const value = num(item[key])
    if (value !== null) return value
  }
  return null
}

/** 小数写的比例（0.0212）→ 百分数（2.12）；取不到是 null。 */
const percentOf = (value: unknown): number | null => {
  const ratio = num(value)
  return ratio === null ? null : ratio * 100
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

const plain = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')

/** '2026-10-22 00:00:00' → '2026-10-22'（stock-sdk 的 parseDcDate）。 */
const dcDate = (value: unknown): string => {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(plain(value))
  return match ? match[1] : plain(value)
}

/** 一页的结果：行和总页数；code=9201 是空页。 */
export type DatacenterPage = { rows: Record<string, unknown>[]; pages: number }

/** 一页 datacenter-web 响应 → 行。code=9201 是空；别的非 0 码、没有 result 都抛 UpstreamError。 */
export function parseDatacenter(report: string, payload: unknown): DatacenterPage {
  const body = payload as { code?: unknown; message?: unknown; result?: unknown } | null
  if (!body || typeof body !== 'object') throw changed(report)
  const code = num(body.code)
  if (code === NO_DATA) return { rows: [], pages: 0 }
  if (code === null) throw changed(report)
  if (code !== 0)
    throw new UpstreamError(
      `东方财富龙虎榜 ${report} 回了错误码 ${code}：${JSON.stringify(typeof body.message === 'string' ? body.message : '')}`,
    )
  const result = body.result as { pages?: unknown; data?: unknown } | null | undefined
  if (!result || typeof result !== 'object' || !Array.isArray(result.data)) throw changed(report)
  if (result.data.some((item) => !item || typeof item !== 'object')) throw changed(report)
  return { rows: result.data as Record<string, unknown>[], pages: num(result.pages) ?? 1 }
}

/** 日榜一行。同股几条上榜原因就是几行；上榜日不是请求的那天抛 format_changed。 */
export function dailyRow(date: string, item: Record<string, unknown>): DatasetRow {
  const symbol = stockRef(typeof item.SECURITY_CODE === 'string' ? item.SECURITY_CODE : '')
  if (!symbol) throw changed('RPT_DAILYBILLBOARD_DETAILSNEW')
  const day = dcDate(item.TRADE_DATE)
  if (day !== date)
    throw new UpstreamError(`东方财富龙虎榜回了 ${day} 的行，请求的是 ${date}，不拿别的日子冒充`, 'format_changed')
  return {
    symbol,
    name: text(item.SECURITY_NAME_ABBR) ?? '',
    reason: text(item.EXPLANATION) ?? text(item.EXPLAIN),
    price: num(item.CLOSE_PRICE),
    changePercent: num(item.CHANGE_RATE),
    netBuyAmount: num(item.BILLBOARD_NET_AMT),
    buyAmount: num(item.BILLBOARD_BUY_AMT),
    sellAmount: num(item.BILLBOARD_SELL_AMT),
    dealAmount: num(item.BILLBOARD_DEAL_AMT),
    amount: num(item.ACCUM_AMOUNT),
    netBuyRatio: num(item.DEAL_NET_RATIO),
    dealRatio: num(item.DEAL_AMOUNT_RATIO),
    turnoverRate: num(item.TURNOVERRATE),
    floatMarketCap: num(item.FREE_MARKET_CAP),
    change1d: num(item.D1_CLOSE_ADJCHRATE),
    change2d: num(item.D2_CLOSE_ADJCHRATE),
    change5d: num(item.D5_CLOSE_ADJCHRATE),
    change10d: num(item.D10_CLOSE_ADJCHRATE),
  }
}

/** 席位一行。机构专用：营业部代码是 "0"，或者名字就叫机构专用。 */
export function seatRow(
  date: string,
  symbol: string,
  side: 'buy' | 'sell',
  index: number,
  item: Record<string, unknown>,
): DatasetRow {
  // 席位行带上榜日的话也核对，对不上就是上游拿别的日子顶上。
  if (item.TRADE_DATE !== undefined && dcDate(item.TRADE_DATE) !== date)
    throw new UpstreamError(
      `东方财富龙虎榜席位回了 ${dcDate(item.TRADE_DATE)} 的行，请求的是 ${date}，不拿别的日子冒充`,
      'format_changed',
    )
  const seat = text(item.OPERATEDEPT_NAME) ?? ''
  const code = plain(item.OPERATEDEPT_CODE)
  const institution = code === '0' || seat === INSTITUTION_NAME
  const kind = seatKindOf(seat, institution)
  return {
    symbol,
    side,
    rank: num(item.RANK) ?? index + 1,
    seat,
    seatShort: seatShortOf(seat, kind),
    seatCode: code === '' ? null : code,
    institution,
    // 列名两套：stock-sdk 用的 *_REAL / *_RATIO_TOTAL，调研笔记（akshare）里的 BUY / SELL / NET / TOTAL_BUYRIO。
    // 2026-12-05 实测真实上游（300366 在 2026-12-04 的买入榜、卖出榜，columns=ALL）只回 BUY / SELL / NET / TOTAL_BUYRIO / TOTAL_SELLRIO，
    // 而且 TOTAL_BUYRIO 是小数（买入 7676 万、成交 36.19 亿，给的是 0.0212），要乘 100 才是「2.12 表示 2.12%」。
    buyAmount: pick(item, 'BUY_AMT_REAL', 'BUY_AMT', 'BUY'),
    buyRatio: pick(item, 'BUY_RATIO_TOTAL', 'BUY_AMT_RATIO') ?? percentOf(item.TOTAL_BUYRIO),
    sellAmount: pick(item, 'SELL_AMT_REAL', 'SELL_AMT', 'SELL'),
    sellRatio: pick(item, 'SELL_RATIO_TOTAL', 'SELL_AMT_RATIO') ?? percentOf(item.TOTAL_SELLRIO),
    netAmount: pick(item, 'NET_AMT', 'NET'),
    reason: text(item.EXPLANATION) ?? text(item.EXPLAIN),
    kind,
    // 近三月买入上榜次数与上榜后 3 天上涨概率（口径见 wire/cn/dragon-tiger.ts）：2026-12-05 实测买入榜、卖出榜都有这两列。
    buyTimes3m: num(item.TOTAL_BUYER_SALESTIMES_3DAY),
    riseRate3d: num(item.RISE_PROBABILITY_3DAY),
  }
}

/**
 * 营业部上榜明细一行（RPT_OPERATEDEPT_TRADE_DETAILSNEW，列名照 2026-12-05 实测：ACT_BUY / ACT_SELL / NET_AMT / CHANGE_RATE / EXPLANATION）。
 * 目录外的证券（B 股、可转债）认不出代码，回 null，由调用方跳过。
 */
export function seatTradeRow(item: Record<string, unknown>): DatasetRow | null {
  const symbol = stockRef(typeof item.SECURITY_CODE === 'string' ? item.SECURITY_CODE : '')
  if (!symbol) return null
  return {
    date: dcDate(item.TRADE_DATE),
    symbol,
    name: text(item.SECURITY_NAME_ABBR) ?? '',
    reason: text(item.EXPLANATION) ?? text(item.EXPLAIN),
    changePercent: num(item.CHANGE_RATE),
    buyAmount: pick(item, 'ACT_BUY', 'BUY'),
    sellAmount: pick(item, 'ACT_SELL', 'SELL'),
    netAmount: pick(item, 'NET_AMT', 'NET'),
    seat: text(item.OPERATEDEPT_NAME) ?? '',
    seatCode: plain(item.OPERATEDEPT_CODE) || null,
  }
}

/** 往前数 days 个自然日的日子（YYYY-MM-DD，按日历算，不管交易日）。 */
const daysBefore = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)

/**
 * 上游没给名次时（2026-12-05 实测席位报表没有 RANK 列）自己排：同一只票、同一边、同一条上榜原因里按那一边的金额从大到小，从 1 数起。
 * 原来按整张响应的次序数，一只票几条上榜原因时名次会数到 6 以后（#2663）。一组里上游给过 RANK 的整组不动。
 */
export function rankSeats(rows: readonly DatasetRow[], raw: readonly Record<string, unknown>[]): DatasetRow[] {
  const groups = new Map<string, number[]>()
  rows.forEach((row, at) => {
    const key = [row.symbol, row.side, row.reason].join('|')
    const list = groups.get(key)
    if (list) list.push(at)
    else groups.set(key, [at])
  })
  const out = rows.map((row) => ({ ...row }))
  for (const list of groups.values()) {
    // 这一组里上游给过名次：照旧（有名次的用名次，没有的按次序数），不混着排。
    if (list.some((at) => num(raw[at]?.RANK) !== null)) continue
    const amount = (at: number) => {
      const value = out[at]![out[at]!.side === 'sell' ? 'sellAmount' : 'buyAmount']
      return typeof value === 'number' ? value : -Infinity
    }
    // 同额保持上游的次序（sort 是稳定的）。
    list.sort((a, b) => amount(b) - amount(a)).forEach((at, rank) => (out[at]!.rank = rank + 1))
  }
  return out
}

export type DragonTigerOptions = {
  url?: string
  now?: () => number
  archive?: Archive
  /** 某个交易日的涨停池（cn.limitUp）与涨停原因（cn.limitUpReasons）：上榜个股的封板、连板、题材从它们来；不给或取不到，那三列是 null。 */
  limitUp?: (date: string) => Promise<DatasetTable>
  reasons?: (date: string) => Promise<DatasetTable>
}

export function createDragonTiger(provider: Provider, options: DragonTigerOptions = {}) {
  const base = options.url ?? EASTMONEY_DATACENTER_URL
  const now = options.now ?? Date.now
  const archive = options.archive ?? createArchive({ now })

  /** 一张报表翻完所有页（请求口本来就串行）。 */
  async function report(
    name: string,
    query: Record<string, string>,
    pageSize: number,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = []
    for (let page = 1; page <= MAX_PAGES; page++) {
      const params = new URLSearchParams({
        reportName: name,
        columns: query.columns ?? 'ALL',
        pageSize: String(pageSize),
        pageNumber: String(page),
        source: 'WEB',
        client: 'WEB',
        ...query,
      })
      const result = await provider.request(
        `${base}?${params.toString()}`,
        (body) => parseDatacenter(name, decodeJson(body)),
        {
          signal,
          headers: { Referer: 'https://data.eastmoney.com/stock/tradedetail.html' },
        },
      )
      rows.push(...result.rows)
      if (page >= result.pages) return rows
    }
    throw new UpstreamError(`东方财富龙虎榜 ${name} 超过 ${MAX_PAGES} 页还没翻完，接口可能变了`, 'format_changed')
  }

  /** 空表在当天傍晚之前不算数：龙虎榜还没出。 */
  function notPublished(date: string): boolean {
    const at = now()
    const local = new Date(at + BEIJING)
    return date === beijingDate(at) && local.getUTCHours() * 60 + local.getUTCMinutes() < PUBLISHED_AFTER
  }

  async function loadDaily(date: string, signal?: AbortSignal): Promise<DatasetTable> {
    const at = now()
    const raw = await report(
      'RPT_DAILYBILLBOARD_DETAILSNEW',
      {
        columns: DAILY_COLUMNS,
        sortColumns: 'SECURITY_CODE,TRADE_DATE',
        sortTypes: '1,-1',
        filter: `(TRADE_DATE<='${date}')(TRADE_DATE>='${date}')`,
      },
      5000,
      signal,
    )
    if (raw.length === 0 && notPublished(date))
      throw new PoolUnavailableError('not_ready', `${date} 的龙虎榜还没公布（北京时间 18:00 前不当成没人上榜）`)
    const asOf = Math.min(at, closeOf(date))
    // 日榜里也有目录外的证券（B 股、可转债、基金，pools.ts 的 outsideDirectory）：跳过并写在来源里，不让它把整张榜判成格式不对。
    const codeOf = (item: Record<string, unknown>) => (typeof item.SECURITY_CODE === 'string' ? item.SECURITY_CODE : '')
    const outside = raw.filter((item) => outsideDirectory(codeOf(item))).map(codeOf)
    const incomplete = outsideNote(outside)
    return {
      dataset: CN_DRAGON_TIGER.id,
      asOf,
      availableAt: at,
      source: { provider: 'eastmoney', fallback: false, ...(incomplete ? { incomplete } : {}) },
      rows: raw.filter((item) => !outsideDirectory(codeOf(item))).map((item) => dailyRow(date, item)),
    }
  }

  async function loadSeats(date: string, symbol: string, signal?: AbortSignal): Promise<DatasetTable> {
    const at = now()
    const code = symbol.slice(0, 6)
    const filter = `(SECURITY_CODE="${code}")(TRADE_DATE='${date}')`
    const buy = await report(
      'RPT_BILLBOARD_DAILYDETAILSBUY',
      { sortColumns: 'BUY_AMT_REAL', sortTypes: '-1', filter },
      100,
      signal,
    )
    const sell = await report(
      'RPT_BILLBOARD_DAILYDETAILSSELL',
      { sortColumns: 'SELL_AMT_REAL', sortTypes: '-1', filter },
      100,
      signal,
    )
    if (buy.length + sell.length === 0 && notPublished(date))
      throw new PoolUnavailableError('not_ready', `${date} 的龙虎榜还没公布（北京时间 18:00 前不当成没人上榜）`)
    const asOf = Math.min(at, closeOf(date))
    return {
      dataset: CN_DRAGON_TIGER_SEATS.id,
      asOf,
      availableAt: at,
      source: { provider: 'eastmoney', fallback: false },
      rows: rankSeats(
        [
          ...buy.map((item, index) => seatRow(date, symbol, 'buy', index, item)),
          ...sell.map((item, index) => seatRow(date, symbol, 'sell', index, item)),
        ],
        [...buy, ...sell],
      ),
    }
  }

  /** 某个交易日全部上榜票的席位：买入榜、卖出榜各一次（不带代码），按票分组、排好名次。目录外的证券（B 股等）跳过。 */
  async function loadDaySeats(date: string, signal?: AbortSignal): Promise<Map<string, DatasetRow[]>> {
    const filter = `(TRADE_DATE='${date}')`
    const sorted = { sortColumns: 'SECURITY_CODE', sortTypes: '1', filter }
    const buy = await report('RPT_BILLBOARD_DAILYDETAILSBUY', sorted, 5000, signal)
    const sell = await report('RPT_BILLBOARD_DAILYDETAILSSELL', sorted, 5000, signal)
    const raw: Record<string, unknown>[] = []
    const rows: DatasetRow[] = []
    for (const [side, list] of [
      ['buy', buy],
      ['sell', sell],
    ] as const)
      list.forEach((item, index) => {
        const symbol = stockRef(typeof item.SECURITY_CODE === 'string' ? item.SECURITY_CODE : '')
        if (!symbol) return
        raw.push(item)
        rows.push(seatRow(date, symbol, side, index, item))
      })
    const bySymbol = new Map<string, DatasetRow[]>()
    for (const row of rankSeats(rows, raw)) {
      const symbol = String(row.symbol)
      const list = bySymbol.get(symbol)
      if (list) list.push(row)
      else bySymbol.set(symbol, [row])
    }
    return bySymbol
  }

  /**
   * 存档里的日榜：上榜后 1 / 2 / 5 / 10 日涨幅是事后才有的值，存档不冻结取数那一刻的半截值，这四列存成 null（存档是上榜日口径）。
   */
  const archived = (table: DatasetTable): DatasetTable => ({
    ...table,
    rows: table.rows.map((row) => ({ ...row, change1d: null, change2d: null, change5d: null, change10d: null })),
  })

  return {
    /**
     * 某个交易日（不写是北京时间今天）的龙虎榜日榜。参数已由调用方核对过。
     * 当天 18:00 前不走存档：沪深的行陆续补齐，15:05 之后存档会把半张表永久冻住；空表仍是 not_ready，有行就照返回、不存。
     */
    async query(requested: string | undefined, signal?: AbortSignal): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      if (notPublished(date)) return loadDaily(date, signal)
      return archive.through(CN_DRAGON_TIGER.id, date, async () => archived(await loadDaily(date, signal)))
    },
    /** 每日存档任务用：当天 18:00 前直接 not_ready（任务 30 分钟后重试），不取、不存。 */
    async archiveDaily(date: string): Promise<DatasetTable> {
      if (notPublished(date))
        throw new PoolUnavailableError('not_ready', `${date} 的龙虎榜还没公布（北京时间 18:00 前不存档）`)
      return archive.through(CN_DRAGON_TIGER.id, date, async () => archived(await loadDaily(date)))
    },
    /**
     * 全日席位（#2463）：日榜上全部票的席位。席位报表只按上榜日过滤、不带代码就能一次取到全天（2026-12-05 实测：12-04 买入榜 435 行、76 只票，
     * 一页 5000 行放得下），买入榜、卖出榜各取一次再按票拼（#2663；原来逐只取，一天几十只要串行请求几十次）。取完进存档，同一天只取一次。
     * 当天 18:00 前不取不存（同日榜）。日榜上有、席位里没有的票：别的票照出，来源的 incomplete 写缺哪几只；这种半张表不进存档，下一次重取。
     */
    async day(requested: string | undefined, signal?: AbortSignal): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      const load = async (): Promise<{ table: DatasetTable; complete: boolean }> => {
        const daily = await (notPublished(date) ? loadDaily(date, signal) : this.query(date, signal))
        const seats = await loadDaySeats(date, signal)
        const lost = firstRows(daily.rows)
          .map((stock) => String(stock.symbol))
          .filter((symbol) => !seats.has(symbol))
        // 日榜有票、席位一只都没有：整张表没有可看的，把原因抛出去（多半是上游没出齐或不通），不回一张空表。
        if (lost.length > 0 && seats.size === 0)
          throw new UpstreamError(`东方财富龙虎榜席位一只都没取到（${lost.length} 只）`, 'error')
        const at = now()
        return {
          complete: lost.length === 0,
          table: {
            dataset: CN_DRAGON_TIGER_DAY.id,
            asOf: Math.min(at, closeOf(date)),
            availableAt: at,
            source: {
              provider: 'eastmoney',
              fallback: false,
              ...(lost.length > 0
                ? { incomplete: `Seats missing for ${lost.length} listed stocks: ${lost.join(', ')}` }
                : {}),
            },
            rows: dragonTigerDayRows(daily.rows, seats),
          },
        }
      }
      if (notPublished(date)) return (await load()).table
      const stored = await archive.read(date, CN_DRAGON_TIGER_DAY.id)
      // #2663 之前存的表没有名次、战绩列：重取一次覆盖（现在一天只要两次请求）。
      if (stored && (stored.rows.length === 0 || 'buyRank' in stored.rows[0]!)) return stored
      const { table, complete } = await load()
      if (complete) await archive.write(date, CN_DRAGON_TIGER_DAY.id, table)
      return table
    },
    /** 上榜个股（#2463）：日榜 + 全日席位 + 当天的涨停池与涨停原因。后两张取不到时封板、连板、题材是 null，别的照出。 */
    async stocks(requested: string | undefined, signal?: AbortSignal): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      const daily = await this.query(date, signal)
      const day = await this.day(date, signal)
      const rowsOf = async (load?: (date: string) => Promise<DatasetTable>) => {
        try {
          return load ? (await load(date)).rows : undefined
        } catch {
          return undefined
        }
      }
      const pool = await rowsOf(options.limitUp)
      const reasons = await rowsOf(options.reasons)
      const at = now()
      return {
        dataset: CN_DRAGON_TIGER_STOCKS.id,
        asOf: Math.min(at, closeOf(date)),
        availableAt: at,
        source: day.source,
        rows: dragonTigerStockRows(daily.rows, day.rows, {
          streaks:
            pool && new Map(pool.map((row) => [String(row.symbol), typeof row.streak === 'number' ? row.streak : 1])),
          themes:
            reasons &&
            new Map(
              reasons.flatMap((row) => (typeof row.reasons === 'string' ? [[String(row.symbol), row.reasons]] : [])),
            ),
        }),
      }
    },
    /**
     * 席位透视（#2663）：一个营业部截至某个交易日近 SEAT_TRADES_DAYS 个自然日的上榜记录，新的在前。不写营业部是空表。
     * 同一天同一只票几条上榜原因、买卖数一样的只留第一条。没进存档：窗口随交易日变，取一次是一两页。
     */
    async seatTrades(
      requested: string | undefined,
      seat: string | undefined,
      signal?: AbortSignal,
    ): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      const at = now()
      const table = (rows: DatasetRow[], incomplete?: string | null): DatasetTable => ({
        dataset: CN_DRAGON_TIGER_SEAT_TRADES.id,
        asOf: Math.min(at, closeOf(date)),
        availableAt: at,
        source: { provider: 'eastmoney', fallback: false, ...(incomplete ? { incomplete } : {}) },
        rows,
      })
      if (!seat) return table([])
      const raw = await report(
        'RPT_OPERATEDEPT_TRADE_DETAILSNEW',
        {
          sortColumns: 'TRADE_DATE,SECURITY_CODE',
          sortTypes: '-1,1',
          filter: `(OPERATEDEPT_CODE="${seat}")(TRADE_DATE<='${date}')(TRADE_DATE>='${daysBefore(date, SEAT_TRADES_DAYS)}')`,
        },
        500,
        signal,
      )
      const seen = new Set<string>()
      const rows: DatasetRow[] = []
      const outside: string[] = []
      for (const item of raw) {
        const row = seatTradeRow(item)
        if (!row) {
          outside.push(plain(item.SECURITY_CODE))
          continue
        }
        const key = [row.date, row.symbol, row.buyAmount, row.sellAmount].join('|')
        if (seen.has(key)) continue
        seen.add(key)
        rows.push(row)
      }
      return table(rows, outsideNote(outside))
    },
    /** 一只票某个交易日的席位。symbol 是 600519.XSHG 这种写法，参数已核对过。 */
    async seats(requested: string | undefined, symbol: string, signal?: AbortSignal): Promise<DatasetTable> {
      const date = tradeDate(requested, now())
      if (stockRef(symbol.slice(0, 6)) !== symbol)
        throw new WireError('invalid_request', `参数不对：${symbol} 不是 A 股股票，龙虎榜只有 A 股`)
      return loadSeats(date, symbol, signal)
    },
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote, Trade } from '@katanaview/chart/datafeed'

// 历史逐笔在线上的列式编码（#347，协议版本 3）：`trades.get` 的 data 帧每块是一个 TradeColumns，不再是一笔一个对象。
// 对象式的每笔都带着 id / time / price / amount / side / before / after 这些键名，成交很密时一分钟就是几百 KB（#346 实测：
// 两天的模拟逐笔约 300 万笔，对象式的帧合计约 0.9 GB，列式约 0.32 GB）；列式把同一个字段连在一起，键名每块只写一次，时间写成相邻两笔的差，
// 后一笔的 before 等于前一笔的 after 时不再重复写（Datafeed 约定的撮合顺序，见图表包的 Trade 说明），解析也只是数字数组。
// 做法是通用的列式序列化（Parquet、Arrow 的列存同理），只是把它用在这条线上，没有抄任何一家的代码。
// 实时订阅（trades.subscribe）一次只有几笔，仍是对象数组。

/** 一块里最多放多少笔：列式一笔大约 40～100 字节，这个数让一块大致落在 CHUNK_BYTES 以内。 */
export const TRADE_COLUMN_ROWS = 2000

export type TradeColumns = {
  /** 每笔的成交 id。 */
  id: string[]
  /** 成交时间：第一笔是毫秒 epoch，后面每笔是跟前一笔的差。 */
  time: number[]
  price: number[]
  amount: number[]
  /** 每笔一个字符：b 买、s 卖、u 不明。 */
  side: string
  /**
   * 每笔一个数字字符，位标志：1 = 有 before，2 = 有 after，4 = before 与前一笔的 after 相同（不再写进 quote）。
   * 数据源不给盘口时整块都是 '0'。
   */
  quote: string
  /** 盘口的数字：按笔的顺序，要写的 before、after 各占四个：bid、bidSize、ask、askSize。 */
  book: number[]
}

const SIDE_CODE = { buy: 'b', sell: 's', unknown: 'u' } as const
const SIDE_NAME: Record<string, Trade['side']> = { b: 'buy', s: 'sell', u: 'unknown' }

const sameQuote = (a: Quote, b: Quote) =>
  a.bid === b.bid && a.bidSize === b.bidSize && a.ask === b.ask && a.askSize === b.askSize

/** 一批升序的逐笔（至少一笔）编成一块。 */
export function encodeTradeColumns(trades: readonly Trade[]): TradeColumns {
  const id: string[] = []
  const time: number[] = []
  const price: number[] = []
  const amount: number[] = []
  const book: number[] = []
  let side = ''
  let quote = ''
  let previous: Trade | undefined
  for (const trade of trades) {
    id.push(trade.id)
    time.push(previous ? trade.time - previous.time : trade.time)
    price.push(trade.price)
    amount.push(trade.amount)
    side += SIDE_CODE[trade.side]
    let flags = 0
    const { before, after } = trade
    if (before) {
      flags |= 1
      if (previous?.after && sameQuote(previous.after, before)) flags |= 4
      else book.push(before.bid, before.bidSize, before.ask, before.askSize)
    }
    if (after) {
      flags |= 2
      book.push(after.bid, after.bidSize, after.ask, after.askSize)
    }
    quote += flags
    previous = trade
  }
  return { id, time, price, amount, side, quote, book }
}

const isNumbers = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length === length && value.every((item) => typeof item === 'number')

/** 把一块还原成逐笔；形状不对（长度对不上、字符不认得）抛错，不猜。 */
export function decodeTradeColumns(value: unknown): Trade[] {
  const columns = value as Partial<TradeColumns> | null
  const count = Array.isArray(columns?.id) ? columns.id.length : -1
  if (
    !columns ||
    count < 0 ||
    !columns.id!.every((item) => typeof item === 'string') ||
    !isNumbers(columns.time, count) ||
    !isNumbers(columns.price, count) ||
    !isNumbers(columns.amount, count) ||
    typeof columns.side !== 'string' ||
    columns.side.length !== count ||
    typeof columns.quote !== 'string' ||
    columns.quote.length !== count ||
    !Array.isArray(columns.book)
  )
    throw new Error('逐笔的列式数据形状不对')
  const { id, time, price, amount, side, quote, book } = columns as TradeColumns
  const out: Trade[] = new Array<Trade>(count)
  let at = 0
  let clock = 0
  let previous: Trade | undefined
  const read = (): Quote => {
    if (at + 4 > book.length) throw new Error('逐笔的列式数据盘口不够')
    const next = { bid: book[at], bidSize: book[at + 1], ask: book[at + 2], askSize: book[at + 3] }
    at += 4
    return next
  }
  for (let i = 0; i < count; i++) {
    clock += time[i]
    const name = SIDE_NAME[side[i]]
    const flags = quote.charCodeAt(i) - 48
    if (!name || !(flags >= 0 && flags <= 7)) throw new Error('逐笔的列式数据字符不认得')
    const trade: Trade = { id: id[i], time: clock, price: price[i], amount: amount[i], side: name }
    if (flags & 1) {
      if (flags & 4) {
        if (!previous?.after) throw new Error('逐笔的列式数据 before 没有可沿用的 after')
        trade.before = previous.after
      } else trade.before = read()
    }
    if (flags & 2) trade.after = read()
    out[i] = trade
    previous = trade
  }
  if (at !== book.length) throw new Error('逐笔的列式数据盘口数对不上')
  return out
}

/** 一批逐笔切成若干块（每块最多 TRADE_COLUMN_ROWS 笔）。 */
export function* tradeColumnChunks(trades: readonly Trade[]): Generator<TradeColumns> {
  for (let from = 0; from < trades.length; from += TRADE_COLUMN_ROWS)
    yield encodeTradeColumns(trades.slice(from, from + TRADE_COLUMN_ROWS))
}

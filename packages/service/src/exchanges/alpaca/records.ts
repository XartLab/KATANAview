// SPDX-License-Identifier: AGPL-3.0-only
// Alpaca 的消息换成数据接口标准 v1 的记录（决策记录 0044，照 DBN）：成交 → trades，报价 → mbp-1，K 线 → ohlcv-1m / 1h / 1d。
// 时间是纳秒（RFC-3339 的字符串直接按位拆，不经过浮点毫秒，成交与报价带到纳秒的小数位不丢），价格与数量是 1e-9 刻度的定点 bigint。
// 对 DBN 的取舍：
// - 成交没有主动方（Alpaca 的成交不带），side 是 N；成交编号放扩展字段 x_trade_id（Alpaca 的 i，同一个交易所的编号，不同交易所可能重号，
//   所以去重要连交易所一起看：这一版只在 id 里拼上交易所代码）。
// - 报价是各场所合并（SIP）或 IEX 一家的最优买卖价，没有「新增 / 撤销」之分，写成 mbp-1 的 action N（不影响盘口、只记录这一刻的买一卖一）加 TOB 与 LAST 标记；
//   买价或卖价是 0（没有这一边的报价，REST 文档：0 表示没有）写成未定义价与 0 量。买价不低于卖价（锁定或交叉的报价，市场里会短暂出现）原样写，加 MAYBE_BAD_BOOK 标记。
//   量照文档写的是股数（REST 文档，2025-11-03 以前是整手；流文档只写 round lots，待核对）。
// - 收到时间：流里的消息用我们这一侧收到的时刻；REST 取来的历史没有收到时间，写 ts_recv = ts_event 并带 BAD_TS_RECV（决策记录 0044 的规矩）。
//   收到的时刻比事件还早（两边时钟不齐）同样按没有收到时间写。
// - ohlcv-1d 是 UTC 日（同 DBN）：美股日线的 ts_event 取交易日（美东日期）的 UTC 零点，同 A 股日线的约定；图表用的柱（Datafeed 的 Bar）另走，开盘时间照 Alpaca 给的。

import { barToOhlcv } from '@katanaview/market/bars-standard'
import type { Bar } from '@katanaview/market/datafeed'
import { FLAGS, RTYPE, type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'
import { UNDEF_PRICE, toFixed } from '@katanaview/market/wire/standard/fixed'

const RFC3339 = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/

/** RFC-3339 时间（Alpaca 的 t，到纳秒）换成自纪元起的纳秒；格式不对返回 null。 */
export function parseNs(value: unknown): bigint | null {
  if (typeof value !== 'string') return null
  const match = RFC3339.exec(value)
  if (!match) return null
  const [, year, month, day, hour, minute, second, fraction = '', zone] = match
  const seconds = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
  if (!Number.isFinite(seconds)) return null
  const offset =
    zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6))) * 60_000
  return BigInt(seconds - offset) * 1_000_000n + BigInt(fraction.padEnd(9, '0'))
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export type Stamp = {
  /** 收到这条消息的时刻（纳秒）；REST 取来的不给。 */
  recv?: bigint
}

/** ts_recv 与标记：有收到时间且不早于事件才用它，否则写成事件时间并带 BAD_TS_RECV。 */
function received(event: bigint, recv: bigint | undefined): { ts_recv: bigint; flags: number } {
  return recv !== undefined && recv >= event
    ? { ts_recv: recv, flags: 0 }
    : { ts_recv: event, flags: FLAGS.BAD_TS_RECV }
}

export type AlpacaTrade = { i?: unknown; x?: unknown; p?: unknown; s?: unknown; t?: unknown }
export type AlpacaQuote = { ap?: unknown; as?: unknown; bp?: unknown; bs?: unknown; t?: unknown }
export type AlpacaBar = { t?: unknown; o?: unknown; h?: unknown; l?: unknown; c?: unknown; v?: unknown }

/** 一笔成交；字段不全、价或量不是正数的返回 null。 */
export function tradeRecord(raw: AlpacaTrade, instrument: string, stamp: Stamp = {}): RecordOf<'trades'> | null {
  const event = parseNs(raw.t)
  const price = num(raw.p)
  const size = num(raw.s)
  if (event === null || price === null || size === null || price <= 0 || size <= 0) return null
  const id = typeof raw.i === 'number' || typeof raw.i === 'string' ? String(raw.i) : null
  const exchange = typeof raw.x === 'string' && raw.x !== '' ? raw.x : null
  return {
    hd: { rtype: RTYPE.trades, ts_event: event, instrument },
    price: toFixed(price),
    size: toFixed(size),
    action: 'T',
    side: 'N',
    ...received(event, stamp.recv),
    depth: 0,
    sequence: 0,
    ...(id !== null ? { x_trade_id: exchange ? `${exchange}:${id}` : id } : {}),
  }
}

/** 一条报价；字段不全、价是负数的返回 null。0 价是「这一边没有报价」。 */
export function quoteRecord(raw: AlpacaQuote, instrument: string, stamp: Stamp = {}): RecordOf<'mbp-1'> | null {
  const event = parseNs(raw.t)
  const bid = num(raw.bp)
  const ask = num(raw.ap)
  const bidSize = num(raw.bs)
  const askSize = num(raw.as)
  if (event === null || bid === null || ask === null || bidSize === null || askSize === null) return null
  if (bid < 0 || ask < 0 || bidSize < 0 || askSize < 0) return null
  const hasBid = bid > 0 && bidSize > 0
  const hasAsk = ask > 0 && askSize > 0
  const { ts_recv, flags } = received(event, stamp.recv)
  return {
    hd: { rtype: RTYPE['mbp-1'], ts_event: event, instrument },
    price: UNDEF_PRICE,
    size: 0n,
    action: 'N',
    side: 'N',
    flags: flags | FLAGS.LAST | FLAGS.TOB | (hasBid && hasAsk && bid >= ask ? FLAGS.MAYBE_BAD_BOOK : 0),
    depth: 0,
    ts_recv,
    sequence: 0,
    levels: [
      {
        bid_px: hasBid ? toFixed(bid) : UNDEF_PRICE,
        ask_px: hasAsk ? toFixed(ask) : UNDEF_PRICE,
        bid_sz: hasBid ? toFixed(bidSize) : 0n,
        ask_sz: hasAsk ? toFixed(askSize) : 0n,
        bid_ct: 0,
        ask_ct: 0,
      },
    ],
  }
}

/** 美东日期（YYYY-MM-DD）：日线的 t 是美东午夜（冬令时 05:00Z、夏令时 04:00Z），换成日期。 */
const ET_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })

/**
 * 一根 K 线换成标准的 ohlcv 记录。1 分钟与 1 小时的 ts_event 就是 Alpaca 的 t；日线取美东日期的 UTC 零点（见文件头）。
 * 价格或量不对、时间没对齐周期的返回 null（Alpaca 的小时线是否整点对齐没有核对，不对齐的丢掉，不硬塞）。
 */
export function barRecord(
  raw: AlpacaBar,
  schema: OhlcvSchemaName,
  instrument: string,
): RecordOf<OhlcvSchemaName> | null {
  const bar = barOf(raw)
  if (!bar) return null
  const time = schema === 'ohlcv-1d' ? Date.parse(`${ET_DATE.format(bar.time)}T00:00:00Z`) : bar.time
  try {
    return barToOhlcv(schema, instrument, { ...bar, time })
  } catch {
    return null
  }
}

/** Alpaca 的一根 K 线（REST 与流的 b / d 同形）换成图表的 Bar：时间照 Alpaca 给的（日线是美东午夜）。 */
export function barOf(raw: AlpacaBar): Bar | null {
  const t = parseNs(raw.t)
  const open = num(raw.o)
  const high = num(raw.h)
  const low = num(raw.l)
  const close = num(raw.c)
  const volume = num(raw.v)
  if (t === null || open === null || high === null || low === null || close === null || volume === null) return null
  if (open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume < 0) return null
  // 最高不低于开收、最低不高于开收：自相矛盾的不画（上游出错时宁可少一根）
  if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) return null
  return { time: Number(t / 1_000_000n), open, high, low, close, volume }
}

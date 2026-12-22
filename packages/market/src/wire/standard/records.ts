// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { INT64_MAX, INT64_MIN, UINT32_MAX, UINT64_MAX } from './fixed.ts'
import { instrumentIdSchema, venueCodeSchema } from './venue.ts'

// 数据接口标准 v1 的记录定义（决策记录 0044）：每个 schema 一种记录，字段名、含义、枚举值照 DBN 规范
// （databento/dbn，Apache-2.0，2026-11-06 读自 rust/dbn/src/record.rs、enums.rs、flags.rs、lib.rs；官方文档 databento.com 的 schemas 页面这次没读，待核对）。
// 只照规范，没有搬代码。偏离 DBN 的地方（线上编码、数量刻度、`instrument` 代替 publisher_id 与 instrument_id、省略的字段、扩展字段）
// 全在决策记录 0044 的「偏离 DBN」一节，这里每处也写了一句。
//
// 线上（JSON）与内存是两种形状，zod 的 codec 在两者之间转：
// - 线上：64 位整数（价格、时间、数量）写成十进制字符串（JS 的 number 装不下，DBN 自己的 JSON 输出也是字符串），其余整数是 number，
//   单字符枚举（action、side……）是一个字符的字符串。
// - 内存：价格、时间、数量是 bigint。`schema.parse(线上形状)` 得到内存形状，`z.encode(schema, 内存形状)` 得到线上形状；
//   导出的 JSON Schema（json-schema.ts）描述线上形状。
// 带 x_ 前缀的字段是我们的扩展（DBN 没有），DBN 的解码器不认；记录里的其余字段与 DBN 同名同义。

// ---------- 基本类型 ----------

const decimal = (pattern: RegExp, description: string) => z.string().regex(pattern).describe(description)

/** i64 的线上形状。 */
const INT64_WIRE = decimal(/^-?\d{1,19}$/, 'Decimal string of a signed 64-bit integer.')
/** 无上限非负整数的线上形状（数量不设上限，理由见决策记录 0044）。 */
const UNSIGNED_WIRE = decimal(/^\d{1,40}$/, 'Decimal string of a non-negative integer.')
/** u64 的线上形状。 */
const UINT64_WIRE = decimal(/^\d{1,20}$/, 'Decimal string of an unsigned 64-bit integer.')

const codec = (wire: z.ZodString, out: z.ZodBigInt, description: string) =>
  z.codec(wire, out, { decode: (text) => BigInt(text), encode: (value) => value.toString() }).describe(description)

const SCALE_NOTE = 'Fixed-point integer, 1 unit = 1e-9.'

/** 价格（定点，1e-9，i64），必须有值；价差合约可以为负，所以不限正负。 */
export const priceSchema = codec(
  INT64_WIRE,
  z.bigint().gte(INT64_MIN).lt(INT64_MAX),
  `Price. ${SCALE_NOTE} i64::MAX is reserved for "undefined" and not allowed here.`,
)
/** 价格，可以是「未定义」（i64::MAX，DBN 的 UNDEF_PRICE）：盘口空档、没有的涨跌停价。 */
export const priceOrUndefSchema = codec(
  INT64_WIRE,
  z.bigint().gte(INT64_MIN).lte(INT64_MAX),
  `Price or undefined. ${SCALE_NOTE} i64::MAX (9223372036854775807) means undefined.`,
)
/** 非负的定点数（每股红利、送转比例）。 */
export const nonNegativeFixedSchema = codec(
  INT64_WIRE,
  z.bigint().gte(0n).lt(INT64_MAX),
  `Non-negative ratio or amount. ${SCALE_NOTE}`,
)
/** 正的定点数（复权因子、前收盘价）。 */
export const positiveFixedSchema = codec(INT64_WIRE, z.bigint().gt(0n).lt(INT64_MAX), `Positive value. ${SCALE_NOTE}`)
/**
 * 数量（成交量、委托量、盘口量）：非负，定点 1e-9，**不设上限**。DBN 的数量是 u32 / u64 的整数（股、张），装不下加密货币的小数，
 * 也装不下 1e-9 刻度的整股，所以我们换了刻度、放开了上限（决策记录 0044）。
 */
export const quantitySchema = codec(
  UNSIGNED_WIRE,
  z.bigint().gte(0n),
  `Quantity (volume, size). ${SCALE_NOTE} Not limited to u64.`,
)
/** 时间：自 UNIX 纪元起的纳秒（u64），必须有值。 */
export const timestampSchema = codec(
  UINT64_WIRE,
  z.bigint().gte(0n).lt(UINT64_MAX),
  'Nanoseconds since the UNIX epoch. u64::MAX is reserved for "undefined" and not allowed here.',
)
/** 时间，可以是「未定义」（u64::MAX，DBN 的 UNDEF_TIMESTAMP）。 */
export const timestampOrUndefSchema = codec(
  UINT64_WIRE,
  z.bigint().gte(0n).lte(UINT64_MAX),
  'Nanoseconds since the UNIX epoch, or u64::MAX (18446744073709551615) for undefined.',
)
/** 统计量（i64，哨兵 i64::MAX）。 */
const statQuantitySchema = codec(
  INT64_WIRE,
  z.bigint().gte(INT64_MIN).lte(INT64_MAX),
  'Statistic value that is not a price. i64::MAX means undefined.',
)
const unsigned64Schema = codec(UINT64_WIRE, z.bigint().gte(0n).lte(UINT64_MAX), 'Unsigned 64-bit integer.')

const u8 = z.number().int().min(0).max(255)
const u16 = z.number().int().min(0).max(65535)
const u32 = z.number().int().min(0).max(UINT32_MAX)
const i32 = z
  .number()
  .int()
  .min(-(2 ** 31))
  .max(2 ** 31 - 1)

// ---------- 枚举与常量（值照 DBN 的 enums.rs、flags.rs） ----------

/** DBN 的 rtype 数值（enums.rs，2026-11-06 读）；扩展 schema 用 0xE0 起（DBN 没占用，待核对 DBN 以后是否占用）。 */
export const RTYPE = {
  trades: 0x00,
  'mbp-1': 0x01,
  'mbp-10': 0x0a,
  status: 0x12,
  definition: 0x13,
  statistics: 0x18,
  'ohlcv-1s': 0x20,
  'ohlcv-1m': 0x21,
  'ohlcv-1h': 0x22,
  'ohlcv-1d': 0x23,
  mbo: 0xa0,
  'cn-adjust-factor': 0xe0,
  'cn-corporate-action': 0xe1,
  'x-liquidation': 0xe2,
  'x-book-delta': 0xe3,
} as const

/** flags 各位（flags.rs）。 */
export const FLAGS = {
  LAST: 1 << 7,
  TOB: 1 << 6,
  SNAPSHOT: 1 << 5,
  MBP: 1 << 4,
  BAD_TS_RECV: 1 << 3,
  MAYBE_BAD_BOOK: 1 << 2,
  PUBLISHER_SPECIFIC: 1 << 1,
} as const

/** action：A 新增、C 撤销（部分或全部）、M 修改、T 成交、F 成交（不影响盘口）、R 清空盘口、N 无。 */
export const ACTIONS = ['A', 'C', 'M', 'T', 'F', 'R', 'N'] as const
/** side：A 卖单（成交里是卖方主动）、B 买单（买方主动）、N 没有。 */
export const SIDES = ['A', 'B', 'N'] as const
const actionSchema = z.enum(ACTIONS)
const sideSchema = z.enum(SIDES)
const flagsSchema = u8.describe(
  'Bit field, see FLAGS (bit 7 LAST, 6 TOB, 5 SNAPSHOT, 4 MBP, 3 BAD_TS_RECV, 2 MAYBE_BAD_BOOK).',
)

/** 统计类型（enums.rs 的 StatType，2026-11-06 读）与我们的扩展（32769 起，DBN 的 10001、10002 是场所自定义，别处不占用）。 */
export const STAT_TYPES = {
  OPENING_PRICE: 1,
  INDICATIVE_OPENING_PRICE: 2,
  SETTLEMENT_PRICE: 3,
  TRADING_SESSION_LOW_PRICE: 4,
  TRADING_SESSION_HIGH_PRICE: 5,
  CLEARED_VOLUME: 6,
  LOWEST_OFFER: 7,
  HIGHEST_BID: 8,
  OPEN_INTEREST: 9,
  FIXING_PRICE: 10,
  CLOSE_PRICE: 11,
  NET_CHANGE: 12,
  VWAP: 13,
  VOLATILITY: 14,
  DELTA: 15,
  UNCROSSING_PRICE: 16,
  UPPER_PRICE_LIMIT: 17,
  LOWER_PRICE_LIMIT: 18,
  BLOCK_VOLUME: 19,
  INDICATIVE_CLOSE_PRICE: 20,
  VENUE_SPECIFIC_VOLUME_1: 10001,
  VENUE_SPECIFIC_PRICE_1: 10002,
  /** 扩展：资金费率（每期的比例，定点：0.0001 即 0.01%），放在 price。 */
  X_FUNDING_RATE: 32769,
  /** 扩展：标记价，放在 price。 */
  X_MARK_PRICE: 32770,
  /** 扩展：交易所口径的前收盘价（除权除息日是除权参考价、新股首日是发行价），ts_ref 是交易日，放在 price；涨跌停价以它为基准。 */
  X_PREV_CLOSE: 32771,
} as const

/** 价格类的统计（读 price）与数量类的统计（读 quantity），其余（场所自定义）两者之一有值即可。 */
export const PRICE_STAT_TYPES: ReadonlySet<number> = new Set([
  STAT_TYPES.OPENING_PRICE,
  STAT_TYPES.INDICATIVE_OPENING_PRICE,
  STAT_TYPES.SETTLEMENT_PRICE,
  STAT_TYPES.TRADING_SESSION_LOW_PRICE,
  STAT_TYPES.TRADING_SESSION_HIGH_PRICE,
  STAT_TYPES.LOWEST_OFFER,
  STAT_TYPES.HIGHEST_BID,
  STAT_TYPES.FIXING_PRICE,
  STAT_TYPES.CLOSE_PRICE,
  STAT_TYPES.NET_CHANGE,
  STAT_TYPES.VWAP,
  STAT_TYPES.UNCROSSING_PRICE,
  STAT_TYPES.UPPER_PRICE_LIMIT,
  STAT_TYPES.LOWER_PRICE_LIMIT,
  STAT_TYPES.INDICATIVE_CLOSE_PRICE,
  STAT_TYPES.X_FUNDING_RATE,
  STAT_TYPES.X_MARK_PRICE,
  STAT_TYPES.X_PREV_CLOSE,
])
export const QUANTITY_STAT_TYPES: ReadonlySet<number> = new Set([
  STAT_TYPES.CLEARED_VOLUME,
  STAT_TYPES.OPEN_INTEREST,
  STAT_TYPES.BLOCK_VOLUME,
])
const KNOWN_STAT_TYPES: ReadonlySet<number> = new Set(Object.values(STAT_TYPES))
export const isKnownStatType = (type: number): boolean => KNOWN_STAT_TYPES.has(type)

/** 交易状态（enums.rs 的 StatusAction，2026-11-06 读）。 */
export const STATUS_ACTIONS = {
  NONE: 0,
  PRE_OPEN: 1,
  PRE_CROSS: 2,
  QUOTING: 3,
  CROSS: 4,
  ROTATION: 5,
  NEW_PRICE_INDICATION: 6,
  TRADING: 7,
  HALT: 8,
  PAUSE: 9,
  SUSPEND: 10,
  PRE_CLOSE: 11,
  CLOSE: 12,
  POST_CLOSE: 13,
  SSR_CHANGE: 14,
  NOT_AVAILABLE_FOR_TRADING: 15,
} as const

const triState = z.enum(['Y', 'N', '~']).describe('Y, N, or ~ for unknown.')

/** 品种类别（DBN InstrumentClass 的字符）。加密现货没有对应的类，暂记 X（外汇现货，最接近）；永续记 F 且没有到期日。 */
export const INSTRUMENT_CLASSES = ['B', 'C', 'F', 'I', 'K', 'M', 'P', 'S', 'T', 'X', 'Y'] as const

// ---------- 记录 ----------

const header = <R extends number>(rtype: R, eventNote: string) =>
  z
    .object({
      rtype: z.literal(rtype),
      ts_event: timestampSchema.describe(eventNote),
      instrument: instrumentIdSchema.describe(
        'Instrument id, "SYMBOL.VENUE". Replaces DBN publisher_id and instrument_id.',
      ),
    })
    .strict()

const BAR_NOTE =
  'Start of the bar (inclusive), nanoseconds since the UNIX epoch, aligned to the interval in UTC. ' +
  'ohlcv-1d is the UTC calendar day, as in DBN.'
const EVENT_NOTE = 'Time the event happened at the matching engine, nanoseconds since the UNIX epoch.'

const ohlcv = <R extends number>(rtype: R) =>
  z
    .object({
      hd: header(rtype, BAR_NOTE),
      open: priceSchema,
      high: priceSchema,
      low: priceSchema,
      close: priceSchema,
      volume: quantitySchema,
      x_amount: quantitySchema
        .optional()
        .describe(
          'Extension: turnover in the quote currency (sum of price × size), 1e-9 fixed-point. ' +
            'Absent when the source does not have it. Not in DBN.',
        ),
      x_buy_volume: quantitySchema
        .optional()
        .describe(
          'Extension: taker buy volume (volume bought by the aggressor), same unit as volume, 1e-9 fixed-point. ' +
            'Invariant: 0 <= x_buy_volume <= volume. Absent when the source does not have it. Not in DBN.',
        ),
    })
    .strict()

export const ohlcv1sSchema = ohlcv(RTYPE['ohlcv-1s'])
export const ohlcv1mSchema = ohlcv(RTYPE['ohlcv-1m'])
export const ohlcv1hSchema = ohlcv(RTYPE['ohlcv-1h'])
export const ohlcv1dSchema = ohlcv(RTYPE['ohlcv-1d'])

const RECV_NOTE =
  'Time the record was received by the capture side, nanoseconds since the UNIX epoch. ' +
  'A source that cannot know it sets ts_recv = ts_event and the BAD_TS_RECV flag.'

/** 逐笔成交（DBN TradeMsg）。action 恒为 T；size 是成交量；side 是主动方。 */
export const tradeSchema = z
  .object({
    hd: header(RTYPE.trades, EVENT_NOTE),
    price: priceSchema,
    size: quantitySchema,
    action: z.literal('T'),
    side: sideSchema,
    flags: flagsSchema,
    depth: u8,
    ts_recv: timestampSchema.describe(RECV_NOTE),
    sequence: u32.describe('Venue sequence number; 0 when the source has none.'),
    x_trade_id: z.string().min(1).max(64).optional().describe('Extension: the venue trade id, for de-duplication.'),
  })
  .strict()

/** 一档（DBN BidAskPair）：价格与量，空档价格是 UNDEF_PRICE、量与笔数是 0；笔数没有来源时是 0。 */
export const bookLevelSchema = z
  .object({
    bid_px: priceOrUndefSchema,
    ask_px: priceOrUndefSchema,
    bid_sz: quantitySchema,
    ask_sz: quantitySchema,
    bid_ct: u32,
    ask_ct: u32,
  })
  .strict()

const mbp = <R extends number, N extends number>(rtype: R, depth: N) =>
  z
    .object({
      hd: header(rtype, EVENT_NOTE),
      price: priceOrUndefSchema.describe(
        'Price of the event (order or level). u64 undefined sentinel when none, such as action R.',
      ),
      size: quantitySchema.describe('Size of the event: the quantity added or removed at that price.'),
      action: actionSchema,
      side: sideSchema,
      flags: flagsSchema,
      depth: u8.describe('Book level where the event happened, 0 is the best price.'),
      ts_recv: timestampSchema.describe(RECV_NOTE),
      sequence: u32.describe('Venue sequence number; 0 when the source has none.'),
      levels: z
        .array(bookLevelSchema)
        .length(depth)
        .describe(`The best ${depth} level(s) after the event, best first.`),
    })
    .strict()

export const mbp1Schema = mbp(RTYPE['mbp-1'], 1)
export const mbp10Schema = mbp(RTYPE['mbp-10'], 10)

/** 逐笔委托（DBN MboMsg）。只定义，v1 没有源实现、一致性套件不测。 */
export const mboSchema = z
  .object({
    hd: header(RTYPE.mbo, EVENT_NOTE),
    order_id: unsigned64Schema,
    price: priceOrUndefSchema,
    size: quantitySchema,
    flags: flagsSchema,
    action: actionSchema,
    side: sideSchema,
    ts_recv: timestampSchema.describe(RECV_NOTE),
    sequence: u32,
  })
  .strict()

/**
 * 扩展：强平（永续合约的强制平仓成交）。DBN 没有强平。参照：Tardis.dev 归一化数据的 liquidation 与币安 forceOrder 流（2026-10-09 读自其文档）。
 * side 是强平单的方向：A 是卖单（多头被强平）、B 是买单（空头被强平）；没有 N。price 是强平价，size 是数量（基础币，同成交）。
 */
export const liquidationSchema = z
  .object({
    hd: header(RTYPE['x-liquidation'], EVENT_NOTE),
    price: priceSchema,
    size: quantitySchema,
    side: z
      .enum(['A', 'B'])
      .describe('Side of the liquidation order: A sell (a long was liquidated), B buy (a short).'),
    flags: flagsSchema,
    ts_recv: timestampSchema.describe(RECV_NOTE),
    x_trade_id: z.string().min(1).max(64).optional().describe('The venue id of the liquidation, for de-duplication.'),
  })
  .strict()

/**
 * 扩展：全深度盘口增量。照 NautilusTrader 的 OrderBookDelta（只参照字段与语义，没有搬代码；这次没有重读其源码与文档，字段对照待核对），
 * 但按价位聚合：一条记录把 side 一侧 price 这一价位的总量设为 size（绝对量，不是变化量），size 为 0 表示这一价位没了。
 * 一次更新的所有记录 ts_event 相同，最后一条带 LAST 标记；整本快照的每条记录带 SNAPSHOT 标记，第一条之前先清空整本。
 * sequence 在这个源的这个品种上严格递增（u64）。mbp-1 / mbp-10 留给真正只有 1 档、10 档的源。
 */
export const bookDeltaSchema = z
  .object({
    hd: header(RTYPE['x-book-delta'], EVENT_NOTE),
    side: z.enum(['A', 'B']).describe('A the ask side, B the bid side.'),
    price: priceSchema,
    size: quantitySchema.describe('Absolute size at this price after the update. 0 means the price level is gone.'),
    flags: flagsSchema.describe('LAST (bit 7) ends one update; SNAPSHOT (bit 5) on every record of a full snapshot.'),
    ts_recv: timestampSchema.describe(RECV_NOTE),
    sequence: unsigned64Schema.describe('Strictly increasing per source and instrument.'),
  })
  .strict()

export const BOARDS = ['main', 'chinext', 'star', 'bse'] as const
export const INSTRUMENT_FLAGS = ['st', 'delist_risk'] as const
export const SECURITY_KINDS = ['stock', 'fund', 'convertible'] as const
export const ASSET_CLASSES = [
  'crypto',
  'stocks',
  'futures',
  'forex',
  'bonds',
  'commodities',
  'indices',
  'options',
  'economy',
] as const
export const PRODUCTS = ['spot', 'perp', 'future', 'option'] as const

/**
 * 品种定义（DBN InstrumentDefMsg 的子集）：DBN 的定义以期货与期权为主，字段很多，这里只取现货、永续与 A 股用得上的，其余没取（决策记录 0044）。
 * 一个品种一份，ts_event 是这一版定义开始生效的时间。品种主表就是这个 schema 的记录。
 */
export const definitionSchema = z
  .object({
    hd: header(RTYPE.definition, 'Time this version of the definition took effect, nanoseconds since the UNIX epoch.'),
    ts_recv: timestampSchema.describe(RECV_NOTE),
    min_price_increment: priceSchema.describe('Minimum price tick. Fixed-point 1e-9.'),
    expiration: timestampOrUndefSchema.describe('Last tradable time, undefined for spot and perpetuals.'),
    activation: timestampOrUndefSchema.describe('Time the instrument became tradable, undefined when unknown.'),
    high_limit_price: priceOrUndefSchema.describe('Highest allowed price of the trading day, undefined when none.'),
    low_limit_price: priceOrUndefSchema.describe('Lowest allowed price of the trading day, undefined when none.'),
    contract_multiplier: i32.optional().describe('Number of deliverables per instrument. Integer (i32) as in DBN.'),
    unit_of_measure_qty: positiveFixedSchema
      .optional()
      .describe(
        'Contract size of the instrument in combination with unit_of_measure, for example 0.01 BTC per OKX perpetual contract. Fixed-point 1e-9 (i64) as in DBN.',
      ),
    unit_of_measure: z
      .string()
      .min(1)
      .max(30)
      .optional()
      .describe('Unit of measure of the contract size, for example BTC or USD. DBN: char[31].'),
    min_trade_vol: quantitySchema
      .optional()
      .describe('Minimum order size. DBN has u32 here; we use the quantity type.'),
    currency: z
      .string()
      .min(1)
      .max(16)
      .describe('Quote currency. DBN limits to 3 characters; stablecoins such as FDUSD need more.'),
    settl_currency: z.string().min(1).max(16).optional(),
    raw_symbol: z.string().min(1).max(64).describe('The venue symbol. The symbol part of hd.instrument.'),
    exchange: venueCodeSchema.describe('Venue code (MIC or crypto exchange name). The venue part of hd.instrument.'),
    asset: z.string().min(1).max(64).describe('Base asset, for example BTC; the stock code for stocks.'),
    instrument_class: z.enum(INSTRUMENT_CLASSES),
    security_update_action: z.enum(['A', 'M', 'D', '~']).describe('A add, M modify, D delete, ~ unknown.'),
    instrument_id: u32
      .optional()
      .describe('Numeric id assigned by the local store; DBN carries it in every record header.'),
    x_asset_class: z.enum(ASSET_CLASSES).optional().describe('Extension: asset class of the catalog.'),
    x_product: z.enum(PRODUCTS).optional().describe('Extension: spot, perpetual, future or option.'),
    x_price_precision: z
      .number()
      .int()
      .min(0)
      .max(9)
      .optional()
      .describe('Extension: decimals to display. Not always derivable from the tick.'),
    x_qty_increment: quantitySchema.optional().describe('Extension: order size step.'),
    x_name: z.string().min(1).max(100).optional().describe('Extension: short name such as the Chinese stock name.'),
    x_board: z.enum(BOARDS).optional().describe('Extension: A-share board, drives price limits.'),
    x_flags: z.array(z.enum(INSTRUMENT_FLAGS)).optional().describe('Extension: risk warnings (st, delist_risk).'),
    x_kind: z.enum(SECURITY_KINDS).optional().describe('Extension: stock, fund or convertible. Absent means stock.'),
    x_listed_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe('Extension: listing date, local date of the venue.'),
    x_delay_seconds: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Extension: the quotes are delayed by this many seconds.'),
  })
  .strict()

/** 官方统计（DBN StatMsg）。省略 channel_id 与 ts_in_delta（Databento 采集链路的字段，我们没有等价物）。 */
export const statisticsSchema = z
  .object({
    hd: header(RTYPE.statistics, EVENT_NOTE),
    ts_recv: timestampSchema.describe(RECV_NOTE),
    ts_ref: timestampOrUndefSchema.describe(
      'Reference time of the value, for example the trading day (UTC midnight of the local date). Undefined when unused.',
    ),
    price: priceOrUndefSchema.describe('Value of price statistics. Undefined when unused.'),
    quantity: statQuantitySchema.describe(
      'Value of non-price statistics, 1e-9 fixed-point when it is a size. i64::MAX when unused.',
    ),
    sequence: u32,
    stat_type: u16.describe('See STAT_TYPES.'),
    update_action: z.union([z.literal(1), z.literal(2)]).describe('1 new, 2 delete.'),
    stat_flags: u8,
  })
  .strict()

/** 交易状态（DBN StatusMsg）。 */
export const statusSchema = z
  .object({
    hd: header(RTYPE.status, EVENT_NOTE),
    ts_recv: timestampSchema.describe(RECV_NOTE),
    action: u16.describe('See STATUS_ACTIONS.'),
    reason: u16,
    trading_event: u16,
    is_trading: triState,
    is_quoting: triState,
    is_short_sell_restricted: triState,
  })
  .strict()

/**
 * 扩展：后复权因子（A 股）。一条记录是一个除权除息日起生效的累计乘数（最早一项之前是 1），口径同 adjust.ts：
 * 后复权价 = 不复权价 × 当天的因子；前复权价 = 不复权价 × 当天的因子 ÷ 最新的因子。ts_event 是除权除息日（当地日期的 UTC 零点，同日线）。
 */
export const cnAdjustFactorSchema = z
  .object({
    hd: header(RTYPE['cn-adjust-factor'], 'Ex-rights day: UTC midnight of the local date, like ohlcv-1d.'),
    ts_recv: timestampSchema.describe(RECV_NOTE),
    factor: positiveFixedSchema.describe(
      'Cumulative backward adjustment multiplier from this day on. Fixed-point 1e-9.',
    ),
  })
  .strict()

/**
 * 扩展：除权除息（A 股）。每股的数：10 送 3 派 5 是 bonus_per_share 0.3、cash_per_share 0.5。
 * 除权（息）参考价 =（前收盘 − 每股红利 + 配股价 × 每股配股）÷（1 + 每股送转 + 每股配股），公式与出处见 adjust.ts 的 exRightsRatio。
 */
export const cnCorporateActionSchema = z
  .object({
    hd: header(RTYPE['cn-corporate-action'], 'Ex-rights day: UTC midnight of the local date, like ohlcv-1d.'),
    ts_recv: timestampSchema.describe(RECV_NOTE),
    cash_per_share: nonNegativeFixedSchema,
    bonus_per_share: nonNegativeFixedSchema.describe(
      'Shares granted per share held (bonus and capitalisation). Fixed-point 1e-9.',
    ),
    rights_per_share: nonNegativeFixedSchema.describe('Rights shares per share held. Fixed-point 1e-9.'),
    rights_price: nonNegativeFixedSchema,
    prev_close: positiveFixedSchema.describe('Unadjusted close of the last trading day before the ex-rights day.'),
    reference_price: positiveFixedSchema.describe(
      'Ex-rights reference price the exchange published for the ex-rights day.',
    ),
  })
  .strict()

// ---------- 登记表 ----------

export const SCHEMA_NAMES = [
  'ohlcv-1s',
  'ohlcv-1m',
  'ohlcv-1h',
  'ohlcv-1d',
  'trades',
  'mbp-1',
  'mbp-10',
  'mbo',
  'definition',
  'statistics',
  'status',
  'cn-adjust-factor',
  'cn-corporate-action',
  'x-liquidation',
  'x-book-delta',
] as const
export type SchemaName = (typeof SCHEMA_NAMES)[number]

export const RECORD_SCHEMAS = {
  'ohlcv-1s': ohlcv1sSchema,
  'ohlcv-1m': ohlcv1mSchema,
  'ohlcv-1h': ohlcv1hSchema,
  'ohlcv-1d': ohlcv1dSchema,
  trades: tradeSchema,
  'mbp-1': mbp1Schema,
  'mbp-10': mbp10Schema,
  mbo: mboSchema,
  definition: definitionSchema,
  statistics: statisticsSchema,
  status: statusSchema,
  'cn-adjust-factor': cnAdjustFactorSchema,
  'cn-corporate-action': cnCorporateActionSchema,
  'x-liquidation': liquidationSchema,
  'x-book-delta': bookDeltaSchema,
} as const

/** 内存形状（bigint）。 */
export type RecordMap = { [S in SchemaName]: z.output<(typeof RECORD_SCHEMAS)[S]> }
export type RecordOf<S extends SchemaName> = RecordMap[S]
/** 线上形状（JSON，64 位整数是字符串）。 */
export type WireRecordOf<S extends SchemaName> = z.input<(typeof RECORD_SCHEMAS)[S]>

export type OhlcvSchemaName = 'ohlcv-1s' | 'ohlcv-1m' | 'ohlcv-1h' | 'ohlcv-1d'

/** K 线周期（纳秒），ts_event 要是它的整数倍（自纪元起按 UTC 对齐）。 */
export const OHLCV_INTERVAL_NS: Readonly<Record<OhlcvSchemaName, bigint>> = {
  'ohlcv-1s': 1_000_000_000n,
  'ohlcv-1m': 60_000_000_000n,
  'ohlcv-1h': 3_600_000_000_000n,
  'ohlcv-1d': 86_400_000_000_000n,
}
export const isOhlcvSchema = (schema: SchemaName): schema is OhlcvSchemaName => schema in OHLCV_INTERVAL_NS

/** 每个 schema 的出处与实现状态：core 照 DBN；extension 是我们加的；mbo 只定义不实现（v1 没有源要提供它）。 */
export const SCHEMA_INFO: Readonly<Record<SchemaName, { kind: 'core' | 'extension'; implemented: boolean }>> = {
  'ohlcv-1s': { kind: 'core', implemented: true },
  'ohlcv-1m': { kind: 'core', implemented: true },
  'ohlcv-1h': { kind: 'core', implemented: true },
  'ohlcv-1d': { kind: 'core', implemented: true },
  trades: { kind: 'core', implemented: true },
  'mbp-1': { kind: 'core', implemented: true },
  'mbp-10': { kind: 'core', implemented: true },
  mbo: { kind: 'core', implemented: false },
  definition: { kind: 'core', implemented: true },
  statistics: { kind: 'core', implemented: true },
  status: { kind: 'core', implemented: true },
  'cn-adjust-factor': { kind: 'extension', implemented: true },
  'cn-corporate-action': { kind: 'extension', implemented: true },
  'x-liquidation': { kind: 'extension', implemented: true },
  'x-book-delta': { kind: 'extension', implemented: true },
}

export const isSchemaName = (value: string): value is SchemaName => (SCHEMA_NAMES as readonly string[]).includes(value)

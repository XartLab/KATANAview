// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { z } from 'zod'
import {
  DATA_STANDARD_VERSION,
  DataSourceError,
  FIXED_SCALE,
  INT64_MAX,
  RECORD_SCHEMAS,
  RTYPE,
  SCHEMA_INFO,
  SCHEMA_NAMES,
  UINT64_MAX,
  UNDEF_PRICE,
  UNDEF_STAT_QUANTITY,
  UNDEF_TIMESTAMP,
  VENUES,
  dataStandardJsonSchema,
  declares,
  encodeRecord,
  formatInstrumentId,
  fromFixed,
  instrumentIdSchema,
  legacyIdOfVenue,
  msToNs,
  nsToMs,
  parseInstrumentId,
  parseRecords,
  toFixed,
  venueCodeOfLegacy,
  type RecordOf,
  type SchemaName,
} from './index.ts'

describe('定点数：1e-9 刻度，bigint', () => {
  it('十进制换算不带浮点噪声：0.1 + 0.2 是 0.3', () => {
    expect(toFixed(0.1 + 0.2)).toBe(300_000_000n)
    expect(toFixed(0.1)).toBe(100_000_000n)
    expect(toFixed(-1.005)).toBe(-1_005_000_000n)
    expect(toFixed(-0)).toBe(0n)
    expect(fromFixed(60_000_100_000_000n)).toBe(60000.1)
  })

  it('number 装不下的价格，bigint 装得下（决策记录 0044 的算式）', () => {
    // 2^53 / 1e9：number 能精确表示的 1e-9 刻度价格上限。
    expect(Number(2n ** 53n) / 1e9).toBeCloseTo(9007199.25474, 4)
    // BTC 对 IDR 约 1.6e9，换成 1e-9 刻度是 1.6e18，超过 2^53 一百多倍，仍在 i64 里。
    const idr = toFixed(1_600_000_000)
    expect(idr).toBe(1_600_000_000n * FIXED_SCALE)
    expect(idr > 2n ** 53n).toBe(true)
    expect(idr < INT64_MAX).toBe(true)
    // 哨兵 i64::MAX 用 number 写出来会变成别的数。
    expect(BigInt(Number(UNDEF_PRICE))).not.toBe(UNDEF_PRICE)
  })

  it('哨兵值就是 DBN 的 i64::MAX 与 u64::MAX', () => {
    expect(UNDEF_PRICE).toBe(INT64_MAX)
    expect(UNDEF_STAT_QUANTITY).toBe(INT64_MAX)
    expect(UNDEF_TIMESTAMP).toBe(UINT64_MAX)
  })

  it('不是有限的数、太大的数直接拒绝，不静默取整', () => {
    expect(() => toFixed(Number.NaN)).toThrow(RangeError)
    expect(() => toFixed(Infinity)).toThrow(RangeError)
    expect(() => toFixed(1e21)).toThrow(RangeError)
  })

  it('时间：毫秒与纳秒互换，非整数毫秒拒绝', () => {
    expect(msToNs(1_700_000_000_123)).toBe(1_700_000_000_123_000_000n)
    expect(nsToMs(1_700_000_000_123_999_999n)).toBe(1_700_000_000_123)
    expect(() => msToNs(1.5)).toThrow(RangeError)
  })
})

describe('品种 id 与场所', () => {
  it('「代码.场所」，场所取最后一个点之后', () => {
    expect(parseInstrumentId('600519.XSHG')).toEqual({ symbol: '600519', venue: 'XSHG' })
    expect(parseInstrumentId('BRK.B.XNYS')).toEqual({ symbol: 'BRK.B', venue: 'XNYS' })
    expect(parseInstrumentId('BTC-USDT-SWAP.OKX')).toEqual({ symbol: 'BTC-USDT-SWAP', venue: 'OKX' })
    expect(formatInstrumentId('BTCUSDT-PERP', 'BINANCE')).toBe('BTCUSDT-PERP.BINANCE')
  })

  it.each(['600519', '600519@sse', '.XSHG', '600519.xshg', 'A B.XSHG', '600519.XS', '600519.'])('拒绝 %s', (id) => {
    expect(instrumentIdSchema.safeParse(id).success).toBe(false)
    expect(parseInstrumentId(id)).toBeNull()
  })

  it('A 股三所对应现在品种目录里的交易所编号，北交所的 MIC 标了待核对', () => {
    expect(venueCodeOfLegacy('sse')).toBe('XSHG')
    expect(venueCodeOfLegacy('szse')).toBe('XSHE')
    expect(venueCodeOfLegacy('bse')).toBe('BJSE')
    expect(legacyIdOfVenue('XSHG')).toBe('sse')
    expect(venueCodeOfLegacy('nope')).toBeUndefined()
    expect(VENUES.find((venue) => venue.code === 'BJSE')?.verified).toBe(false)
    expect(new Set(VENUES.map((venue) => venue.code)).size).toBe(VENUES.length)
  })
})

// ---------- 样本：每种记录一条合法的 ----------

const hd = <R extends number>(rtype: R, instrument = '600519.XSHG') => ({
  rtype,
  ts_event: 1_700_000_000_000_000_000n,
  instrument,
})
const emptyLevel = { bid_px: UNDEF_PRICE, ask_px: UNDEF_PRICE, bid_sz: 0n, ask_sz: 0n, bid_ct: 0, ask_ct: 0 }
const level = {
  bid_px: 1_000_000_000n,
  ask_px: 1_010_000_000n,
  bid_sz: 5n * FIXED_SCALE,
  ask_sz: 3n * FIXED_SCALE,
  bid_ct: 0,
  ask_ct: 0,
}
const SAMPLES: { [S in SchemaName]: RecordOf<S> } = {
  'ohlcv-1s': {
    hd: hd(RTYPE['ohlcv-1s']),
    open: 1n,
    high: 3n,
    low: 1n,
    close: 2n,
    volume: 10n,
    x_amount: 20n,
    x_buy_volume: 4n,
  },
  'ohlcv-1m': {
    hd: hd(RTYPE['ohlcv-1m']),
    open: 1n,
    high: 3n,
    low: 1n,
    close: 2n,
    volume: 10n,
    x_amount: 20n,
    x_buy_volume: 4n,
  },
  'ohlcv-1h': {
    hd: hd(RTYPE['ohlcv-1h']),
    open: 1n,
    high: 3n,
    low: 1n,
    close: 2n,
    volume: 10n,
    x_amount: 20n,
    x_buy_volume: 4n,
  },
  'ohlcv-1d': {
    hd: hd(RTYPE['ohlcv-1d']),
    open: 1n,
    high: 3n,
    low: 1n,
    close: 2n,
    volume: 10n,
    x_amount: 20n,
    x_buy_volume: 4n,
  },
  trades: {
    hd: hd(RTYPE.trades),
    price: 1_000_000_000n,
    size: 100n * FIXED_SCALE,
    action: 'T',
    side: 'B',
    flags: 8,
    depth: 0,
    ts_recv: 1_700_000_000_000_000_001n,
    sequence: 7,
    x_trade_id: 'abc',
  },
  'mbp-1': {
    hd: hd(RTYPE['mbp-1']),
    price: 1_000_000_000n,
    size: 2n * FIXED_SCALE,
    action: 'A',
    side: 'B',
    flags: 144,
    depth: 0,
    ts_recv: 1_700_000_000_000_000_001n,
    sequence: 1,
    levels: [level],
  },
  'mbp-10': {
    hd: hd(RTYPE['mbp-10']),
    price: UNDEF_PRICE,
    size: 0n,
    action: 'R',
    side: 'N',
    flags: 32,
    depth: 0,
    ts_recv: 1_700_000_000_000_000_001n,
    sequence: 2,
    levels: [level, ...Array.from({ length: 9 }, () => emptyLevel)],
  },
  mbo: {
    hd: hd(RTYPE.mbo),
    order_id: 18_446_744_073_709_551_615n,
    price: 1_000_000_000n,
    size: 1n,
    flags: 0,
    action: 'A',
    side: 'A',
    ts_recv: 1_700_000_000_000_000_001n,
    sequence: 3,
  },
  definition: {
    hd: hd(RTYPE.definition),
    ts_recv: 1_700_000_000_000_000_001n,
    min_price_increment: 10_000_000n,
    expiration: UNDEF_TIMESTAMP,
    activation: UNDEF_TIMESTAMP,
    high_limit_price: UNDEF_PRICE,
    low_limit_price: UNDEF_PRICE,
    currency: 'CNY',
    raw_symbol: '600519',
    exchange: 'XSHG',
    asset: '600519',
    instrument_class: 'K',
    security_update_action: 'A',
    x_board: 'main',
    x_name: '贵州茅台',
  },
  statistics: {
    hd: hd(RTYPE.statistics),
    ts_recv: 1_700_000_000_000_000_001n,
    ts_ref: 1_699_920_000_000_000_000n,
    price: 1_000_000_000n,
    quantity: INT64_MAX,
    sequence: 0,
    stat_type: 17,
    update_action: 1,
    stat_flags: 0,
  },
  status: {
    hd: hd(RTYPE.status),
    ts_recv: 1_700_000_000_000_000_001n,
    action: 7,
    reason: 1,
    trading_event: 0,
    is_trading: 'Y',
    is_quoting: 'Y',
    is_short_sell_restricted: '~',
  },
  'x-liquidation': {
    hd: hd(RTYPE['x-liquidation'], 'BTCUSDT-PERP.BINANCE'),
    price: 60_000_000_000_000n,
    size: 250_000_000n,
    side: 'A',
    flags: 0,
    ts_recv: 1_700_000_000_000_000_001n,
    x_trade_id: 'L1',
  },
  'x-book-delta': {
    hd: hd(RTYPE['x-book-delta'], 'BTCUSDT.BINANCE'),
    side: 'B',
    price: 60_000_000_000_000n,
    size: 0n,
    flags: 128,
    ts_recv: 1_700_000_000_000_000_001n,
    sequence: 18_446_744_073_709_551_000n,
  },
  'cn-adjust-factor': { hd: hd(RTYPE['cn-adjust-factor']), ts_recv: 1n, factor: 1_234_567_890n },
  'cn-corporate-action': {
    hd: hd(RTYPE['cn-corporate-action']),
    ts_recv: 1n,
    cash_per_share: 500_000_000n,
    bonus_per_share: 300_000_000n,
    rights_per_share: 0n,
    rights_price: 0n,
    prev_close: 10_000_000_000n,
    reference_price: 7_000_000_000n,
  },
}

describe('记录定义：线上形状与内存形状', () => {
  it('每个 schema 都有定义、rtype、样本；扩展与「只定义不实现」登记在表里', () => {
    expect(Object.keys(RECORD_SCHEMAS).sort()).toEqual([...SCHEMA_NAMES].sort())
    expect(Object.keys(SAMPLES).sort()).toEqual([...SCHEMA_NAMES].sort())
    expect(Object.keys(SCHEMA_INFO).sort()).toEqual([...SCHEMA_NAMES].sort())
    expect(new Set(Object.values(RTYPE)).size).toBe(Object.values(RTYPE).length)
    expect(SCHEMA_NAMES.filter((name) => !SCHEMA_INFO[name].implemented)).toEqual(['mbo'])
    expect(SCHEMA_NAMES.filter((name) => SCHEMA_INFO[name].kind === 'extension')).toEqual([
      'cn-adjust-factor',
      'cn-corporate-action',
      'x-liquidation',
      'x-book-delta',
    ])
  })

  it.each(SCHEMA_NAMES)('%s：样本经线上形状往返不变，线上 64 位整数是字符串、JSON 能写', (schema) => {
    const wire = JSON.parse(JSON.stringify(encodeRecord(schema, SAMPLES[schema] as never)))
    expect(typeof wire.hd.ts_event).toBe('string')
    expect(parseRecords(schema, [wire])).toEqual([SAMPLES[schema]])
  })

  it.each(SCHEMA_NAMES)('%s：多一个字段、缺一个字段、rtype 不对都被拒绝', (schema) => {
    const wire = JSON.parse(JSON.stringify(encodeRecord(schema, SAMPLES[schema] as never)))
    const parser = RECORD_SCHEMAS[schema] as unknown as z.ZodType
    expect(parser.safeParse({ ...wire, extra: 1 }).success).toBe(false)
    const { hd: header, ...rest } = wire
    expect(parser.safeParse(rest).success).toBe(false)
    expect(parser.safeParse({ ...wire, hd: { ...header, rtype: 255 } }).success).toBe(false)
    expect(parser.safeParse({ ...wire, hd: { ...header, instrument: '600519' } }).success).toBe(false)
  })

  it('价格：i64 范围、必须有值的字段不收 i64::MAX、可缺的字段收', () => {
    const wire = (open: string) => ({
      ...JSON.parse(JSON.stringify(encodeRecord('ohlcv-1m', SAMPLES['ohlcv-1m']))),
      open,
    })
    const parser = RECORD_SCHEMAS['ohlcv-1m']
    expect(parser.safeParse(wire('-5')).success).toBe(true) // 价差合约可以为负
    expect(parser.safeParse(wire(INT64_MAX.toString())).success).toBe(false)
    expect(parser.safeParse(wire('9223372036854775808')).success).toBe(false)
    expect(parser.safeParse(wire('1.5')).success).toBe(false)
    expect(parser.safeParse(wire('')).success).toBe(false)
    // 盘口空档的价格就是哨兵
    expect(
      parseRecords('mbp-10', [JSON.parse(JSON.stringify(encodeRecord('mbp-10', SAMPLES['mbp-10'])))])[0].levels[1]
        .bid_px,
    ).toBe(UNDEF_PRICE)
  })

  it('数量：不设 u64 上限（加密小币种的日成交量装得下），不能为负', () => {
    const huge = 10n ** 30n
    const bar = { ...SAMPLES['ohlcv-1d'], volume: huge }
    expect(parseRecords('ohlcv-1d', [JSON.parse(JSON.stringify(encodeRecord('ohlcv-1d', bar)))])[0].volume).toBe(huge)
    const wire = { ...JSON.parse(JSON.stringify(encodeRecord('ohlcv-1d', SAMPLES['ohlcv-1d']))), volume: '-1' }
    expect(RECORD_SCHEMAS['ohlcv-1d'].safeParse(wire).success).toBe(false)
  })

  it('盘口档数固定：mbp-1 一档，mbp-10 十档', () => {
    const one = JSON.parse(JSON.stringify(encodeRecord('mbp-1', SAMPLES['mbp-1'])))
    expect(RECORD_SCHEMAS['mbp-1'].safeParse({ ...one, levels: [...one.levels, ...one.levels] }).success).toBe(false)
    const ten = JSON.parse(JSON.stringify(encodeRecord('mbp-10', SAMPLES['mbp-10'])))
    expect(RECORD_SCHEMAS['mbp-10'].safeParse({ ...ten, levels: ten.levels.slice(0, 9) }).success).toBe(false)
  })
})

describe('三个扩展：成交额、强平、全深度盘口增量', () => {
  const wireOf = (schema: SchemaName, patch: Record<string, unknown> = {}) => ({
    ...JSON.parse(JSON.stringify(encodeRecord(schema, SAMPLES[schema] as never))),
    ...patch,
  })
  const accepts = (schema: SchemaName, wire: unknown) =>
    (RECORD_SCHEMAS[schema] as unknown as z.ZodType).safeParse(wire).success

  it('x_amount 可有可无，有就是非负的定点数（不设上限）', () => {
    const { x_amount: _omitted, ...without } = wireOf('ohlcv-1d')
    expect(accepts('ohlcv-1d', without)).toBe(true)
    expect(accepts('ohlcv-1d', wireOf('ohlcv-1d'))).toBe(true)
    expect(accepts('ohlcv-1d', wireOf('ohlcv-1d', { x_amount: '123456789012345678901234567890' }))).toBe(true)
    expect(accepts('ohlcv-1d', wireOf('ohlcv-1d', { x_amount: '-1' }))).toBe(false)
    expect(accepts('ohlcv-1d', wireOf('ohlcv-1d', { x_amount: 5 }))).toBe(false)
  })

  it('x_buy_volume 可有可无，有就是非负的定点数（不变量 0 ≤ 买入量 ≤ 成交量 由一致性套件查）', () => {
    const { x_buy_volume: _omitted, ...without } = wireOf('ohlcv-1d')
    expect(accepts('ohlcv-1d', without)).toBe(true)
    expect(accepts('ohlcv-1d', wireOf('ohlcv-1d', { x_buy_volume: '5' }))).toBe(true)
    expect(accepts('ohlcv-1d', wireOf('ohlcv-1d', { x_buy_volume: '-1' }))).toBe(false)
    expect(accepts('ohlcv-1d', wireOf('ohlcv-1d', { x_buy_volume: 5 }))).toBe(false)
  })

  it('x-liquidation：方向只有 A（卖单）与 B（买单），价格必须有值、数量非负', () => {
    expect(accepts('x-liquidation', wireOf('x-liquidation', { side: 'B' }))).toBe(true)
    expect(accepts('x-liquidation', wireOf('x-liquidation', { side: 'N' }))).toBe(false)
    expect(accepts('x-liquidation', wireOf('x-liquidation', { price: INT64_MAX.toString() }))).toBe(false)
    expect(accepts('x-liquidation', wireOf('x-liquidation', { size: '-1' }))).toBe(false)
  })

  it('x-book-delta：绝对量可以是 0（这一档没了），不能是负的；价格必须有值；sequence 是 u64', () => {
    expect(accepts('x-book-delta', wireOf('x-book-delta'))).toBe(true)
    expect(accepts('x-book-delta', wireOf('x-book-delta', { size: '-1' }))).toBe(false)
    expect(accepts('x-book-delta', wireOf('x-book-delta', { price: INT64_MAX.toString() }))).toBe(false)
    expect(accepts('x-book-delta', wireOf('x-book-delta', { sequence: '18446744073709551616' }))).toBe(false)
    expect(accepts('x-book-delta', wireOf('x-book-delta', { side: 'N' }))).toBe(false)
  })
})

// 字段名对照 DBN（databento/dbn，rust/dbn/src/record.rs，2026-11-06 读）：我们的字段要么是 DBN 里同名的，要么带 x_ 前缀（扩展），
// 要么是明写在决策记录 0044「偏离 DBN」里的几处（instrument 代替 publisher_id 与 instrument_id）。
const DBN_FIELDS: Partial<Record<SchemaName, readonly string[]>> = {
  'ohlcv-1m': ['hd', 'open', 'high', 'low', 'close', 'volume'],
  // x-liquidation 与 x-book-delta 是整条的扩展 schema，DBN 里没有，不在这张表里。
  trades: ['hd', 'price', 'size', 'action', 'side', 'flags', 'depth', 'ts_recv', 'ts_in_delta', 'sequence'],
  'mbp-1': ['hd', 'price', 'size', 'action', 'side', 'flags', 'depth', 'ts_recv', 'ts_in_delta', 'sequence', 'levels'],
  'mbp-10': ['hd', 'price', 'size', 'action', 'side', 'flags', 'depth', 'ts_recv', 'ts_in_delta', 'sequence', 'levels'],
  mbo: [
    'hd',
    'order_id',
    'price',
    'size',
    'flags',
    'channel_id',
    'action',
    'side',
    'ts_recv',
    'ts_in_delta',
    'sequence',
  ],
  status: [
    'hd',
    'ts_recv',
    'action',
    'reason',
    'trading_event',
    'is_trading',
    'is_quoting',
    'is_short_sell_restricted',
  ],
  statistics: [
    'hd',
    'ts_recv',
    'ts_ref',
    'price',
    'quantity',
    'sequence',
    'ts_in_delta',
    'stat_type',
    'channel_id',
    'update_action',
    'stat_flags',
  ],
  definition: [
    'hd',
    'ts_recv',
    'min_price_increment',
    'expiration',
    'activation',
    'high_limit_price',
    'low_limit_price',
    'contract_multiplier',
    'min_trade_vol',
    'currency',
    'settl_currency',
    'raw_symbol',
    'exchange',
    'asset',
    'instrument_class',
    'security_update_action',
    // DBN 的 instrument_id 在记录头里；我们记录头换成了 instrument 字符串，数值 id 放在定义里。
    'instrument_id',
  ],
}
const DBN_BOOK_LEVEL = ['bid_px', 'ask_px', 'bid_sz', 'ask_sz', 'bid_ct', 'ask_ct']
const DBN_HEADER = ['rtype', 'ts_event', 'publisher_id', 'instrument_id', 'length']

describe('字段名对照 DBN', () => {
  const keys = (schema: z.ZodType) => Object.keys((schema as unknown as z.ZodObject).shape)
  it.each(Object.keys(DBN_FIELDS) as SchemaName[])('%s：每个字段是 DBN 同名字段或 x_ 扩展', (name) => {
    for (const key of keys(RECORD_SCHEMAS[name] as unknown as z.ZodType)) {
      expect(
        key.startsWith('x_') || DBN_FIELDS[name]!.includes(key),
        `${name}.${key} 不在 DBN 里，也不是 x_ 扩展`,
      ).toBe(true)
    }
  })

  it('记录头：rtype、ts_event 同 DBN，instrument 是唯一的偏离；盘口档的字段同 DBN 的 BidAskPair', () => {
    const header = keys(RECORD_SCHEMAS['ohlcv-1m'].shape.hd as unknown as z.ZodType)
    expect(header.filter((key) => !DBN_HEADER.includes(key))).toEqual(['instrument'])
    const level = (RECORD_SCHEMAS['mbp-1'].shape.levels as unknown as z.ZodArray).element as unknown as z.ZodType
    expect(keys(level)).toEqual(DBN_BOOK_LEVEL)
  })

  it('rtype 数值同 DBN 的 enums.rs（2026-11-06 读）', () => {
    expect(RTYPE).toMatchObject({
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
    })
  })
})

describe('JSON Schema 导出', () => {
  const schema = dataStandardJsonSchema() as { definitions: Record<string, Record<string, unknown>> }

  it('生成的文件与 schema 定义一致（改了定义没跑 pnpm schema:data 会红）', () => {
    const file = readFileSync(new URL('../../../schema/data-standard-v1.json', import.meta.url), 'utf8')
    // 比内容，不比排版：文件进仓库后由 Oxfmt 排版
    expect(JSON.parse(file)).toEqual(JSON.parse(JSON.stringify(dataStandardJsonSchema())))
  })

  it('每个 schema 一份，标明版本、出处类别与是否实现；64 位整数在线上是字符串；不接受多余字段', () => {
    expect(dataStandardJsonSchema()['x-katana-version']).toBe(DATA_STANDARD_VERSION)
    for (const name of SCHEMA_NAMES) {
      const definition = schema.definitions[name] as {
        type: string
        additionalProperties: boolean
        properties: Record<string, { type?: string }>
      }
      expect(definition.type).toBe('object')
      expect(definition.additionalProperties).toBe(false)
      expect(definition['x-katana-kind' as never]).toBe(SCHEMA_INFO[name].kind)
    }
    const ohlcv = schema.definitions['ohlcv-1m'] as unknown as {
      properties: Record<string, { type: string; pattern?: string }>
    }
    expect(ohlcv.properties.open).toMatchObject({ type: 'string' })
    expect(ohlcv.properties.volume).toMatchObject({ type: 'string' })
    for (const extra of ['recordRequest', 'subscription', 'capability']) expect(schema.definitions[extra]).toBeDefined()
  })

  it('JSON Schema 的字段集合与线上形状的样本一致', () => {
    const wire = JSON.parse(JSON.stringify(encodeRecord('ohlcv-1m', SAMPLES['ohlcv-1m']))) as Record<string, unknown>
    const properties = (schema.definitions['ohlcv-1m'] as unknown as { properties: Record<string, unknown> }).properties
    expect(Object.keys(wire).sort()).toEqual(Object.keys(properties).sort())
  })
})

describe('数据源接口', () => {
  it('declares：按 schema、模式与品种 id 的场所部分查能力声明', () => {
    const source = {
      capabilities: () => [
        { schema: 'ohlcv-1m', mode: 'history', venues: ['XSHG', 'XSHE'] },
        { schema: 'trades', mode: 'live', venues: ['OKX'] },
      ],
    } as const
    expect(declares(source as never, 'ohlcv-1m', 'history', '600519.XSHG')).toBe(true)
    expect(declares(source as never, 'ohlcv-1m', 'live', '600519.XSHG')).toBe(false)
    expect(declares(source as never, 'ohlcv-1m', 'history', '600519.BJSE')).toBe(false)
    expect(declares(source as never, 'trades', 'live', 'BTC-USDT-SWAP.OKX')).toBe(true)
    expect(declares(source as never, 'trades', 'live', 'not-an-id')).toBe(false)
  })

  it('DataSourceError 带错误代码，名字便于日志', () => {
    const error = new DataSourceError('unsupported', '没有这项能力')
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ code: 'unsupported', name: 'DataSourceError', message: '没有这项能力' })
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258）：上游的一行 → 0044 的记录（bigint 定点、纳秒时间）。
// 记录型 schema 的字段表在这里写一处：配置校验（config.ts）看它知道哪些字段必填、哪些要声明写法，映射（本文件的 mapRecordRows）照它转换。
// 支持的 schema 是 HTTP 一次能说清的那几个：ohlcv-*、trades、mbp-1（每行是一刻的最优买卖价，不是逐笔事件）、definition、statistics、x-liquidation。
// mbp-10、x-book-delta 要逐档逐事件，status 与 cn-* 没有通用的上游形状，都不在这一版（用户要它们走进程外适配器，0056）。
// 规矩同 v1：值认不出就整批报 format_changed，不丢行、不填 0；时间与买卖方向必须声明上游的写法，不按数值猜。

import {
  FLAGS,
  INSTRUMENT_CLASSES,
  ASSET_CLASSES,
  PRODUCTS,
  BOARDS,
  SECURITY_KINDS,
  RTYPE,
  STAT_TYPES,
  type RecordOf,
  type SchemaName,
} from '@katanaview/market/wire/standard/records'
import { UNDEF_PRICE, UNDEF_STAT_QUANTITY, UNDEF_TIMESTAMP } from '@katanaview/market/wire/standard/fixed'
import { UpstreamError } from '../http.ts'
import { timeToNs, toFixedValue, toIntegerValue } from './values.ts'

export const RECORD_SCHEMA_NAMES = [
  'ohlcv-1s',
  'ohlcv-1m',
  'ohlcv-1h',
  'ohlcv-1d',
  'trades',
  'mbp-1',
  'definition',
  'statistics',
  'x-liquidation',
] as const satisfies readonly SchemaName[]
export type ConfigurableSchema = (typeof RECORD_SCHEMA_NAMES)[number]
export const isConfigurableSchema = (name: string): name is ConfigurableSchema =>
  (RECORD_SCHEMA_NAMES as readonly string[]).includes(name)

/** 记录里时间的写法（比表格数据集多两种更细的：微秒、纳秒）。 */
export const RECORD_TIME_FORMATS = [
  'epoch_ns',
  'epoch_us',
  'epoch_ms',
  'epoch_s',
  'iso',
  'beijing_datetime',
  'date',
  'compact_date',
] as const

/** 买卖方向上游怎么写：ab（B 买方主动、A 卖方主动、N 不知道，同 DBN）、buy_sell（buy / sell，不分大小写）。 */
export const SIDE_FORMATS = ['ab', 'buy_sell'] as const

type Kind =
  | 'time'
  | 'time_or_undef'
  | 'price'
  | 'price_or_undef'
  | 'quantity'
  | 'stat_quantity'
  | 'int'
  | 'text'
  | 'side'
  | 'liquidation_side'
  | 'enum'
  | 'stat_type'

type FieldSpec = { name: string; kind: Kind; required: boolean; values?: readonly string[] }

const f = (name: string, kind: Kind, required = false, values?: readonly string[]): FieldSpec => ({
  name,
  kind,
  required,
  ...(values ? { values } : {}),
})

const OHLCV_FIELDS = [
  f('ts_event', 'time', true),
  f('open', 'price', true),
  f('high', 'price', true),
  f('low', 'price', true),
  f('close', 'price', true),
  f('volume', 'quantity', true),
  f('x_amount', 'quantity'),
  f('x_buy_volume', 'quantity'),
]

/** 每个 schema 要的字段：必填的没映射、没给常量、没有默认就是配置的问题。 */
export const RECORD_FIELDS: Readonly<Record<ConfigurableSchema, readonly FieldSpec[]>> = {
  'ohlcv-1s': OHLCV_FIELDS,
  'ohlcv-1m': OHLCV_FIELDS,
  'ohlcv-1h': OHLCV_FIELDS,
  'ohlcv-1d': OHLCV_FIELDS,
  trades: [
    f('ts_event', 'time', true),
    f('price', 'price', true),
    f('size', 'quantity', true),
    f('side', 'side'),
    f('x_trade_id', 'text'),
    f('ts_recv', 'time'),
    f('sequence', 'int'),
  ],
  'x-liquidation': [
    f('ts_event', 'time', true),
    f('price', 'price', true),
    f('size', 'quantity', true),
    f('side', 'liquidation_side', true),
    f('x_trade_id', 'text'),
    f('ts_recv', 'time'),
  ],
  'mbp-1': [
    f('ts_event', 'time', true),
    f('bid_px', 'price', true),
    f('ask_px', 'price', true),
    f('bid_sz', 'quantity', true),
    f('ask_sz', 'quantity', true),
    f('bid_ct', 'int'),
    f('ask_ct', 'int'),
    f('ts_recv', 'time'),
    f('sequence', 'int'),
  ],
  definition: [
    f('ts_event', 'time', true),
    f('ts_recv', 'time'),
    f('min_price_increment', 'price', true),
    f('expiration', 'time_or_undef'),
    f('activation', 'time_or_undef'),
    f('high_limit_price', 'price_or_undef'),
    f('low_limit_price', 'price_or_undef'),
    f('contract_multiplier', 'int'),
    f('unit_of_measure_qty', 'price'),
    f('unit_of_measure', 'text'),
    f('min_trade_vol', 'quantity'),
    f('currency', 'text', true),
    f('settl_currency', 'text'),
    f('raw_symbol', 'text'),
    f('exchange', 'text'),
    f('asset', 'text', true),
    f('instrument_class', 'enum', true, INSTRUMENT_CLASSES),
    f('security_update_action', 'enum', false, ['A', 'M', 'D', '~']),
    f('x_asset_class', 'enum', false, ASSET_CLASSES),
    f('x_product', 'enum', false, PRODUCTS),
    f('x_price_precision', 'int'),
    f('x_qty_increment', 'quantity'),
    f('x_name', 'text'),
    f('x_board', 'enum', false, BOARDS),
    f('x_kind', 'enum', false, SECURITY_KINDS),
    f('x_listed_on', 'text'),
    f('x_delay_seconds', 'int'),
  ],
  statistics: [
    f('ts_event', 'time', true),
    f('ts_recv', 'time'),
    f('ts_ref', 'time_or_undef'),
    f('price', 'price_or_undef'),
    f('quantity', 'stat_quantity'),
    f('sequence', 'int'),
    f('stat_type', 'stat_type', true),
    f('update_action', 'enum', false, ['1', '2']),
    f('stat_flags', 'int'),
  ],
}

/** 这个字段要不要声明上游的写法，可以是哪几种；不用声明是 null。 */
export function recordFormatsFor(kind: Kind): readonly string[] | null {
  if (kind === 'time' || kind === 'time_or_undef') return RECORD_TIME_FORMATS
  if (kind === 'side') return SIDE_FORMATS
  if (kind === 'liquidation_side') return SIDE_FORMATS
  return null
}

export const fieldSpecOf = (schema: ConfigurableSchema, name: string): FieldSpec | undefined =>
  RECORD_FIELDS[schema].find((field) => field.name === name)

/** 某个品种在这次请求里的上下文：用来补 raw_symbol、exchange 这类 id 里就有的字段。 */
export type InstrumentContext = { instrument: string; symbol: string; venue: string }

/** 上游一行的一个值（或常量）→ 标准的值；认不出抛 format_changed。 */
function convert(spec: FieldSpec, value: unknown, format: string | undefined): unknown {
  const fail = () =>
    new UpstreamError(
      `自定义数据源的响应对不上配置：${spec.name} 的值 ${JSON.stringify(value)} 认不出`,
      'format_changed',
    )
  switch (spec.kind) {
    case 'time':
    case 'time_or_undef': {
      const ns = timeToNs(value, format ?? '')
      if (ns === null || ns < 0n || ns >= UNDEF_TIMESTAMP) throw fail()
      return ns
    }
    case 'price':
    case 'price_or_undef': {
      const fixed = toFixedValue(value)
      if (fixed === null || fixed >= UNDEF_PRICE) throw fail()
      return fixed
    }
    case 'quantity': {
      const fixed = toFixedValue(value)
      if (fixed === null || fixed < 0n) throw fail()
      return fixed
    }
    case 'stat_quantity': {
      const fixed = toFixedValue(value)
      if (fixed === null) throw fail()
      return fixed
    }
    case 'int': {
      const parsed = toIntegerValue(value)
      if (parsed === null || parsed < 0) throw fail()
      return parsed
    }
    case 'text': {
      if (typeof value === 'string' || typeof value === 'number') return String(value)
      throw fail()
    }
    case 'enum': {
      const text = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
      if (!spec.values?.includes(text)) throw fail()
      return spec.name === 'update_action' ? Number(text) : text
    }
    case 'side':
    case 'liquidation_side': {
      const text = typeof value === 'string' ? value.trim() : ''
      const side =
        format === 'ab'
          ? text.toUpperCase()
          : format === 'buy_sell'
            ? ({ BUY: 'B', SELL: 'A' } as Record<string, string>)[text.toUpperCase()]
            : undefined
      const allowed = spec.kind === 'side' ? ['A', 'B', 'N'] : ['A', 'B']
      if (!side || !allowed.includes(side)) throw fail()
      return side
    }
    case 'stat_type': {
      const text = typeof value === 'string' ? value.trim() : ''
      if (text in STAT_TYPES) return STAT_TYPES[text as keyof typeof STAT_TYPES]
      const parsed = toIntegerValue(value)
      if (parsed === null || parsed > 65535) throw fail()
      return parsed
    }
  }
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === '' || value === '-'

/** 点分路径取值（数组下标也是路径的一段：data.0）；路径上不是对象就是 undefined。 */
export function pick(source: unknown, path: string): unknown {
  let at = source
  for (const key of path === '' ? [] : path.split('.')) {
    if (!at || typeof at !== 'object') return undefined
    at = (at as Record<string, unknown>)[key]
  }
  return at
}

export type RecordMapping = {
  /** 上游字段 → 标准字段。 */
  field_map: Readonly<Record<string, string>>
  /** 标准字段 → 上游写法。 */
  formats: Readonly<Record<string, string>>
  /** 标准字段 → 固定值（上游不给的字段，如 definition 的 currency）。 */
  constants: Readonly<Record<string, string | number | boolean>>
}

/** 一行 → 这个 schema 里每个字段的值（没有的字段不在结果里）；必填的缺了抛 format_changed（配置校验过，缺只会是上游那一行里没给）。 */
function fieldsOf(schema: ConfigurableSchema, row: unknown, mapping: RecordMapping): Map<string, unknown> {
  const sources = new Map(Object.entries(mapping.field_map).map(([upstream, target]) => [target, upstream]))
  const out = new Map<string, unknown>()
  for (const spec of RECORD_FIELDS[schema]) {
    const upstream = sources.get(spec.name)
    const raw = upstream !== undefined ? pick(row, upstream) : mapping.constants[spec.name]
    if (upstream === undefined && !(spec.name in mapping.constants)) {
      if (spec.required) throw new UpstreamError(`自定义数据源的配置没有给 ${spec.name}`, 'format_changed')
      continue
    }
    if (isEmpty(raw)) {
      if (spec.required)
        throw new UpstreamError(
          `自定义数据源的响应对不上配置：必填的 ${spec.name} 在上游的一行里是空的`,
          'format_changed',
        )
      continue
    }
    out.set(spec.name, convert(spec, raw, mapping.formats[spec.name]))
  }
  return out
}

/** 上游的行数组（已按 response_path 取出）→ 记录，按 ts_event 升序（同一时间保持上游的先后）。 */
export function mapRecordRows<S extends ConfigurableSchema>(
  schema: S,
  context: InstrumentContext,
  rows: readonly unknown[],
  mapping: RecordMapping,
): RecordOf<S>[] {
  const records = rows.map((row, index) => {
    if (!row || typeof row !== 'object')
      throw new UpstreamError('自定义数据源的响应对不上配置：行不是对象', 'format_changed')
    return { index, record: buildRecord(schema, context, fieldsOf(schema, row, mapping)) }
  })
  records.sort((a, b) =>
    a.record.hd.ts_event === b.record.hd.ts_event
      ? a.index - b.index
      : a.record.hd.ts_event < b.record.hd.ts_event
        ? -1
        : 1,
  )
  return records.map((entry) => entry.record) as RecordOf<S>[]
}

type Built = { hd: { rtype: number; ts_event: bigint; instrument: string } } & Record<string, unknown>

function buildRecord(schema: ConfigurableSchema, context: InstrumentContext, v: Map<string, unknown>): Built {
  const ts_event = v.get('ts_event') as bigint
  const hd = { rtype: RTYPE[schema], ts_event, instrument: context.instrument }
  const recv = (v.get('ts_recv') as bigint | undefined) ?? ts_event
  const badRecv = v.has('ts_recv') ? 0 : FLAGS.BAD_TS_RECV
  const optional = (name: string) => (v.has(name) ? { [name]: v.get(name) } : {})
  if (schema.startsWith('ohlcv'))
    return {
      hd,
      open: v.get('open'),
      high: v.get('high'),
      low: v.get('low'),
      close: v.get('close'),
      volume: v.get('volume'),
      ...optional('x_amount'),
      ...optional('x_buy_volume'),
    }
  if (schema === 'trades')
    return {
      hd,
      price: v.get('price'),
      size: v.get('size'),
      action: 'T',
      side: v.get('side') ?? 'N',
      flags: badRecv,
      depth: 0,
      ts_recv: recv,
      sequence: v.get('sequence') ?? 0,
      ...optional('x_trade_id'),
    }
  if (schema === 'x-liquidation')
    return {
      hd,
      price: v.get('price'),
      size: v.get('size'),
      side: v.get('side'),
      flags: badRecv,
      ts_recv: recv,
      ...optional('x_trade_id'),
    }
  if (schema === 'mbp-1')
    return {
      hd,
      price: UNDEF_PRICE,
      size: 0n,
      action: 'N',
      side: 'N',
      // 每一行是「这一刻的最优买卖价」，一行就是一次完整的更新，所以带 LAST。
      flags: FLAGS.LAST | badRecv,
      depth: 0,
      ts_recv: recv,
      sequence: v.get('sequence') ?? 0,
      levels: [
        {
          bid_px: v.get('bid_px'),
          ask_px: v.get('ask_px'),
          bid_sz: v.get('bid_sz'),
          ask_sz: v.get('ask_sz'),
          bid_ct: v.get('bid_ct') ?? 0,
          ask_ct: v.get('ask_ct') ?? 0,
        },
      ],
    }
  if (schema === 'definition')
    return {
      hd,
      ts_recv: recv,
      min_price_increment: v.get('min_price_increment'),
      expiration: v.get('expiration') ?? UNDEF_TIMESTAMP,
      activation: v.get('activation') ?? UNDEF_TIMESTAMP,
      high_limit_price: v.get('high_limit_price') ?? UNDEF_PRICE,
      low_limit_price: v.get('low_limit_price') ?? UNDEF_PRICE,
      currency: v.get('currency'),
      raw_symbol: v.get('raw_symbol') ?? context.symbol,
      exchange: v.get('exchange') ?? context.venue,
      asset: v.get('asset'),
      instrument_class: v.get('instrument_class'),
      security_update_action: v.get('security_update_action') ?? '~',
      ...Object.fromEntries(
        [
          'contract_multiplier',
          'unit_of_measure_qty',
          'unit_of_measure',
          'min_trade_vol',
          'settl_currency',
          'x_asset_class',
          'x_product',
          'x_price_precision',
          'x_qty_increment',
          'x_name',
          'x_board',
          'x_kind',
          'x_listed_on',
          'x_delay_seconds',
        ].flatMap((name) => (v.has(name) ? [[name, v.get(name)]] : [])),
      ),
    }
  // statistics
  return {
    hd,
    ts_recv: recv,
    ts_ref: v.get('ts_ref') ?? UNDEF_TIMESTAMP,
    price: v.get('price') ?? UNDEF_PRICE,
    quantity: v.get('quantity') ?? UNDEF_STAT_QUANTITY,
    sequence: v.get('sequence') ?? 0,
    stat_type: v.get('stat_type'),
    update_action: v.get('update_action') ?? 1,
    stat_flags: v.get('stat_flags') ?? 0,
  }
}

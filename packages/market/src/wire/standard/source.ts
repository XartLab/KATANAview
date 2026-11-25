// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { RECORD_SCHEMAS, SCHEMA_NAMES, timestampSchema, type RecordOf, type SchemaName } from './records.ts'
import { instrumentIdSchema, parseInstrumentId, venueCodeSchema } from './venue.ts'

// 数据源接口 v1（决策记录 0044）：历史与实时分成两半，照 NautilusTrader 的 DataClient（request_* 与 subscribe_*）、
// LEAN 的 IHistoryProvider 与 IDataQueueHandler（nautilustrader.io 概念文档、github.com/QuantConnect/Lean，2026-11-06 读，细节待核对），
// 接入形状照 vectorbt PRO 的 RemoteData（vectorbt.pro/zh/features/data/market-data-sources，2026-11-06 读）：
// 源只实现「取一个品种」的 request 与可选的 subscribe；长时段切成多次请求、多品种并发与限频、增量更新、灌进仓库都在框架里，不在源里。
// 这一票只立标准，线上协议与现有连接器不动；它们到这个接口的迁移在后面的票。

export const DATA_STANDARD_VERSION = 1

/** 一项能力：这些场所的这个 schema，能给历史（request）还是实时（subscribe）。 */
export const capabilitySchema = z
  .object({
    schema: z.enum(SCHEMA_NAMES),
    mode: z.enum(['history', 'live']),
    venues: z.array(venueCodeSchema).min(1),
    /** 品种类别（catalog 的资产类别）；不写是这些场所的全部品种。 */
    classes: z.array(z.string().min(1).max(32)).optional(),
  })
  .strict()
export type CapabilityDeclaration = z.infer<typeof capabilitySchema>

/**
 * 历史请求：一个品种、一个 schema、时间段 [start, end)（按 ts_event，起点含、终点不含，同 DBN 的历史接口）。
 * 返回升序的前 limit 条（不写是不限）；要更多就把 start 挪到最后一条之后再请求，分页在框架里做。
 */
export const recordRequestSchema = z
  .object({
    schema: z.enum(SCHEMA_NAMES),
    instrument: instrumentIdSchema,
    start: timestampSchema,
    end: timestampSchema,
    limit: z.number().int().positive().optional(),
  })
  .strict()
export type RecordRequest<S extends SchemaName = SchemaName> = {
  schema: S
  instrument: string
  start: bigint
  end: bigint
  limit?: number
  signal?: AbortSignal
}

/** 实时订阅：一个品种、一个 schema，从订阅那一刻起不重不漏（断线重连的空档由源补上）。 */
export const subscriptionSchema = z.object({ schema: z.enum(SCHEMA_NAMES), instrument: instrumentIdSchema }).strict()
export type Subscription<S extends SchemaName = SchemaName> = { schema: S; instrument: string }

export const SOURCE_ERROR_CODES = [
  'unsupported',
  'unknown_instrument',
  'bad_request',
  'unavailable',
  'truncated',
] as const
export type SourceErrorCode = (typeof SOURCE_ERROR_CODES)[number]

/**
 * 数据源按标准报的错：unsupported 没声明这项能力；unknown_instrument 不认识这个品种；bad_request 请求本身不对（终点不晚于起点等）；
 * unavailable 上游取不到；truncated 上游一次给不完这个时间窗、记录可能不全（只给一页的源：页满了就报，不返回部分结果冒充完整）。
 * 取不到就报，不回空数组冒充（决策记录 0005）。
 */
export class DataSourceError extends Error {
  readonly code: SourceErrorCode
  constructor(code: SourceErrorCode, message: string) {
    super(message)
    this.name = 'DataSourceError'
    this.code = code
  }
}

/** 订阅的状态回调：live 表示连着；reason 说明断线、重连。 */
export type SubscriptionStatusListener = (live: boolean, reason?: string) => void

export type DataSource = {
  /** 数据源自己的编号（日志与来源标记用）。 */
  readonly id: string
  /** 能力声明：路由与一致性测试都按它来。声明了就得做到，没声明的一律报 unsupported。 */
  capabilities(): readonly CapabilityDeclaration[]
  /** 历史（声明了 mode 为 history 的能力才有）。升序返回 [start, end) 里最早的 limit 条。 */
  request?<S extends SchemaName>(request: RecordRequest<S>): Promise<RecordOf<S>[]>
  /**
   * 实时（声明了 mode 为 live 的能力才有），返回取消订阅函数。按批推，批内升序。
   * ohlcv 的实时记录可以在这根还没走完时重复推同一个 ts_event（后来的替换先前的，最后一条为准），ts_event 变大才说明上一根定了；
   * 这是对 DBN 的偏离（DBN 只推走完的柱，决策记录 0044），图表要看走动中的那根。
   */
  subscribe?<S extends SchemaName>(
    subscription: Subscription<S>,
    onRecords: (records: RecordOf<S>[]) => void,
    onStatus?: SubscriptionStatusListener,
  ): () => void
}

/** 能力声明里有没有这一项（场所按品种 id 的场所部分）。 */
export function declares(
  source: Pick<DataSource, 'capabilities'>,
  schema: SchemaName,
  mode: CapabilityDeclaration['mode'],
  instrument: string,
): boolean {
  const venue = parseInstrumentId(instrument)?.venue
  return (
    venue !== undefined &&
    source.capabilities().some((c) => c.schema === schema && c.mode === mode && c.venues.includes(venue))
  )
}

/** 校验并解出线上形状的一批记录；任何一条不合格都抛 ZodError。 */
export function parseRecords<S extends SchemaName>(schema: S, wire: readonly unknown[]): RecordOf<S>[] {
  const parser = RECORD_SCHEMAS[schema] as unknown as z.ZodType<RecordOf<S>>
  return wire.map((item) => parser.parse(item))
}

/** 内存形状换成线上形状（64 位整数写成字符串）。 */
export function encodeRecord<S extends SchemaName>(schema: S, record: RecordOf<S>): unknown {
  return z.encode(RECORD_SCHEMAS[schema] as unknown as z.ZodType<RecordOf<S>>, record)
}

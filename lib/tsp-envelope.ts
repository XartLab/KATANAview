// 所有 TSP 读的通用四态结果信封。
// 空结果是有效数据，必须与错误态严格区分；partial 必须携带被丢弃的记录数。

export type TspReadStatus = 'ok' | 'empty' | 'partial' | 'error'

export type TspResult<T> = {
  records: T[]
  fetchedAt: number | null
  source: string
  status: TspReadStatus
  dropped: number
  warning?: string
  error?: string
}

export type TspParseResult<T> = {
  records: T[]
  dropped: number
}

/** 解析结果 → 信封。dropped 大于 0 即为 partial，即使一条都没留下。 */
export function makeTspResult<T>(
  parse: TspParseResult<T>,
  source: string,
  recordLabel: string,
  fetchedAt: number,
): TspResult<T> {
  const status: TspReadStatus = parse.dropped > 0 ? 'partial' : parse.records.length === 0 ? 'empty' : 'ok'
  return {
    records: parse.records,
    fetchedAt,
    source,
    status,
    dropped: parse.dropped,
    ...(parse.dropped > 0 ? { warning: `已丢弃 ${parse.dropped} 条非法${recordLabel}记录` } : {}),
  }
}

/** 错误态没有 fetchedAt，也不允许进缓存，避免瞬时故障被固化。 */
export function makeTspErrorResult<T>(source: string, error: string): TspResult<T> {
  return { records: [], fetchedAt: null, source, status: 'error', dropped: 0, error }
}

/** 只校验信封外壳（四态、来源、时间、丢弃计数），记录内容留给调用方按读的类型校验。 */
export function isTspEnvelope(value: unknown): value is TspResult<unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const envelope = value as Record<string, unknown>
  return (
    Array.isArray(envelope.records) &&
    typeof envelope.source === 'string' &&
    (envelope.status === 'ok' ||
      envelope.status === 'empty' ||
      envelope.status === 'partial' ||
      envelope.status === 'error') &&
    (envelope.fetchedAt === null || (typeof envelope.fetchedAt === 'number' && Number.isFinite(envelope.fetchedAt))) &&
    typeof envelope.dropped === 'number' &&
    Number.isInteger(envelope.dropped) &&
    envelope.dropped >= 0
  )
}

/** 供面板/调用方校验代理返回的 envelope，避免把 fixture 或未知形状当成 TSP 数据。 */
export function isTspResult<T>(value: unknown, parseRecord: (candidate: unknown) => T | null): value is TspResult<T> {
  return isTspEnvelope(value) && value.records.every((record) => parseRecord(record) !== null)
}

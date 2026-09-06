// TSP 轮动 AI 分析的流式契约：NDJSON 行解析、增量累积与四态结算。本模块是纯的：
// 没有网络层、没有上游地址。上游访问归 lib/data-management-service.ts，浏览器只访问
// app/api/data-management 代理，代理按本模块的事件形状重新序列化后再流式转发。
//
// 事件形状（每行一个 JSON）：
//   provenance 由代理插入：来源、获取时间、请求参数——让面板能显示结论建立在哪些数据、
//   截止到什么时间；meta / delta / error / done 来自上游；invalid / truncated 是解码器
//   对非法行与体积上限的显式信号，非法行只计丢弃数，不使整条流失败。
//
// 与其余 TSP 读的区别：分析没有"记录"，四态由已接收文本、丢弃数、中断与完成信号推出，
// 但 dropped > 0 一律 partial 的约定与 lib/tsp-envelope.ts 完全一致。

import type { TspReadStatus } from './tsp-envelope'
import type { TspSectorKind } from './tsp-market-flow'

const KIB = 1024

/** 上游声明：路径、来源标注与流式专属的体积/超时上限。 */
export const TSP_ROTATION_ANALYSIS = {
  path: '/api/rps/rotation-analyze',
  source: 'TSP 轮动 AI 分析 · A 股研究数据',
  /** 单行上限：超长行按非法行丢弃，不撑爆内存也不使整条流失败。 */
  maxLineBytes: 16 * KIB,
  /** 整条流上限：超出即停止读取，已接收部分保留（partial）。 */
  maxStreamBytes: 1_024 * KIB,
  /** 累积文本上限：超出后停止追加并标记截断。 */
  maxTextLength: 200_000,
  /** LLM 流远长于普通读，超时单独放宽。 */
  timeoutMs: 180_000,
} as const

export const TSP_ROTATION_ANALYSIS_SOURCE = TSP_ROTATION_ANALYSIS.source

const MAX_DELTA_LENGTH = 4_000
const MAX_SUMMARY_LENGTH = 400
const MAX_MESSAGE_LENGTH = 200
const MAX_SOURCE_LENGTH = 120
const MIN_LOOKBACK_DAYS = 7
const MAX_LOOKBACK_DAYS = 30
const MAX_INDUSTRY_LEVEL = 3

export type TspAnalysisProvenance = {
  type: 'provenance'
  source: string
  fetchedAt: number
  dimension: TspSectorKind
  days: number
  level: number | null
}

export type TspAnalysisEvent =
  | TspAnalysisProvenance
  | { type: 'meta'; days: number | null; summary: string | null }
  | { type: 'delta'; content: string }
  | { type: 'error'; message: string }
  | { type: 'done' }
  /** 非法或超长行：计入丢弃数，被跳过。 */
  | { type: 'invalid' }
  /** 超过体积上限：停止读取，已接收部分保留。 */
  | { type: 'truncated' }

export type TspAnalysisState = {
  /** 已接收的分析正文（增量拼接）。 */
  text: string
  /** 上游 meta 给出的轮动矩阵摘要——分析引用了哪些数据。 */
  summary: string | null
  days: number | null
  dimension: TspSectorKind | null
  level: number | null
  source: string
  /** 数据截止时间；错误态没有截止时间。 */
  fetchedAt: number | null
  dropped: number
  /** 上游是否显式收尾。 */
  completed: boolean
  /** 上游 error 事件的原因。 */
  failure: string | null
  truncated: boolean
}

export type TspAnalysisResult = TspAnalysisState & {
  status: TspReadStatus
  warning?: string
  error?: string
}

/** 解码器只信任 JSON 的顶层对象；每个字段仍按需逐一校验。 */
type TspAnalysisLine = Partial<Record<'type' | 'source' | 'fetchedAt' | 'dimension' | 'days' | 'summary' | 'content' | 'message' | 'level', unknown>>

function boundedText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length > 0 && text.length <= maxLength ? text : null
}

function boundedInteger(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null
}

/** 单行 → 事件；null 表示格式非法（调用方计一次丢弃）。 */
export function parseTspAnalysisLine(line: string): TspAnalysisEvent | null {
  let payload: unknown
  try {
    payload = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
  const fields = payload as TspAnalysisLine
  switch (fields.type) {
    case 'provenance': {
      const source = boundedText(fields.source, MAX_SOURCE_LENGTH)
      const fetchedAt = typeof fields.fetchedAt === 'number' && Number.isFinite(fields.fetchedAt) ? fields.fetchedAt : null
      const dimension = fields.dimension === 'concept' || fields.dimension === 'industry' ? fields.dimension : null
      const days = boundedInteger(fields.days, MIN_LOOKBACK_DAYS, MAX_LOOKBACK_DAYS)
      if (source === null || fetchedAt === null || dimension === null || days === null) return null
      return { type: 'provenance', source, fetchedAt, dimension, days, level: boundedInteger(fields.level, 1, MAX_INDUSTRY_LEVEL) }
    }
    // meta 的单个字段非法不丢整条事件：摘要与天数各自缺省为 null。
    case 'meta':
      return {
        type: 'meta',
        days: boundedInteger(fields.days, MIN_LOOKBACK_DAYS, MAX_LOOKBACK_DAYS),
        summary: boundedText(fields.summary, MAX_SUMMARY_LENGTH),
      }
    case 'delta': {
      const content = typeof fields.content === 'string' && fields.content.length <= MAX_DELTA_LENGTH ? fields.content : null
      return content === null ? null : { type: 'delta', content }
    }
    case 'error':
      return { type: 'error', message: boundedText(fields.message, MAX_MESSAGE_LENGTH) ?? 'TSP 轮动分析失败' }
    case 'done':
      return { type: 'done' }
    case 'truncated':
      return { type: 'truncated' }
    default:
      return null
  }
}

export function initialTspAnalysisState(): TspAnalysisState {
  return {
    text: '',
    summary: null,
    days: null,
    dimension: null,
    level: null,
    source: TSP_ROTATION_ANALYSIS.source,
    fetchedAt: null,
    dropped: 0,
    completed: false,
    failure: null,
    truncated: false,
  }
}

export function reduceTspAnalysisEvent(state: TspAnalysisState, event: TspAnalysisEvent): TspAnalysisState {
  switch (event.type) {
    case 'provenance':
      return {
        ...state,
        source: event.source,
        fetchedAt: event.fetchedAt,
        dimension: event.dimension,
        days: event.days,
        level: event.level,
      }
    case 'meta':
      return {
        ...state,
        ...(event.days === null ? {} : { days: event.days }),
        ...(event.summary === null ? {} : { summary: event.summary }),
      }
    case 'delta': {
      if (state.text.length >= TSP_ROTATION_ANALYSIS.maxTextLength) return { ...state, truncated: true }
      const text = `${state.text}${event.content}`.slice(0, TSP_ROTATION_ANALYSIS.maxTextLength)
      return { ...state, text, truncated: state.truncated || text.length >= TSP_ROTATION_ANALYSIS.maxTextLength }
    }
    case 'error':
      return { ...state, failure: event.message }
    case 'done':
      return { ...state, completed: true }
    case 'invalid':
      return { ...state, dropped: state.dropped + 1 }
    case 'truncated':
      return { ...state, truncated: true }
  }
}

/**
 * 流结束后定四态：完成且无丢弃且有正文 → ok；空正文的干净流 → empty；
 * 丢弃、截断、上游报错但已有正文、以及未收到 done 的中断 → partial；
 * 一个字都没收到就断或报错 → error。空结果与错误态严格区分。
 */
export function settleTspAnalysis(state: TspAnalysisState): TspAnalysisResult {
  const interrupted = state.failure === null && !state.completed
  const notes: string[] = []
  if (state.dropped > 0) notes.push(`已丢弃 ${state.dropped} 条非法轮动分析记录`)
  if (state.truncated) notes.push('分析流超出体积上限，仅显示已接收部分')
  if (state.failure !== null && state.text.length > 0) notes.push(state.failure)
  if (interrupted && state.text.length > 0) notes.push('分析流已中断，仅显示已接收部分')
  const warning = notes.length > 0 ? { warning: notes.join('；') } : {}

  if (state.text.length === 0 && state.failure !== null) {
    return { ...state, status: 'error', error: state.failure, ...warning }
  }
  if (state.text.length === 0 && interrupted) {
    return { ...state, status: 'error', error: '分析流在产生内容前中断', ...warning }
  }
  if (notes.length > 0) return { ...state, status: 'partial', ...warning }
  return { ...state, status: state.text.length === 0 ? 'empty' : 'ok' }
}

function frameLine(line: string, maxLineBytes: number): TspAnalysisEvent | null {
  const trimmed = line.trim()
  // 空行是 NDJSON 的合法分隔，不计丢弃。
  if (trimmed.length === 0) return null
  if (trimmed.length > maxLineBytes) return { type: 'invalid' }
  return parseTspAnalysisLine(trimmed) ?? { type: 'invalid' }
}

export type TspAnalysisStreamLimits = { maxLineBytes: number; maxStreamBytes: number }

/**
 * NDJSON 字节流 → 事件流。行边界跨 chunk 拼接，非法行降级成 invalid 事件继续读，
 * 传输异常直接结束（调用方按"未收到 done"结算成 partial 或 error）。
 */
export async function* decodeTspAnalysisStream(
  body: ReadableStream<Uint8Array>,
  limits: TspAnalysisStreamLimits = TSP_ROTATION_ANALYSIS,
): AsyncGenerator<TspAnalysisEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let bytes = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (chunk.value === undefined) continue
      bytes += chunk.value.byteLength
      if (bytes > limits.maxStreamBytes) {
        yield { type: 'truncated' }
        return
      }
      buffer += decoder.decode(chunk.value, { stream: true })
      for (let newline = buffer.indexOf('\n'); newline >= 0; newline = buffer.indexOf('\n')) {
        const event = frameLine(buffer.slice(0, newline), limits.maxLineBytes)
        buffer = buffer.slice(newline + 1)
        if (event !== null) yield event
      }
      // 迟迟不换行的超长行：丢弃缓冲，避免无界增长。
      if (buffer.length > limits.maxLineBytes) {
        buffer = ''
        yield { type: 'invalid' }
      }
    }
    const tail = frameLine(`${buffer}${decoder.decode()}`, limits.maxLineBytes)
    if (tail !== null) yield tail
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

/** 代理在上游事件前插入自己的 provenance：来源与获取时间只能由服务端断言。 */
export async function* withTspAnalysisProvenance(
  provenance: TspAnalysisProvenance,
  events: AsyncIterable<TspAnalysisEvent>,
): AsyncGenerator<TspAnalysisEvent> {
  yield provenance
  yield* events
}

/** 事件流 → NDJSON 字节流，供代理路由逐行转发（不缓冲整段结论）。 */
export function encodeTspAnalysisNdjson(events: AsyncIterable<TspAnalysisEvent>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const iterator = events[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let next: IteratorResult<TspAnalysisEvent>
      try {
        next = await iterator.next()
      } catch {
        controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'error', message: 'TSP 轮动分析流中断' })}\n`))
        controller.close()
        return
      }
      if (next.done === true) {
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(`${JSON.stringify(next.value)}\n`))
    },
    cancel() {
      return iterator.return === undefined ? undefined : iterator.return().then(() => undefined, () => undefined)
    },
  })
}

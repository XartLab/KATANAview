// 通用 TSP 分析流的契约：NDJSON 行解析、增量累积与四态结算。五条上游流（板块轮动、大盘复盘、
// 个股四维、财务解读、策略 AI 构建）的 delta / error 完全一致，只有 meta 的字段各不相同，
// 因此解码器、累积器、结算器与体积/超时上限都只有一份，每条流只声明自己的字段（meta 与
// provenance 各自能给出其中一部分）。策略构建流多一条**携带载荷的终止事件 result**，
// 由流自己声明 parseResult 才生效，其余四条不受影响。本模块是纯的：没有网络层、没有上游地址。
// 上游访问归 lib/data-management-service.ts，浏览器只访问 app/api/data-management 代理，
// 代理按本模块的事件形状重新序列化后再流式转发。
//
// 事件形状（每行一个 JSON）：
//   provenance 由代理插入：来源、获取时间、请求参数——让面板能显示结论建立在哪些数据、
//   截止到什么时间；meta / delta / error / done 来自上游；invalid / truncated 是解码器
//   对非法行与体积上限的显式信号，非法行只计丢弃数，不使整条流失败。
//
// 与其余 TSP 读的区别：分析没有"记录"，四态由已接收文本、丢弃数、中断与完成信号推出，
// 但 dropped > 0 一律 partial 的约定与 lib/tsp-envelope.ts 完全一致。

import type { TspReadStatus } from './tsp-envelope'
import {
  parseTspStockLevelRecords,
  parseTspStockLevels,
  type TspSectorKind,
  type TspStockLevel,
} from './tsp-market-flow'

const KIB = 1024

/** 四条分析流共用的体积与超时上限：LLM 流远长于普通读，超时单独放宽。 */
export const TSP_ANALYSIS_LIMITS = {
  /** 单行上限：超长行按非法行丢弃，不撑爆内存也不使整条流失败。 */
  maxLineBytes: 16 * KIB,
  /** 整条流上限：超出即停止读取，已接收部分保留（partial）。 */
  maxStreamBytes: 1_024 * KIB,
  /** 累积文本上限：超出后停止追加并标记截断。 */
  maxTextLength: 200_000,
  timeoutMs: 180_000,
} as const

const MAX_DELTA_LENGTH = 4_000
/** 摘要上限：个股摘要要列 11 个类别各 2 个价位，比轮动矩阵摘要长得多，卡太紧会把整段判非法。 */
const MAX_SUMMARY_LENGTH = 1_000
const MAX_MESSAGE_LENGTH = 200
const MAX_SOURCE_LENGTH = 120
const MAX_SYMBOL_LENGTH = 20
const MAX_EMOTION_LABEL_LENGTH = 20
const MAX_EMOTION_SCORE = 100
const MAX_FINANCIAL_PERIODS = 1_000_000
const MIN_LOOKBACK_DAYS = 7
const MAX_LOOKBACK_DAYS = 30
const MAX_INDUSTRY_LEVEL = 3
const MAX_STRATEGY_ID_LENGTH = 80
const MAX_STRATEGY_CODE_LENGTH = 200_000
const MAX_BUILD_STEP = 2
const TRADING_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function boundedText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length > 0 && text.length <= maxLength ? text : null
}

function boundedInteger(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null
}

/**
 * 一条分析流的声明：上游路径、来源标注、丢弃注记里的记录名、共用上限，以及流特定字段的
 * 初值与两个解析器。流特定字段一律可空且初值为 null——「上游没给」与「上游给了非法值」都
 * 收敛成 null，面板据此显式降级而不是把缺失当成 0 或空串。
 */
export type TspAnalysisStream<F extends object> = {
  path: string
  source: string
  recordLabel: string
  maxLineBytes: number
  maxStreamBytes: number
  maxTextLength: number
  timeoutMs: number
  emptyFields: F
  /** meta 的单个字段非法不丢整条事件：各字段各自缺省为 null。 */
  parseMeta: (fields: Record<string, unknown>) => Partial<F>
  /** provenance 的流特定字段：来源断言必须完整，任一必填字段非法即整行非法。 */
  parseRequest: (fields: Record<string, unknown>) => Partial<F> | null
  /**
   * 可选：上游以一条携带载荷的终止事件收尾（策略构建流的 `result`，带 valid / code / error），
   * 而不是空的 `done`。不声明的流沿用原行为——`result` 行仍算非法，计一次丢弃。
   */
  parseResult?: (fields: Record<string, unknown>) => Partial<F>
}

/** 轮动：provenance 给维度/回看天数/行业层级，meta 给矩阵摘要与天数。 */
export type TspRotationAnalysisFields = {
  dimension: TspSectorKind | null
  days: number | null
  level: number | null
  /** 上游 meta 给出的数据摘要——分析引用了哪些数据。 */
  summary: string | null
}

/** 大盘复盘：meta 另给情绪分与情绪标签（0~100 与强势/偏暖/震荡/偏冷/冰点）。 */
export type TspRecapAnalysisFields = {
  asOf: string | null
  emotionScore: number | null
  emotionLabel: string | null
  summary: string | null
}

/** 个股四维：meta 的 levels 与 /api/stock-analysis/levels 同形（按类别分组），展平后带 category。 */
export type TspStockAnalysisFields = {
  symbol: string | null
  summary: string | null
  levels: TspStockLevel[] | null
  close: number | null
}

/** 财务解读：periods 是上游读到的财务总行数（五表合计）。 */
export type TspFinancialAnalysisFields = {
  symbol: string | null
  summary: string | null
  periods: number | null
}


/**
 * meta 取值：同一个解码器要吃两种线路——上游的原始行（键是 snake_case）与代理按本模块事件
 * 形状重新序列化后的行（键是本模块的字段名）。两个键都认，往返后 meta 字段才不会丢。
 */
function metaField(fields: Record<string, unknown>, upstreamKey: string, fieldKey: string): unknown {
  return fields[upstreamKey] ?? fields[fieldKey]
}

/** 上游给按类别分组的对象，代理回传的是已展平的记录数组——两种形状都要能还原。 */
function analysisLevels(value: unknown): TspStockLevel[] | null {
  return Array.isArray(value) ? parseTspStockLevelRecords(value) : (parseTspStockLevels(value)?.records ?? null)
}

export const TSP_ROTATION_ANALYSIS: TspAnalysisStream<TspRotationAnalysisFields> = {
  path: '/api/rps/rotation-analyze',
  source: 'TSP 轮动 AI 分析 · A 股研究数据',
  recordLabel: '轮动分析',
  ...TSP_ANALYSIS_LIMITS,
  emptyFields: { dimension: null, days: null, level: null, summary: null },
  parseMeta: (fields) => ({
    days: boundedInteger(fields.days, MIN_LOOKBACK_DAYS, MAX_LOOKBACK_DAYS),
    summary: boundedText(fields.summary, MAX_SUMMARY_LENGTH),
  }),
  parseRequest: (fields) => {
    const dimension = fields.dimension === 'concept' || fields.dimension === 'industry' ? fields.dimension : null
    const days = boundedInteger(fields.days, MIN_LOOKBACK_DAYS, MAX_LOOKBACK_DAYS)
    if (dimension === null || days === null) return null
    return { dimension, days, level: boundedInteger(fields.level, 1, MAX_INDUSTRY_LEVEL) }
  },
}

export const TSP_RECAP_ANALYSIS: TspAnalysisStream<TspRecapAnalysisFields> = {
  path: '/api/market-recap/analyze',
  source: 'TSP 大盘复盘 AI 分析 · A 股研究数据',
  recordLabel: '复盘分析',
  ...TSP_ANALYSIS_LIMITS,
  emptyFields: { asOf: null, emotionScore: null, emotionLabel: null, summary: null },
  // 复盘可以不带截止日期（上游取最近一个交易日），因此 provenance 的 asOf 允许为 null。
  parseMeta: (fields) => {
    const asOf = metaField(fields, 'as_of', 'asOf')
    return {
      asOf: typeof asOf === 'string' && TRADING_DATE_RE.test(asOf) ? asOf : null,
      emotionScore: boundedInteger(metaField(fields, 'emotion_score', 'emotionScore'), 0, MAX_EMOTION_SCORE),
      emotionLabel: boundedText(metaField(fields, 'emotion_label', 'emotionLabel'), MAX_EMOTION_LABEL_LENGTH),
      summary: boundedText(fields.summary, MAX_SUMMARY_LENGTH),
    }
  },
  parseRequest: (fields) => ({
    asOf: typeof fields.asOf === 'string' && TRADING_DATE_RE.test(fields.asOf) ? fields.asOf : null,
  }),
}

export const TSP_STOCK_ANALYSIS: TspAnalysisStream<TspStockAnalysisFields> = {
  path: '/api/stock-analysis/analyze',
  source: 'TSP 个股四维 AI 分析 · A 股研究数据',
  recordLabel: '个股分析',
  ...TSP_ANALYSIS_LIMITS,
  emptyFields: { symbol: null, summary: null, levels: null, close: null },
  parseMeta: (fields) => ({
    symbol: boundedText(fields.symbol, MAX_SYMBOL_LENGTH),
    summary: boundedText(fields.summary, MAX_SUMMARY_LENGTH),
    levels: analysisLevels(fields.levels),
    close: typeof fields.close === 'number' && Number.isFinite(fields.close) ? fields.close : null,
  }),
  parseRequest: (fields) => {
    const symbol = boundedText(fields.symbol, MAX_SYMBOL_LENGTH)
    return symbol === null ? null : { symbol }
  },
}

export const TSP_FINANCIAL_ANALYSIS: TspAnalysisStream<TspFinancialAnalysisFields> = {
  path: '/api/financials/analyze',
  source: 'TSP 财务解读 AI 分析 · A 股研究数据',
  recordLabel: '财务分析',
  ...TSP_ANALYSIS_LIMITS,
  emptyFields: { symbol: null, summary: null, periods: null },
  parseMeta: (fields) => ({
    symbol: boundedText(fields.symbol, MAX_SYMBOL_LENGTH),
    summary: boundedText(fields.summary, MAX_SUMMARY_LENGTH),
    periods: boundedInteger(fields.periods, 0, MAX_FINANCIAL_PERIODS),
  }),
  parseRequest: (fields) => {
    const symbol = boundedText(fields.symbol, MAX_SYMBOL_LENGTH)
    return symbol === null ? null : { symbol }
  },
}

/**
 * 策略 AI 构建：与四条分析流同一套 NDJSON 协议，但**终止事件是 `result` 而不是 `done`**，
 * 且 result 携带上游对生成代码的判定（valid / code / error）。代码只透传给面板与
 * `/api/strategies/code/{validate,save}`，seam 一行都不解析、不执行。
 */
export type TspStrategyBuildFields = {
  strategyId: string | null
  step: number | null
  valid: boolean | null
  code: string | null
  error: string | null
}

export const TSP_STRATEGY_BUILD: TspAnalysisStream<TspStrategyBuildFields> = {
  path: '/api/strategies/build/stream',
  source: 'TSP 策略 AI 构建 · A 股研究数据',
  recordLabel: '策略构建',
  ...TSP_ANALYSIS_LIMITS,
  // 生成的策略代码比分析正文长：正文上限沿用共用值，代码走 result 的独立上限。
  emptyFields: { strategyId: null, step: null, valid: null, code: null, error: null },
  parseMeta: (fields) => ({
    strategyId: boundedText(metaField(fields, 'strategy_id', 'strategyId'), MAX_STRATEGY_ID_LENGTH),
    step: boundedInteger(fields.step, 1, MAX_BUILD_STEP),
  }),
  parseRequest: (fields) => {
    const step = boundedInteger(fields.step, 1, MAX_BUILD_STEP)
    return step === null ? null : { step, strategyId: boundedText(fields.strategyId, MAX_STRATEGY_ID_LENGTH) }
  },
  parseResult: (fields) => ({
    valid: typeof fields.valid === 'boolean' ? fields.valid : null,
    // 代码原样保留：boundedText 会 trim，把末尾换行吃掉就与上游落盘的文件不一致了。
    code:
      typeof fields.code === 'string' && fields.code.length > 0 && fields.code.length <= MAX_STRATEGY_CODE_LENGTH
        ? fields.code
        : null,
    // 上游校验不过时 error 是唯一的诊断依据，必须原样带到面板。
    error: boundedText(fields.error, MAX_SUMMARY_LENGTH),
  }),
}

export const TSP_ROTATION_ANALYSIS_SOURCE = TSP_ROTATION_ANALYSIS.source

export type TspAnalysisProvenance<F extends object = TspRotationAnalysisFields> = {
  type: 'provenance'
  source: string
  fetchedAt: number
} & Partial<F>

export type TspAnalysisEvent<F extends object = TspRotationAnalysisFields> =
  | TspAnalysisProvenance<F>
  | ({ type: 'meta' } & Partial<F>)
  | { type: 'delta'; content: string }
  | { type: 'error'; message: string }
  | { type: 'done' }
  /** 携带载荷的终止事件：字段进状态，并等价于收到 done。只有声明了 parseResult 的流会产生。 */
  | ({ type: 'result' } & Partial<F>)
  /** 非法或超长行：计入丢弃数，被跳过。 */
  | { type: 'invalid' }
  /** 超过体积上限：停止读取，已接收部分保留。 */
  | { type: 'truncated' }

export type TspAnalysisState<F extends object = TspRotationAnalysisFields> = {
  /** 已接收的分析正文（增量拼接）。 */
  text: string
  source: string
  /** 丢弃注记里的记录名，随流声明进入状态：结算不必再知道自己在结算哪条流。 */
  recordLabel: string
  /** 数据截止时间；错误态没有截止时间。 */
  fetchedAt: number | null
  dropped: number
  /** 上游是否显式收尾。 */
  completed: boolean
  /** 上游 error 事件的原因。 */
  failure: string | null
  truncated: boolean
} & F

export type TspAnalysisResult<F extends object = TspRotationAnalysisFields> = TspAnalysisState<F> & {
  status: TspReadStatus
  warning?: string
  error?: string
}

/** 单行 → 事件；null 表示格式非法（调用方计一次丢弃）。 */
export function parseTspAnalysisLine<F extends object>(
  line: string,
  stream: TspAnalysisStream<F>,
): TspAnalysisEvent<F> | null {
  let payload: unknown
  try {
    payload = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null
  const fields = payload as Record<string, unknown>
  switch (fields.type) {
    case 'provenance': {
      const source = boundedText(fields.source, MAX_SOURCE_LENGTH)
      const fetchedAt = typeof fields.fetchedAt === 'number' && Number.isFinite(fields.fetchedAt) ? fields.fetchedAt : null
      const request = stream.parseRequest(fields)
      if (source === null || fetchedAt === null || request === null) return null
      return { type: 'provenance', source, fetchedAt, ...request }
    }
    case 'meta':
      return { type: 'meta', ...stream.parseMeta(fields) }
    case 'delta': {
      const content = typeof fields.content === 'string' && fields.content.length <= MAX_DELTA_LENGTH ? fields.content : null
      return content === null ? null : { type: 'delta', content }
    }
    case 'error':
      return { type: 'error', message: boundedText(fields.message, MAX_MESSAGE_LENGTH) ?? `TSP ${stream.recordLabel}失败` }
    case 'done':
      return { type: 'done' }
    case 'result':
      // 只有声明了 parseResult 的流认这条；其余流照旧当非法行。
      return stream.parseResult === undefined ? null : { type: 'result', ...stream.parseResult(fields) }
    case 'truncated':
      return { type: 'truncated' }
    default:
      return null
  }
}

export function initialTspAnalysisState<F extends object = TspRotationAnalysisFields>(
  // 默认是轮动流：既有 AI 分析面板按无参调用，泛化后行为不变。
  stream: TspAnalysisStream<F> = TSP_ROTATION_ANALYSIS as unknown as TspAnalysisStream<F>,
): TspAnalysisState<F> {
  return {
    text: '',
    source: stream.source,
    recordLabel: stream.recordLabel,
    fetchedAt: null,
    dropped: 0,
    completed: false,
    failure: null,
    truncated: false,
    ...stream.emptyFields,
  }
}

/**
 * 事件里属于流特定字段的部分：信封字段（类型、来源、时间）不进状态的字段区。
 * meta 的 null 表示上游这次没给该字段，跳过后不会覆盖 provenance 已断言的同名字段。
 */
function streamFields(event: object, keepNull: boolean): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(event).filter(
      ([key, value]) => key !== 'type' && key !== 'source' && key !== 'fetchedAt' && (keepNull || value !== null),
    ),
  )
}

export function reduceTspAnalysisEvent<F extends object>(
  state: TspAnalysisState<F>,
  event: TspAnalysisEvent<F>,
): TspAnalysisState<F> {
  switch (event.type) {
    case 'provenance':
      return {
        ...state,
        source: event.source,
        fetchedAt: event.fetchedAt,
        ...streamFields(event, true),
      }
    case 'meta':
      return { ...state, ...streamFields(event, false) }
    case 'delta': {
      if (state.text.length >= TSP_ANALYSIS_LIMITS.maxTextLength) return { ...state, truncated: true }
      const text = `${state.text}${event.content}`.slice(0, TSP_ANALYSIS_LIMITS.maxTextLength)
      return { ...state, text, truncated: state.truncated || text.length >= TSP_ANALYSIS_LIMITS.maxTextLength }
    }
    case 'result':
      // 载荷进状态，同时收尾：上游发完 result 就结束，不会再补一条 done。
      return { ...state, ...streamFields(event, false), completed: true }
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
export function settleTspAnalysis<F extends object>(state: TspAnalysisState<F>): TspAnalysisResult<F> {
  const interrupted = state.failure === null && !state.completed
  const notes: string[] = []
  if (state.dropped > 0) notes.push(`已丢弃 ${state.dropped} 条非法${state.recordLabel}记录`)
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

function frameLine<F extends object>(line: string, stream: TspAnalysisStream<F>): TspAnalysisEvent<F> | null {
  const trimmed = line.trim()
  // 空行是 NDJSON 的合法分隔，不计丢弃。
  if (trimmed.length === 0) return null
  if (trimmed.length > stream.maxLineBytes) return { type: 'invalid' }
  return parseTspAnalysisLine(trimmed, stream) ?? { type: 'invalid' }
}

export type TspAnalysisStreamLimits = { maxLineBytes: number; maxStreamBytes: number }

/**
 * NDJSON 字节流 → 事件流。行边界跨 chunk 拼接，非法行降级成 invalid 事件继续读，
 * 传输异常直接结束（调用方按"未收到 done"结算成 partial 或 error）。
 * 第二个参数传整条流的声明；只传上限时沿用轮动流的字段解析（上限用于测试注入）。
 */
export async function* decodeTspAnalysisStream<F extends object = TspRotationAnalysisFields>(
  stream: ReadableStream<Uint8Array>,
  spec: TspAnalysisStream<F> | TspAnalysisStreamLimits = TSP_ROTATION_ANALYSIS,
): AsyncGenerator<TspAnalysisEvent<F>> {
  const declaration = ('parseMeta' in spec ? spec : { ...TSP_ROTATION_ANALYSIS, ...spec }) as TspAnalysisStream<F>
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let bytes = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (chunk.value === undefined) continue
      bytes += chunk.value.byteLength
      if (bytes > declaration.maxStreamBytes) {
        yield { type: 'truncated' }
        return
      }
      buffer += decoder.decode(chunk.value, { stream: true })
      for (let newline = buffer.indexOf('\n'); newline >= 0; newline = buffer.indexOf('\n')) {
        const event = frameLine(buffer.slice(0, newline), declaration)
        buffer = buffer.slice(newline + 1)
        if (event !== null) yield event
      }
      // 迟迟不换行的超长行：丢弃缓冲，避免无界增长。
      if (buffer.length > declaration.maxLineBytes) {
        buffer = ''
        yield { type: 'invalid' }
      }
    }
    const tail = frameLine(`${buffer}${decoder.decode()}`, declaration)
    if (tail !== null) yield tail
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

/** 代理在上游事件前插入自己的 provenance：来源与获取时间只能由服务端断言。 */
export async function* withTspAnalysisProvenance<F extends object>(
  provenance: TspAnalysisProvenance<F>,
  events: AsyncIterable<TspAnalysisEvent<F>>,
): AsyncGenerator<TspAnalysisEvent<F>> {
  yield provenance
  yield* events
}

/** 事件流 → NDJSON 字节流，供代理路由逐行转发（不缓冲整段结论）。 */
export function encodeTspAnalysisNdjson<F extends object>(events: AsyncIterable<TspAnalysisEvent<F>>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const iterator = events[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let next: IteratorResult<TspAnalysisEvent<F>>
      try {
        next = await iterator.next()
      } catch {
        controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'error', message: 'TSP 分析流中断' })}\n`))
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

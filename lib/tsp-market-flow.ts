// TSP ths-concepts 低频研究数据契约。
// 该模块只接受固定的服务端上游，不向浏览器暴露任意 URL 配置。

export const TSP_CONCEPTS_SOURCE = 'TSP ths-concepts · 低频研究数据'
export const TSP_CONCEPTS_URL = 'https://shy313.com/api/plugins/market_flow/exports/ths-concepts'
export const TSP_CONCEPTS_CACHE_TTL_MS = 5 * 60_000
export const TSP_CONCEPTS_TIMEOUT_MS = 5_000

export type TspConceptRecord = {
  symbol: string
  name: string
  concepts: string[]
}

export type TspConceptStatus = 'ok' | 'empty' | 'partial' | 'error'

export type TspConceptResult = {
  records: TspConceptRecord[]
  fetchedAt: number | null
  source: string
  status: TspConceptStatus
  dropped: number
  warning?: string
  error?: string
}

export type TspConceptParseResult = {
  records: TspConceptRecord[]
  dropped: number
}

const CN_SYMBOL_RE = /^\d{6}\.(?:SS|SH|SZ|BJ)$/
const HK_SYMBOL_RE = /^\d{4,5}\.HK$/
const US_SYMBOL_RE = /^[A-Z]{1,5}(?:\.[A-Z])?$/

/** 交易品种代码必须含交易场所后缀；美股代码是唯一不要求后缀的标准格式。 */
export function isStandardInstrumentCode(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const symbol = value.trim()
  return CN_SYMBOL_RE.test(symbol) || HK_SYMBOL_RE.test(symbol) || US_SYMBOL_RE.test(symbol)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseRecord(value: unknown): TspConceptRecord | null {
  if (!isRecord(value)) return null
  const sourceSymbol = typeof value.symbol === 'string' ? value.symbol.trim().toUpperCase() : ''
  const symbol = sourceSymbol.replace(/\.SH$/, '.SS')
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  if (
    !isStandardInstrumentCode(symbol) ||
    !name ||
    !Array.isArray(value.concepts) ||
    !value.concepts.every((item) => typeof item === 'string')
  ) {
    return null
  }

  const concepts = [
    ...new Set(
      value.concepts
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ]
  if (concepts.length === 0) return null
  return { symbol, name, concepts }
}

/** 校验 TSP 原始数组；非法记录被丢弃，合法记录原样保留并去重概念标签。 */
export function parseTspConceptRecords(input: unknown): TspConceptParseResult {
  if (!Array.isArray(input)) return { records: [], dropped: 1 }
  const records: TspConceptRecord[] = []
  let dropped = 0
  for (const value of input) {
    const record = parseRecord(value)
    if (record) records.push(record)
    else dropped += 1
  }
  return { records, dropped }
}

/** 供面板/调用方校验代理返回的 envelope，避免把 fixture 或未知形状当成 TSP 数据。 */
export function isTspConceptResult(value: unknown): value is TspConceptResult {
  if (!isRecord(value) || !Array.isArray(value.records)) return false
  if (
    typeof value.source !== 'string' ||
    (value.status !== 'ok' && value.status !== 'empty' && value.status !== 'partial' && value.status !== 'error') ||
    (value.fetchedAt !== null && (typeof value.fetchedAt !== 'number' || !Number.isFinite(value.fetchedAt))) ||
    typeof value.dropped !== 'number' ||
    !Number.isInteger(value.dropped) ||
    value.dropped < 0
  ) {
    return false
  }
  return value.records.every((record) => parseRecord(record) !== null)
}

let cache: { result: TspConceptResult; expiresAt: number } | null = null

export function resetTspConceptCache(): void {
  cache = null
}

function makeResult(parse: TspConceptParseResult, fetchedAt: number): TspConceptResult {
  const status: TspConceptStatus = parse.dropped > 0 ? 'partial' : parse.records.length === 0 ? 'empty' : 'ok'
  return {
    records: parse.records,
    fetchedAt,
    source: TSP_CONCEPTS_SOURCE,
    status,
    dropped: parse.dropped,
    ...(parse.dropped > 0 ? { warning: `已丢弃 ${parse.dropped} 条非法概念成分记录` } : {}),
  }
}

function makeError(error: string): TspConceptResult {
  return {
    records: [],
    fetchedAt: null,
    source: TSP_CONCEPTS_SOURCE,
    status: 'error',
    dropped: 0,
    error,
  }
}

/**
 * 读取固定 TSP 上游并在服务端做 5 分钟有限缓存。
 * fetcher/now 参数仅用于确定性测试，不改变上游地址或客户端契约。
 */
export async function readTspConcepts(
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<TspConceptResult> {
  const current = now()
  if (cache && cache.expiresAt > current) return cache.result

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), TSP_CONCEPTS_TIMEOUT_MS)
  try {
    const response = await fetcher(TSP_CONCEPTS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) return makeError(`TSP 接口返回 HTTP ${response.status}`)
    const payload: unknown = await response.json()
    if (!Array.isArray(payload)) return makeError('TSP 接口返回格式无效')
    const result = makeResult(parseTspConceptRecords(payload), current)
    cache = { result, expiresAt: current + TSP_CONCEPTS_CACHE_TTL_MS }
    return result
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return makeError('TSP 接口请求超时')
    return makeError(error instanceof Error ? error.message : 'TSP 接口请求失败')
  } finally {
    clearTimeout(timeout)
  }
}

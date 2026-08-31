// vectorbt.pro FastAPI 客户端 —— 对接真实回测服务（契约字段名与 lib/vbt-data.ts 严格镜像）。
// 服务不可用时，调用方（各 vbt-* 面板）应捕获 VbtClientError 并回退至 lib/vbt-data.ts 的
// generateVbt* 演示数据生成器。本模块只负责请求/超时/健康检查，不做任何回退逻辑本身。

import type {
  VbtMaeMfePoint,
  VbtMonthlyRow,
  VbtSeriesPoint,
  VbtStats,
  VbtSweepCell,
  VbtTradeRecord,
} from './vbt-data'

/* ---------- 基础配置 ---------- */

const VBT_BASE_URL =
  (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_VBT_API) || 'http://127.0.0.1:8412'

const BACKTEST_TIMEOUT_MS = 15_000 // 首次 numba JIT 编译可能较慢
const SWEEP_TIMEOUT_MS = 30_000
const HEALTH_TIMEOUT_MS = 4_000
const HEALTH_CACHE_MS = 30_000

export type VbtDataSource = 'vbt' | 'fixture'

/** Explicit label for locally generated VBT fallback data; never imply a live provider. */
export const VBT_FIXTURE_LABEL = 'SYNTHETIC FIXTURE'

/** Underlying market data feed actually used by the vbt.pro service for a response. */
export type VbtDataFeed = 'binance' | 'yahoo' | 'synthetic'

const DATA_SOURCE_LABELS: Record<VbtDataFeed, string> = {
  binance: '币安',
  yahoo: '雅虎',
  synthetic: '合成',
}

/** Chinese label for a service-reported `data_source` feed, for panel badges. */
export function dataSourceLabel(ds: VbtDataFeed | undefined): string | undefined {
  return ds ? DATA_SOURCE_LABELS[ds] : undefined
}
/** Single source of truth for VBT panel provenance badges. */
export function formatVbtSourceLabel(source: VbtDataSource, dataSource?: VbtDataFeed): string {
  if (source === 'fixture') return VBT_FIXTURE_LABEL
  const feedLabel = dataSourceLabel(dataSource)
  return `引擎 vbt.pro${feedLabel ? ` · ${feedLabel}` : ''}`
}

export class VbtClientError extends Error {
  readonly cause_kind: 'network' | 'timeout' | 'http' | 'parse'
  readonly status?: number

  constructor(message: string, cause_kind: VbtClientError['cause_kind'], status?: number) {
    super(message)
    this.name = 'VbtClientError'
    this.cause_kind = cause_kind
    this.status = status
  }
}

/* ---------- 请求契约类型 ---------- */

export type VbtBacktestRequest = {
  symbol: string
  strategy?: string
  params?: Record<string, unknown>
  bars?: number
  init_cash?: number
}

export type VbtBacktestResponse = {
  source: 'vbt'
  data_source?: VbtDataFeed
  stats: VbtStats
  trades: VbtTradeRecord[]
  equity: VbtSeriesPoint[]
  underwater: VbtSeriesPoint[]
  monthly: VbtMonthlyRow[]
  mae_mfe: VbtMaeMfePoint[]
}

export type VbtSweepRequest = {
  symbol: string
  strategy?: string
  x_name: string
  y_name: string
  x_values: number[]
  y_values: number[]
  bars?: number
}

export type VbtSweepResponse = {
  source: 'vbt'
  data_source?: VbtDataFeed
  cells: VbtSweepCell[]
}

export type VbtHealthResponse = {
  status: 'ok' | string
  engine: string
  version: string
}

/* ---------- 内部：带超时的 fetch ---------- */

async function fetchWithTimeout(
  path: string,
  init: RequestInit & { timeoutMs: number },
): Promise<Response> {
  const { timeoutMs, ...rest } = init
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${VBT_BASE_URL}${path}`, { ...rest, signal: controller.signal })
    return res
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new VbtClientError(`vbt.pro 请求超时: ${path}`, 'timeout')
    }
    throw new VbtClientError(`vbt.pro 网络错误: ${path} — ${(err as Error)?.message ?? err}`, 'network')
  } finally {
    clearTimeout(timer)
  }
}

async function parseJson<T>(res: Response, path: string): Promise<T> {
  if (!res.ok) {
    throw new VbtClientError(`vbt.pro 返回非 200: ${path} (${res.status})`, 'http', res.status)
  }
  try {
    return (await res.json()) as T
  } catch (err) {
    throw new VbtClientError(`vbt.pro 响应解析失败: ${path} — ${(err as Error)?.message ?? err}`, 'parse')
  }
}

/* ---------- 健康检查（模块级 memo，30s 缓存，避免面板并发/重挂时打爆服务） ---------- */

let healthCache: { value: boolean; at: number } | null = null
let healthInflight: Promise<boolean> | null = null

export async function checkVbtHealth(): Promise<boolean> {
  const now = Date.now()
  if (healthCache && now - healthCache.at < HEALTH_CACHE_MS) return healthCache.value
  if (healthInflight) return healthInflight

  healthInflight = (async () => {
    try {
      const res = await fetchWithTimeout('/health', { method: 'GET', timeoutMs: HEALTH_TIMEOUT_MS })
      if (!res.ok) throw new VbtClientError(`health ${res.status}`, 'http', res.status)
      const body = await parseJson<VbtHealthResponse>(res, '/health')
      const ok = body.status === 'ok'
      healthCache = { value: ok, at: Date.now() }
      return ok
    } catch {
      healthCache = { value: false, at: Date.now() }
      return false
    } finally {
      healthInflight = null
    }
  })()

  return healthInflight
}

/** 测试/手动刷新用：清空健康检查缓存。 */
export function invalidateVbtHealthCache(): void {
  healthCache = null
}

/* ---------- 回测 / 扫描 ---------- */

export async function fetchVbtBacktest(
  symbol: string,
  opts?: Partial<Omit<VbtBacktestRequest, 'symbol'>>,
): Promise<VbtBacktestResponse> {
  const body: VbtBacktestRequest = {
    symbol,
    strategy: opts?.strategy ?? 'ma_cross',
    params: opts?.params ?? {},
    bars: opts?.bars ?? 365,
    init_cash: opts?.init_cash ?? 100_000,
  }

  const res = await fetchWithTimeout('/backtest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: BACKTEST_TIMEOUT_MS,
  })
  const parsed = await parseJson<VbtBacktestResponse>(res, '/backtest')
  if (parsed.source !== 'vbt') {
    throw new VbtClientError('vbt.pro /backtest 响应缺少 source=vbt 标记', 'parse')
  }
  return parsed
}

export async function fetchVbtSweep(req: VbtSweepRequest): Promise<VbtSweepResponse> {
  const body: VbtSweepRequest = {
    symbol: req.symbol,
    strategy: req.strategy ?? 'ma_cross',
    x_name: req.x_name,
    y_name: req.y_name,
    x_values: req.x_values,
    y_values: req.y_values,
    bars: req.bars ?? 365,
  }

  const res = await fetchWithTimeout('/sweep', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: SWEEP_TIMEOUT_MS,
  })
  const parsed = await parseJson<VbtSweepResponse>(res, '/sweep')
  if (parsed.source !== 'vbt') {
    throw new VbtClientError('vbt.pro /sweep 响应缺少 source=vbt 标记', 'parse')
  }
  return parsed
}

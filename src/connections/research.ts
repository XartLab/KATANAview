// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { ServiceEndpoint } from './local-service'
import { serviceLink } from './service-sources'

// 研究工作流（M3，#1993）：脚本回测与脚本扫描都在本机服务里跑同一份运行时（决策记录 2026-11-15「脚本策略接口」；
// 接口形状见 packages/service/src/research/route.ts 的文件头）。服务的包不进前端依赖图，响应的形状在这里自己校验。
// 地址与 token 用行情链路的那一份（serviceLink）：扫描取 K 线的范围就是面板看到行情的那个范围（测试车道里是车道的）。

export type StrategySettingsIn = {
  initial_capital: number
  commission_percent: number
  slippage_ticks: number
  qty_type: 'fixed' | 'percent_of_equity' | 'cash'
  qty_value: number
}

/** 一笔交易（形状同执行包的 StrategyTrade，字段照 KatanaUI StrategyReport 的 ReportTrade）。 */
export type BacktestTrade = {
  id: number
  side: 'long' | 'short'
  signal: number
  exitSignal: number | null
  entryBar: number
  entryTime: number
  entryPrice: number
  exitBar: number | null
  exitTime: number | null
  exitPrice: number | null
  quantity: number
  commission: number
  pnl: number
  maxRunup: number
  maxDrawdown: number
  open: boolean
}

export type BacktestFill = {
  bar: number
  time: number
  side: 'buy' | 'sell'
  qty: number
  price: number
  commission: number
  trade: number
  role: 'entry' | 'exit'
}

/** 没下单或没成交完的意图（形状同执行包的 StrategyResult.skipped）：量一直不够（数据源没给成交量）时是 unfilled。 */
export type BacktestSkip = { bar: number; reason: 'zero-qty' | 'last-bar' | 'unfilled' }

export type BacktestResult = {
  trades: BacktestTrade[]
  fills: BacktestFill[]
  equity: number[]
  skipped: BacktestSkip[]
}

export type ScanRow =
  | { symbol: string; time: number; values: (number | null)[]; previous: (number | null)[] }
  | { symbol: string; error: string }

/** absent：没连上本机服务；network：请求没发出去或断了（都该等链路恢复再试）；script：脚本编译不过或超时；failed：服务回了错（4xx / 5xx、形状不对）。 */
export type ResearchReply<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'absent' | 'network' | 'script' | 'failed'; message: string }

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isNumOrNull = (value: unknown) => value === null || isNum(value)

const SKIP_REASONS: readonly string[] = ['zero-qty', 'last-bar', 'unfilled']
const isSkip = (value: unknown): value is BacktestSkip =>
  isRecord(value) && isNum(value.bar) && typeof value.reason === 'string' && SKIP_REASONS.includes(value.reason)

function isTrade(value: unknown): value is BacktestTrade {
  if (!isRecord(value)) return false
  return (
    (value.side === 'long' || value.side === 'short') &&
    [
      'id',
      'signal',
      'entryBar',
      'entryTime',
      'entryPrice',
      'quantity',
      'commission',
      'pnl',
      'maxRunup',
      'maxDrawdown',
    ].every((key) => isNum(value[key])) &&
    ['exitSignal', 'exitBar', 'exitTime', 'exitPrice'].every((key) => isNumOrNull(value[key])) &&
    typeof value.open === 'boolean'
  )
}

function isFill(value: unknown): value is BacktestFill {
  return (
    isRecord(value) &&
    (value.side === 'buy' || value.side === 'sell') &&
    (value.role === 'entry' || value.role === 'exit') &&
    ['bar', 'time', 'qty', 'price', 'commission', 'trade'].every((key) => isNum(value[key]))
  )
}

export function parseBacktest(value: unknown): BacktestResult | null {
  if (!isRecord(value)) return null
  const { trades, fills, equity, skipped } = value
  if (!Array.isArray(trades) || !trades.every(isTrade)) return null
  if (!Array.isArray(fills) || !fills.every(isFill)) return null
  if (!Array.isArray(equity) || !equity.every(isNum)) return null
  if (!Array.isArray(skipped) || !skipped.every(isSkip)) return null
  return { trades, fills, equity, skipped }
}

export function parseScan(value: unknown): ScanRow[] | null {
  if (!isRecord(value) || !Array.isArray(value.rows)) return null
  const rows: ScanRow[] = []
  for (const row of value.rows) {
    if (!isRecord(row) || typeof row.symbol !== 'string') return null
    if (typeof row.error === 'string') rows.push({ symbol: row.symbol, error: row.error })
    else if (
      isNum(row.time) &&
      Array.isArray(row.values) &&
      row.values.every(isNumOrNull) &&
      Array.isArray(row.previous) &&
      row.previous.every(isNumOrNull)
    )
      rows.push({
        symbol: row.symbol,
        time: row.time,
        values: row.values as (number | null)[],
        previous: row.previous as (number | null)[],
      })
    else return null
  }
  return rows
}

export function createResearchClient(
  endpoint: () => Promise<ServiceEndpoint | null> = async () => serviceLink.endpoint(),
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  async function post<T>(path: string, body: unknown, parse: (value: unknown) => T | null, signal?: AbortSignal) {
    const at = await endpoint()
    if (!at) return { ok: false, reason: 'absent', message: '' } as const
    try {
      const response = await fetchImpl(`${at.url}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {}),
      })
      const data: unknown = await response.json().catch(() => null)
      if (response.status === 422 && isRecord(data))
        return { ok: false, reason: 'script', message: typeof data.message === 'string' ? data.message : '' } as const
      const value = response.ok ? parse(data) : null
      if (value === null) return { ok: false, reason: 'failed', message: `HTTP ${response.status}` } as const
      return { ok: true, value } as const
    } catch (error) {
      return { ok: false, reason: 'network', message: error instanceof Error ? error.message : String(error) } as const
    }
  }

  return {
    /** 拿图上同一段 K 线跑一遍策略（K 线随请求交过去，标记与图上的根一一对得上）。 */
    backtest(
      request: {
        source: string
        slots: number
        inputs: number[]
        bars: readonly Bar[]
        strategy: StrategySettingsIn
        tickSize: string
        qtyStep: string
      },
      signal?: AbortSignal,
    ): Promise<ResearchReply<BacktestResult>> {
      const { bars, ...rest } = request
      return post(
        '/research/backtest',
        { ...rest, bars: bars.map((bar) => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume]) },
        parseBacktest,
        signal,
      )
    },
    /** 服务按品种自己取 K 线跑同一份脚本，交回最后两根每个输出的值。 */
    scan(
      request: {
        source: string
        slots: number
        inputs: number[]
        interval: string
        symbols: { source: string; symbol: string }[]
      },
      signal?: AbortSignal,
    ): Promise<ResearchReply<ScanRow[]>> {
      return post('/research/scan', request, parseScan, signal)
    },
  }
}

export const research = createResearchClient()

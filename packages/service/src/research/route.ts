// SPDX-License-Identifier: AGPL-3.0-only
// 研究工作流的 HTTP 接口（M3，#1993；决策记录 2026-11-15「脚本策略接口」），只给 ui 角色（agent 角色 403）：
//   POST /research/backtest  {source, slots, inputs, bars: [[time, open, high, low, close, volume], …], strategy, tickSize, qtyStep}
//                            → {trades, fills, equity, skipped}；脚本编译不过、超时 → 422 {error: 'script', message}
//   POST /research/scan      {source, slots, inputs, symbols: [{source, symbol}], interval}
//                            → {rows: [{symbol, time, values, previous} | {symbol, error}]}；values、previous 是最后一根与前一根每个输出槽的值（没值是 null）
// 回测的 K 线随请求交来（图上同一段，交易标记与图上的根一一对得上）；扫描由服务按品种自己取 K 线（这个人看得到的数据源，测试车道是车道的模拟行情）。
// 脚本与模拟成交都在 Worker 线程里跑（script-runner.ts，超时结束线程），成交交给执行包的回放撮合（simulateStrategy → matchBar），不碰任何账户。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { StrategyBar, StrategySettings } from '@katanaview/execution/strategy'
import type { Role } from '@katanaview/market/wire/trading'
import { BAR_FIELDS } from '@katanaview/script'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { SourceHub } from '../sources.ts'
import type { ScriptRunner } from './script-runner.ts'

export const RESEARCH_PATH = '/research'
/** 一次回测最多几根（起步值，待定，#2017）：0036 实测 10 万根 EMA 19 ms，卡的是请求体大小（2 万根约 1.2 MB 的 JSON）。 */
export const MAX_BACKTEST_BARS = 20_000
/** 一次扫描最多几个品种、每个品种取几根（起步值，待定，#2017）。 */
export const MAX_SCAN_SYMBOLS = 100
export const SCAN_BARS = 500
/** 请求体上限：2 万根 × 6 个数约 1.2 MB，加上源码（最多 32,000 字，见 definition.ts 的 MAX_SCRIPT_CHARS）。 */
const MAX_REQUEST = 4 * 1024 * 1024
/** 扫描时取一个品种的 K 线最多等多久（起步值，待定，#2017）：一个品种卡住不拖住整张表，超时的那行写原因。 */
const SCAN_FETCH_TIMEOUT = 15_000
/** 输出槽、参数的个数上限：同 definition.ts 的 MAX_OUTPUTS、MAX_INPUTS。 */
const MAX_SLOTS = 16
const MAX_INPUTS = 16
const MAX_SOURCE = 32_000
const QTY_TYPES = ['fixed', 'percent_of_equity', 'cash'] as const
const DECIMAL = /^\d+(\.\d+)?$/
const INTERVAL = /^[A-Za-z0-9]{1,8}$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

type ScriptJob = { source: string; slots: number; inputs: Float64Array }

function readJob(body: Record<string, unknown>): ScriptJob | null {
  const { source, slots, inputs } = body
  if (typeof source !== 'string' || source.length === 0 || source.length > MAX_SOURCE) return null
  if (!Number.isInteger(slots) || (slots as number) < 0 || (slots as number) > MAX_SLOTS) return null
  if (!Array.isArray(inputs) || inputs.length > MAX_INPUTS || !inputs.every(isFiniteNumber)) return null
  return { source, slots: slots as number, inputs: Float64Array.from(inputs) }
}

function readBars(value: unknown): StrategyBar[] | null {
  if (!Array.isArray(value) || value.length > MAX_BACKTEST_BARS) return null
  const bars: StrategyBar[] = []
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== BAR_FIELDS || !row.every(isFiniteNumber)) return null
    const [time, open, high, low, close, volume] = row as number[]
    if (bars.length > 0 && time <= bars[bars.length - 1]!.time) return null
    bars.push({ time, open, high, low, close, volume })
  }
  return bars
}

function readSettings(body: Record<string, unknown>): StrategySettings | null {
  const { strategy, tickSize, qtyStep } = body
  if (!isRecord(strategy) || typeof tickSize !== 'string' || typeof qtyStep !== 'string') return null
  if (!DECIMAL.test(tickSize) || !DECIMAL.test(qtyStep)) return null
  const { initial_capital, commission_percent, slippage_ticks, qty_type, qty_value } = strategy
  if (!isFiniteNumber(initial_capital) || initial_capital <= 0) return null
  if (!isFiniteNumber(commission_percent) || commission_percent < 0) return null
  if (!Number.isInteger(slippage_ticks) || (slippage_ticks as number) < 0) return null
  if (!QTY_TYPES.includes(qty_type as (typeof QTY_TYPES)[number])) return null
  if (!isFiniteNumber(qty_value) || qty_value <= 0) return null
  return {
    initialCapital: initial_capital,
    commissionPercent: commission_percent,
    slippageTicks: slippage_ticks as number,
    tickSize,
    qtyStep,
    qtyType: qty_type as StrategySettings['qtyType'],
    qtyValue: qty_value,
  }
}

const pack = (
  bars: readonly { time: number; open: number; high: number; low: number; close: number; volume: number }[],
) => {
  const out = new Float64Array(bars.length * BAR_FIELDS)
  bars.forEach((bar, index) =>
    out.set([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume], index * BAR_FIELDS),
  )
  return out
}

const valueAt = (column: Float64Array, index: number): number | null => {
  const value = index >= 0 ? column[index] : undefined
  return value === undefined || Number.isNaN(value) ? null : value
}

export async function routeResearch(
  runner: ScriptRunner | undefined,
  hub: SourceHub | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: Role,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== RESEARCH_PATH && !pathname.startsWith(`${RESEARCH_PATH}/`)) return false
  const reply = (status: number, body: unknown) => {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...cors,
    })
    response.end(JSON.stringify(body))
    return true
  }
  if (role !== 'ui') return reply(403, { error: 'forbidden' })
  if (!runner) return reply(404, { error: 'not_found' })
  if (pathname !== `${RESEARCH_PATH}/backtest` && pathname !== `${RESEARCH_PATH}/scan`)
    return reply(404, { error: 'not_found' })
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
  try {
    const body = await readJson(request, MAX_REQUEST)
    if (!isRecord(body)) return reply(400, { error: 'invalid' })
    const job = readJob(body)
    if (!job) return reply(400, { error: 'invalid', field: 'script' })

    if (pathname === `${RESEARCH_PATH}/backtest`) {
      const bars = readBars(body.bars)
      if (!bars) return reply(400, { error: 'invalid', field: 'bars' })
      const settings = readSettings(body)
      if (!settings) return reply(400, { error: 'invalid', field: 'strategy' })
      // 模拟成交也在脚本线程里跑（script-thread.ts），受同一个超时管住，不占服务的主线程。
      const run = await runner.backtest(job.source, pack(bars), job.slots, job.inputs, settings)
      if (!run.ok) return reply(422, { error: 'script', message: run.error })
      return reply(200, run.result)
    }

    // 扫描：挨个品种取 K 线、跑同一份脚本，交回最后两根的输出（条件在页面上判，上穿下穿要前一根）。
    const { symbols, interval } = body
    if (typeof interval !== 'string' || !INTERVAL.test(interval))
      return reply(400, { error: 'invalid', field: 'interval' })
    if (
      !Array.isArray(symbols) ||
      symbols.length > MAX_SCAN_SYMBOLS ||
      !symbols.every((item) => isRecord(item) && typeof item.source === 'string' && typeof item.symbol === 'string')
    )
      return reply(400, { error: 'invalid', field: 'symbols' })
    const scope = hub?.scope(principal)
    if (!scope) return reply(404, { error: 'not_found' })
    const rows: unknown[] = []
    for (const { source, symbol } of symbols as { source: string; symbol: string }[]) {
      const feed = scope.resolve(source, scope.clock)?.feed
      if (!feed) {
        rows.push({ symbol, error: 'no_source' })
        continue
      }
      let bars
      try {
        bars = await feed.getBars({
          symbol,
          interval,
          limit: SCAN_BARS,
          signal: AbortSignal.timeout(SCAN_FETCH_TIMEOUT),
        })
      } catch (error) {
        rows.push({ symbol, error: 'bars', message: error instanceof Error ? error.message : String(error) })
        continue
      }
      if (bars.length === 0) {
        rows.push({ symbol, error: 'no_bars' })
        continue
      }
      const run = await runner.run(job.source, pack(bars), job.slots, job.inputs)
      if (!run.ok) return reply(422, { error: 'script', message: run.error })
      const last = bars.length - 1
      rows.push({
        symbol,
        time: bars[last]!.time,
        values: run.outputs.map((column) => valueAt(column, last)),
        previous: run.outputs.map((column) => valueAt(column, last - 1)),
      })
    }
    return reply(200, { rows })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// 研究工作流的 HTTP 接口（M3，#1993；决策记录 2026-11-15「脚本策略接口」），只给 ui 角色（agent 角色 403）：
//   POST /research/backtest  {source, slots, inputs, bars: [[time, open, high, low, close, volume], …], strategy, tickSize, qtyStep, ashare?, benchmark?}
//                            → {trades, fills, equity, skipped, blocks, costs, benchmark?}；脚本编译不过、超时 → 422 {error: 'script', message}
//                            ashare：A 股约束（T+1、涨跌幅与它随日期的变化 limitSchedule、申报单位、卖出收不收印花税 stampDuty，数值由页面从规则表取来；费率由服务取模拟盘默认值，随结果交回 fees）；服务按每根 K 线的前收算涨跌停价与交易日序号，交给 strategy-sim（S8–S12）
//                            exits：离场规则 {stopLossPercent, takeProfitPercent, maxHoldDays}（百分数、交易日数，null 是不开；#3039）：服务按北京时间的日历日给每根 K 线编交易日序号，交给 strategy-sim（X1–X5）
//                            funding：[[结算时刻毫秒, 费率百分数], …] 升序：边撮合边结算（S14）；没盖住持仓时回 funding.kind = 'missing'，一分都不算
//                            benchmark：{source, symbol, interval} 日线基准（interval 是图表实际周期 id，非时间柱传 null；日线及更粗取当天收盘，日内取上一个交易日收盘）（沪深 300）：服务取日线、对齐到每根 K 线，回 {symbol, closes: (number|null)[], mode} 或 {symbol, error}
//   POST /research/break-even  同 backtest 的形状（不要 benchmark）→ {net, funding, commission, exact, fixed}：手续费收到多少，重跑一遍盈亏正好是零（execution 的 backtest-run.ts）。跟成本无关的那部分才变时再问
//   POST /research/optimize  同 backtest 的形状，去掉 inputs、benchmark，加 {combos: number[][], stats: {split, perYear, riskFreePercent, daily}}（#1105）
//                            → application/x-ndjson，一行一条：{type: 'start', total, threads, limit}（threads 是这次开了几个线程，limit 是这台机器最多开几个）、每组一条 {type: 'row', index, ms, whole, inSample, outSample} 或 {type: 'row', index, error}
//                            （先跑完的先到，index 是 combos 里的序号）、{type: 'done'}；断开连接就是取消，线程立刻结束；同时只跑一次，后来的排队
//   POST /research/scan      {source, slots, inputs, symbols: [{source, symbol, name?, asset?}], interval, asOf?}
//                            → {rows: [{symbol, name, time, values, previous, last, gaps?} | {symbol, name, error, message?}]}；values、previous 是最后一根与前一根每个输出槽的值（没值是 null），
//                            last 是最后一根的行情（开高低收量、前收、成交额）；日线还带 basics（5、20 日涨幅、5 日量比、RSI14、连板数，#2846）；asOf（'YYYY-MM-DD'，只配日线）是看哪个交易日，取到那天为止、那天没有就是那一行取不到
//   POST /research/universe  {dataSource, universe: {kind: 'limitUp' | 'all', asset: 'stock' | 'fund'}, asOf?}
//                            → {ok: true, members: [{symbol, name}], asOf, note?} | {ok: false, error, message}；页面拿名单自己分批发 /research/scan（进度、可取消）
// 回测的 K 线随请求交来（图上同一段，交易标记与图上的根一一对得上）；扫描由服务按品种自己取 K 线（这个人看得到的数据源，测试车道是车道的模拟行情）。
// 脚本与模拟成交都在 Worker 线程里跑（script-runner.ts，超时结束线程），成交交给执行包的回放撮合（simulateStrategy → matchBar），不碰任何账户。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { PAPER_DEFAULTS } from '@katanaview/execution/paper-defaults'
import type { BacktestSettings, FundingRow } from '@katanaview/execution/backtest'
import type { AshareSettings, ExitSettings, StrategyBar, StrategySettings } from '@katanaview/execution/strategy'
import { FUNDING_GAP } from '@katanaview/market/backtest-cost'
import { type Frame, parseFrame } from '@katanaview/market/frames'
import { limitPrices, rulesFor } from '@katanaview/market/rules'
import type { Role } from '@katanaview/market/wire/trading'
import { BAR_FIELDS } from '@katanaview/script'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { SourceHub } from '../sources.ts'
import type { ResearchSource, ScanAsset, ScanMember } from './market-data.ts'
import { parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import { scanSet, type LimitRuleOf } from './scan-set.ts'
import { packBars, type ScriptRunner } from './script-runner.ts'
import type { StatsOptions } from './split-stats.ts'
import { MAX_COMBOS, OPTIMIZE_THREADS, optimize } from './optimize.ts'
import {
  MAX_PINE_SWEEP_BARS,
  MAX_PINE_SWEEP_JOBS,
  MAX_PINE_SWEEP_REQUEST,
  MAX_PINE_SWEEP_SOURCE_CHARS,
  MAX_PINE_SWEEP_SOURCES,
  runPineSweep,
  type PineSweepJobIn,
  type PineSweepRequest,
} from './pine-sweep.ts'
import type {
  PineBacktestOptions,
  PineCommissionType,
  PineCostStressOptions,
  PineExitOverlayConfig,
  PineGridCellCompact,
  PineMonteCarloOptions,
  PineObjectiveMetric,
  PineOosEvaluationMode,
  PineParamAxis,
  PinePlateauOptions,
  PinePortfolioCombineOptions,
  PinePortfolioComponentInput,
  PinePortfolioWeighting,
  PineQuantityType,
  PineRobustnessOptions,
  PineStrategyOverrides,
  PineSymbolSeriesMeta,
  PineTestWindow,
  PineWalkForwardMode,
} from '@katanaview/pine-engine'
import {
  MAX_PINE_MULTI_SYMBOLS,
  MAX_PINE_PORTFOLIO_COMPONENTS,
  analyzePineGridPlateauService,
  combinePinePortfoliosService,
  introspectPineScriptService,
  runPineBacktestService,
  runPineCpcvService,
  runPineMultiSymbolService,
  runPineRobustnessService,
  type PineBacktestServiceRequest,
  type PineCpcvServiceRequest,
  type PineMultiSymbolServiceRequest,
  type PineRobustnessServiceRequest,
} from './pine-analytics.ts'
import {
  MAX_PINE_WF_AXES,
  MAX_PINE_WF_AXIS_VALUES,
  runPineGridService,
  runPineWalkForwardService,
  type PineGridServiceRequest,
  type PineNativeCallOutcome,
  type PineWalkForwardServiceRequest,
} from './pine-walk-forward.ts'
import { loaderFor, resolveUniverse, type UniverseRequest } from './universe.ts'

export const RESEARCH_PATH = '/research'
/** 一次回测最多几根（起步值，待定，#2017）：0036 实测 10 万根 EMA 19 ms，卡的是请求体大小（2 万根约 1.2 MB 的 JSON）。 */
export const MAX_BACKTEST_BARS = 20_000
/** 一次请求最多扫几个品种、每个品种取几根（起步值，待定，#2017）：TradingView 自选列表上限 1000（帮助中心「How many symbols can I add to the watchlist」，2026-11-27 读），
 * Pine Screener 只看最后 500 根（Pine Screener 的要求与限制页，同日读）；一次请求的 500 只是我们定的批大小，全市场由页面分批发。 */
export const MAX_SCAN_SYMBOLS = 500
export const SCAN_BARS = 500
/** 请求体上限：2 万根 × 6 个数约 1.2 MB，加上源码（最多 32,000 字，见 definition.ts 的 MAX_SCRIPT_CHARS）。 */
const MAX_REQUEST = 4 * 1024 * 1024
/** 输出槽、参数的个数上限：同 definition.ts 的 MAX_OUTPUTS、MAX_INPUTS。 */
const MAX_SLOTS = 16
const MAX_INPUTS = 16
const MAX_SOURCE = 32_000
const QTY_TYPES = ['fixed', 'percent_of_equity', 'cash'] as const
const DECIMAL = /^\d+(\.\d+)?$/
const INTERVAL = /^[A-Za-z0-9]{1,8}$/
const DATE = /^\d{4}-\d{2}-\d{2}$/
/** 取品种集合（涨停池、全市场名单）最多等多久（起步值，待定，测量票 #2391）。 */
const UNIVERSE_TIMEOUT = 30_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function readUniverse(value: unknown, asOf: string | null): UniverseRequest | null {
  if (!isRecord(value)) return null
  if (value.kind !== 'limitUp' && value.kind !== 'all') return null
  if (value.asset !== 'stock' && value.asset !== 'fund') return null
  return { kind: value.kind, asset: value.asset, asOf }
}

type ScriptJob = { source: string; slots: number; inputs: Float64Array }

function readJob(body: Record<string, unknown>): ScriptJob | null {
  const { source, slots, inputs } = body
  if (typeof source !== 'string' || source.length === 0 || source.length > MAX_SOURCE) return null
  if (!Number.isInteger(slots) || (slots as number) < 0 || (slots as number) > MAX_SLOTS) return null
  if (!Array.isArray(inputs) || inputs.length > MAX_INPUTS || !inputs.every(isFiniteNumber)) return null
  return { source, slots: slots as number, inputs: Float64Array.from(inputs) }
}

/** 每组参数的个数跟脚本声明的一致；一组都没有或太多是写坏了。 */
function readCombos(value: unknown): Float64Array[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COMBOS) return null
  const size = Array.isArray(value[0]) ? value[0].length : 0
  if (size === 0 || size > MAX_INPUTS) return null
  if (!value.every((row) => Array.isArray(row) && row.length === size && row.every(isFiniteNumber))) return null
  return value.map((row: number[]) => Float64Array.from(row))
}

function readStats(value: unknown, bars: number): StatsOptions | null {
  if (!isRecord(value)) return null
  const { split, perYear, riskFreePercent, daily, wholeFunding = true } = value
  if (!Number.isInteger(split) || (split as number) < 1 || (split as number) >= bars) return null
  if (!isRecord(perYear) || typeof daily !== 'boolean') return null
  const { inSample, whole } = perYear
  if (!isFiniteNumber(inSample) || inSample <= 0 || !isFiniteNumber(whole) || whole <= 0) return null
  if (!isFiniteNumber(riskFreePercent) || riskFreePercent <= -100) return null
  if (typeof wholeFunding !== 'boolean') return null
  return { split: split as number, perYear: { inSample, whole }, riskFreePercent, daily, wholeFunding }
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

function readSettings(body: Record<string, unknown>): BacktestSettings | null {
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

/** 涨跌幅随日期变（规则表按日期分层：ST 主板 2026-07-06 起由 5% 改 10% 之类）：from 起适用 percent，按 from 升序；第一段之前用 priceLimitPercent。 */
export type LimitSchedule = { from: number; percent: number | null }[]

type AshareIn = {
  settlement: 'T+0' | 'T+1'
  priceLimitPercent: number | null
  limitSchedule: LimitSchedule
  lot: { min: number; step: number; max?: number }
  /** 卖出收不收印花税：只对股票收，ETF 与可转债不收（来源待核对）。 */
  stampDuty: boolean
}

/** 费率取模拟盘默认值（execution/paper-defaults.ts，页面碰不到执行包，数从这里来）；不收印花税时印花税率为 0。 */
export function ashareFees(stampDuty: boolean): AshareSettings['fees'] {
  const { commissionRate, commissionMin, stampRate, transferRate } = PAPER_DEFAULTS.ashare
  return {
    commissionRate: Number(commissionRate),
    commissionMin: Number(commissionMin),
    stampRate: stampDuty ? Number(stampRate) : 0,
    transferRate: Number(transferRate),
  }
}

const isLimitSchedule = (value: unknown): value is LimitSchedule =>
  Array.isArray(value) &&
  value.length <= 10_000 &&
  value.every(
    (entry, index) =>
      isRecord(entry) &&
      isFiniteNumber(entry.from) &&
      (entry.percent === null || (isFiniteNumber(entry.percent) && entry.percent > 0)) &&
      (index === 0 || entry.from > (value[index - 1] as { from: number }).from),
  )

/** 请求里的 A 股约束：没写是 undefined（不约束），写坏了是 null。 */
function readAshare(body: Record<string, unknown>): AshareIn | null | undefined {
  const { ashare } = body
  if (ashare === undefined) return undefined
  if (!isRecord(ashare) || !isRecord(ashare.lot)) return null
  const { settlement, priceLimitPercent, lot, stampDuty, limitSchedule } = ashare
  if (typeof stampDuty !== 'boolean') return null
  if (limitSchedule !== undefined && !isLimitSchedule(limitSchedule)) return null
  if (settlement !== 'T+0' && settlement !== 'T+1') return null
  if (priceLimitPercent !== null && (!isFiniteNumber(priceLimitPercent) || priceLimitPercent <= 0)) return null
  if (!isFiniteNumber(lot.min) || lot.min < 1 || !isFiniteNumber(lot.step) || lot.step < 1) return null
  if (lot.max !== undefined && (!isFiniteNumber(lot.max) || lot.max < lot.min)) return null
  return {
    settlement,
    priceLimitPercent,
    limitSchedule: limitSchedule ?? [],
    lot: { min: lot.min, step: lot.step, ...(lot.max === undefined ? {} : { max: lot.max }) },
    stampDuty,
  }
}

const BEIJING = 8 * 3_600_000
const beijingDay = (time: number) => Math.floor((time + BEIJING) / 86_400_000)

/** 止损最多亏多少、止盈最多赚多少、最长持有多少个交易日：只挡明显写错的数（止损 100% 以上没有意义），不是建议值。 */
const MAX_STOP_PERCENT = 100
const MAX_TAKE_PERCENT = 1000
const MAX_HOLD_DAYS = 10_000

const isPercent = (value: unknown, max: number): value is number | null =>
  value === null || (isFiniteNumber(value) && value > 0 && value < max)

/** 请求里的离场规则：没写是 undefined，写坏了是 null。 */
function readExits(value: unknown): Omit<ExitSettings, 'days'> | null | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) return null
  const { stopLossPercent, takeProfitPercent, maxHoldDays } = value
  if (!isPercent(stopLossPercent, MAX_STOP_PERCENT) || !isPercent(takeProfitPercent, MAX_TAKE_PERCENT)) return null
  if (maxHoldDays !== null && (!Number.isInteger(maxHoldDays) || (maxHoldDays as number) < 1)) return null
  if (maxHoldDays !== null && (maxHoldDays as number) > MAX_HOLD_DAYS) return null
  return { stopLossPercent, takeProfitPercent, maxHoldDays: maxHoldDays as number | null }
}

/** 资金费历史最多几期：跟 K 线根数同一个上限，8 小时一期够 18 年。 */
const MAX_FUNDING = MAX_BACKTEST_BARS

/** 请求里的资金费历史：没写是 undefined，写坏了是 null。 */
function readFunding(value: unknown): FundingRow[] | null | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > MAX_FUNDING) return null
  const rows: FundingRow[] = []
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== 2 || !row.every(isFiniteNumber)) return null
    const [time, rate] = row as [number, number]
    if (rows.length > 0 && time <= rows.at(-1)!.time) return null
    rows.push({ time, rate })
  }
  return rows
}

/** 回测与参数优化共用的那一半：K 线、成交设置、A 股约束与离场规则。写坏了交回是哪一项。 */
function readRun(body: Record<string, unknown>) {
  const bars = readBars(body.bars)
  if (!bars) return { ok: false, field: 'bars' } as const
  const settings = readSettings(body)
  if (!settings) return { ok: false, field: 'strategy' } as const
  const rules = readAshare(body)
  if (rules === null) return { ok: false, field: 'ashare' } as const
  const fees = rules ? ashareFees(rules.stampDuty) : undefined
  if (rules && fees) {
    const { limits, days } = ashareBarLimits(
      bars,
      Number(settings.tickSize),
      rules.priceLimitPercent,
      rules.limitSchedule,
    )
    settings.ashare = { settlement: rules.settlement, lot: rules.lot, fees, limits, days }
    settings.qtyStep = String(rules.lot.step)
  }
  const exits = readExits(body.exits)
  if (exits === null) return { ok: false, field: 'exits' } as const
  if (body.netRebalance !== undefined && typeof body.netRebalance !== 'boolean')
    return { ok: false, field: 'netRebalance' } as const
  settings.netRebalance = body.netRebalance === true
  const funding = readFunding(body.funding)
  if (funding === null) return { ok: false, field: 'funding' } as const
  if (funding) settings.funding = { rows: funding, gap: FUNDING_GAP }
  if (exits) settings.exits = { ...exits, days: settings.ashare?.days ?? tradingDayIndex(bars) }
  return { ok: true, bars, settings, fees } as const
}

/** 每根 K 线属于第几个交易日：北京时间的日历日，有 K 线的日子才数（周末与休市日本来就没有 K 线，最长持有按它数，#3039）。 */
export function tradingDayIndex(bars: readonly { time: number }[]): number[] {
  let day = Number.NaN
  let index = -1
  return bars.map((bar) => {
    const today = beijingDay(bar.time)
    if (today !== day) {
      day = today
      index++
    }
    return index
  })
}

/**
 * 每根 K 线的涨跌停价与交易日序号（北京时间的日历日，周末与休市日本来就没有 K 线）。前收盘取上一个交易日最后一根的收盘价：
 * 不是交易所口径的前收（除权除息日会差），也没法从 K 线推新股前几天不设涨跌幅，所以第一天与前收不明的天是 null（不拦）；
 * 图上开了复权时价格是复权价，涨跌停价会跟着偏，报告里写明（页面一侧）。
 */
export function ashareBarLimits(
  bars: readonly StrategyBar[],
  tickSize: number,
  priceLimitPercent: number | null,
  schedule: LimitSchedule = [],
): { limits: ({ up: number; down: number } | null)[]; days: number[] } {
  const days: number[] = []
  const limits: ({ up: number; down: number } | null)[] = []
  let previousClose: number | null = null
  let lastClose: number | null = null
  let day = Number.NaN
  let index = -1
  let percent = priceLimitPercent
  let next = 0
  for (const bar of bars) {
    while (next < schedule.length && schedule[next]!.from <= bar.time) percent = schedule[next++]!.percent
    const today = beijingDay(bar.time)
    if (today !== day) {
      day = today
      index++
      previousClose = lastClose
    }
    days.push(index)
    limits.push(previousClose === null ? null : limitPrices({ priceLimitPercent: percent }, previousClose, tickSize))
    lastClose = bar.close
  }
  return { limits, days }
}

/**
 * 日线基准（沪深 300）：取回来的日线对齐到每根 K 线；日线及更粗的图（周期单位 D、W、MN）取当天的收盘，日内的图取上一个交易日的收盘（当天的还没收）。
 * 周期按图表实际周期定，不按相邻 K 线间距猜：跨周末、停牌的稀疏分钟柱间距很大，按间距会误判成日线而看到当天还没收的收盘；
 * 周期未知（null，如非时间柱）时保守取上一个交易日的收盘。
 */
export function alignBenchmark(
  bars: readonly { time: number }[],
  daily: readonly { time: number; close: number }[],
  frame: Frame | null,
): { closes: (number | null)[]; mode: 'same-day' | 'previous-close' } {
  const mode =
    frame && (frame.unit === 'D' || frame.unit === 'W' || frame.unit === 'MN') ? 'same-day' : 'previous-close'
  const closes: (number | null)[] = []
  let at = -1
  for (const bar of bars) {
    const limit = beijingDay(bar.time) - (mode === 'same-day' ? 0 : 1)
    while (at + 1 < daily.length && beijingDay(daily[at + 1]!.time) <= limit) at++
    closes.push(at >= 0 ? daily[at]!.close : null)
  }
  return { closes, mode }
}

type BenchmarkIn = { source: string; symbol: string; frame: Frame | null }
function readBenchmark(value: unknown): BenchmarkIn | null | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value) || typeof value.source !== 'string' || typeof value.symbol !== 'string') return null
  // interval：图表实际周期（非时间柱、没给是 null）；给了却不是合法周期 id 就是请求错。
  const { interval } = value
  if (interval !== undefined && interval !== null && typeof interval !== 'string') return null
  const frame = typeof interval === 'string' ? parseFrame(interval) : null
  if (typeof interval === 'string' && !frame) return null
  return { source: value.source, symbol: value.symbol, frame }
}

/** 一次最多取几根基准日线（起步值，待定，测量票 #2391）：回测最多 2 万根，日线图 2 万根是 80 年，够用；日内图取到起点前后即可。 */
const BENCHMARK_BARS = 5000
const BENCHMARK_TIMEOUT = 15_000

async function loadBenchmark(
  scope: ReturnType<SourceHub['scope']>,
  benchmark: BenchmarkIn,
  bars: readonly StrategyBar[],
) {
  const fail = (error: string) => ({ symbol: benchmark.symbol, error })
  const feed = scope?.resolve(benchmark.source, scope.clock)?.feed
  if (benchmark.frame && (benchmark.frame.unit === 'W' || benchmark.frame.unit === 'MN')) return fail('coarse_cadence')
  if (!feed || bars.length === 0) return fail('no_source')
  try {
    // 起点往前留几天：日内的图要上一个交易日的收盘；取不到的日子（周末、休市）本来就没有。
    const daily = await feed.getBars({
      symbol: benchmark.symbol,
      interval: 'D',
      start: bars[0]!.time - 10 * 86_400_000,
      end: bars[bars.length - 1]!.time,
      limit: BENCHMARK_BARS,
      signal: AbortSignal.timeout(BENCHMARK_TIMEOUT),
    })
    if (daily.length === 0) return fail('no_bars')
    return { symbol: benchmark.symbol, ...alignBenchmark(bars, daily, benchmark.frame) }
  } catch (error) {
    return { symbol: benchmark.symbol, error: 'bars', message: error instanceof Error ? error.message : String(error) }
  }
}

function readPineSweep(body: Record<string, unknown>): PineSweepRequest | null {
  const { bars, intervalMs, tick, sources, jobs, order, useCuda } = body
  if (!Array.isArray(bars) || bars.length % 6 !== 0 || bars.length / 6 > MAX_PINE_SWEEP_BARS) return null
  if (!bars.every(isFiniteNumber)) return null
  if (!isFiniteNumber(intervalMs) || intervalMs < 0) return null
  if (!isFiniteNumber(tick) || tick < 0) return null
  if (useCuda !== undefined && typeof useCuda !== 'boolean') return null
  if (
    !Array.isArray(sources) ||
    sources.length === 0 ||
    sources.length > MAX_PINE_SWEEP_SOURCES ||
    !sources.every((s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_PINE_SWEEP_SOURCE_CHARS)
  )
    return null
  if (!Array.isArray(jobs) || jobs.length > MAX_PINE_SWEEP_JOBS) return null
  const parsedJobs: PineSweepJobIn[] = []
  for (const item of jobs) {
    if (!isRecord(item)) return null
    const { sourceIndex, inputs } = item
    if (!Number.isInteger(sourceIndex) || (sourceIndex as number) < 0 || (sourceIndex as number) >= sources.length)
      return null
    if (!isRecord(inputs)) return null
    const cleanInputs: Record<string, number | boolean | string> = {}
    for (const [key, value] of Object.entries(inputs)) {
      if (typeof value === 'boolean' || typeof value === 'string' || isFiniteNumber(value)) {
        cleanInputs[key] = value
      } else {
        return null
      }
    }
    parsedJobs.push({ sourceIndex: sourceIndex as number, inputs: cleanInputs })
  }
  if (
    !Array.isArray(order) ||
    order.length > MAX_PINE_SWEEP_JOBS ||
    !order.every((idx) => Number.isInteger(idx) && (idx as number) >= 0 && (idx as number) < parsedJobs.length)
  )
    return null
  return {
    bars: Float64Array.from(bars as number[]),
    intervalMs,
    tick,
    sources: sources as string[],
    jobs: parsedJobs,
    order: order as number[],
    ...(useCuda === undefined ? {} : { useCuda }),
  }
}


const PINE_OBJECTIVES = new Set<PineObjectiveMetric>([
  'net_profit',
  'return_percent',
  'profit_factor',
  'net_to_closed_drawdown',
  'return_to_max_drawdown',
])

function readPineAxes(raw: unknown): PineParamAxis[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PINE_WF_AXES) return null
  const axes: PineParamAxis[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim().length === 0) return null
    if (seen.has(item.id)) return null
    seen.add(item.id)
    const { values } = item
    if (!Array.isArray(values) || values.length === 0 || values.length > MAX_PINE_WF_AXIS_VALUES) return null
    const clean: (number | boolean | string)[] = []
    for (const v of values) {
      if (typeof v === 'boolean' || typeof v === 'string' || isFiniteNumber(v)) {
        clean.push(v)
      } else {
        return null
      }
    }
    axes.push({ id: item.id, values: clean })
  }
  return axes
}

function readPineGrid(body: Record<string, unknown>): PineGridServiceRequest | null {
  const { bars, intervalMs, tick, source, axes } = body
  if (!Array.isArray(bars) || bars.length === 0 || bars.length % 6 !== 0 || bars.length / 6 > MAX_PINE_SWEEP_BARS)
    return null
  if (!bars.every(isFiniteNumber)) return null
  if (!isFiniteNumber(intervalMs) || intervalMs < 0) return null
  if (!isFiniteNumber(tick) || tick < 0) return null
  if (typeof source !== 'string' || source.length === 0 || source.length > MAX_PINE_SWEEP_SOURCE_CHARS) return null
  const parsedAxes = readPineAxes(axes)
  if (!parsedAxes) return null
  const { objective, minTrades, maxDrawdownPercent, topK, verifyTopUpstream, useCuda, includeAllCells } = body
  if (
    objective !== undefined &&
    (typeof objective !== 'string' || !PINE_OBJECTIVES.has(objective as PineObjectiveMetric))
  )
    return null
  if (minTrades !== undefined && (!Number.isInteger(minTrades) || (minTrades as number) < 0)) return null
  if (maxDrawdownPercent !== undefined && (!isFiniteNumber(maxDrawdownPercent) || maxDrawdownPercent <= 0)) return null
  if (topK !== undefined && (!Number.isInteger(topK) || (topK as number) < 1 || (topK as number) > 1000)) return null
  if (verifyTopUpstream !== undefined && typeof verifyTopUpstream !== 'boolean') return null
  if (useCuda !== undefined && typeof useCuda !== 'boolean') return null
  if (includeAllCells !== undefined && typeof includeAllCells !== 'boolean') return null
  const overrides = readPineOverrides(body.overrides)
  if (overrides === null) return null
  return {
    bars: Float64Array.from(bars as number[]),
    intervalMs,
    tick,
    source,
    options: {
      axes: parsedAxes,
      ...(overrides === undefined ? {} : { overrides }),
      ...(objective === undefined ? {} : { objective: objective as PineObjectiveMetric }),
      ...(minTrades === undefined ? {} : { minTrades: minTrades as number }),
      ...(maxDrawdownPercent === undefined ? {} : { maxDrawdownPercent }),
      ...(topK === undefined ? {} : { topK: topK as number }),
      ...(verifyTopUpstream === undefined ? {} : { verifyTopUpstream }),
      ...(useCuda === undefined ? {} : { useCuda }),
      ...(includeAllCells === undefined ? {} : { includeAllCells }),
    },
  }
}

function readPineWalkForward(body: Record<string, unknown>): PineWalkForwardServiceRequest | null {
  const base = readPineGrid(body)
  if (!base) return null
  const { mode, oosMode, trainBars, testBars, stepBars, purgeBars, maxFolds } = body
  if (mode !== undefined && mode !== 'rolling' && mode !== 'anchored') return null
  if (oosMode !== undefined && oosMode !== 'standalone' && oosMode !== 'continuous_from_train') return null
  if (!Number.isInteger(trainBars) || (trainBars as number) < 1) return null
  if (!Number.isInteger(testBars) || (testBars as number) < 1) return null
  if (stepBars !== undefined && (!Number.isInteger(stepBars) || (stepBars as number) < 1)) return null
  if (purgeBars !== undefined && (!Number.isInteger(purgeBars) || (purgeBars as number) < 0)) return null
  if (maxFolds !== undefined && (!Number.isInteger(maxFolds) || (maxFolds as number) < 1 || (maxFolds as number) > 500))
    return null
  return {
    bars: base.bars,
    intervalMs: base.intervalMs,
    tick: base.tick,
    source: base.source,
    options: {
      ...base.options,
      trainBars: trainBars as number,
      testBars: testBars as number,
      ...(mode === undefined ? {} : { mode: mode as PineWalkForwardMode }),
      ...(oosMode === undefined ? {} : { oosMode: oosMode as PineOosEvaluationMode }),
      ...(stepBars === undefined ? {} : { stepBars: stepBars as number }),
      ...(purgeBars === undefined ? {} : { purgeBars: purgeBars as number }),
      ...(maxFolds === undefined ? {} : { maxFolds: maxFolds as number }),
    },
  }
}


const PINE_QTY_TYPES = new Set<PineQuantityType>(['fixed', 'cash', 'percent_of_equity'])
const PINE_COMM_TYPES = new Set<PineCommissionType>(['percent', 'cash_per_order', 'cash_per_contract'])
const PINE_WEIGHTINGS = new Set<PinePortfolioWeighting>(['equal_weight', 'custom_weights', 'inverse_volatility'])

function readPineOverrides(raw: unknown): PineStrategyOverrides | undefined | null {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) return null
  const out: Record<string, unknown> = {}
  if (raw.initialCapital !== undefined) {
    if (!isFiniteNumber(raw.initialCapital) || raw.initialCapital <= 0) return null
    out.initialCapital = raw.initialCapital
  }
  if (raw.quantityType !== undefined) {
    if (typeof raw.quantityType !== 'string' || !PINE_QTY_TYPES.has(raw.quantityType as PineQuantityType)) return null
    out.quantityType = raw.quantityType
  }
  if (raw.quantityValue !== undefined) {
    if (!isFiniteNumber(raw.quantityValue) || raw.quantityValue <= 0) return null
    out.quantityValue = raw.quantityValue
  }
  if (raw.commissionType !== undefined) {
    if (typeof raw.commissionType !== 'string' || !PINE_COMM_TYPES.has(raw.commissionType as PineCommissionType))
      return null
    out.commissionType = raw.commissionType
  }
  if (raw.commissionValue !== undefined) {
    if (!isFiniteNumber(raw.commissionValue) || raw.commissionValue < 0) return null
    out.commissionValue = raw.commissionValue
  }
  if (raw.slippage !== undefined) {
    if (!Number.isInteger(raw.slippage) || (raw.slippage as number) < 0) return null
    out.slippage = raw.slippage
  }
  if (raw.pyramiding !== undefined) {
    if (!Number.isInteger(raw.pyramiding) || (raw.pyramiding as number) < 0) return null
    out.pyramiding = raw.pyramiding
  }
  if (raw.processOrdersOnClose !== undefined) {
    if (typeof raw.processOrdersOnClose !== 'boolean') return null
    out.processOrdersOnClose = raw.processOrdersOnClose
  }
  if (raw.marginLong !== undefined) {
    if (!isFiniteNumber(raw.marginLong) || raw.marginLong < 0) return null
    out.marginLong = raw.marginLong
  }
  if (raw.marginShort !== undefined) {
    if (!isFiniteNumber(raw.marginShort) || raw.marginShort < 0) return null
    out.marginShort = raw.marginShort
  }
  if (raw.backtestFillLimitsAssumption !== undefined) {
    if (!Number.isInteger(raw.backtestFillLimitsAssumption) || (raw.backtestFillLimitsAssumption as number) < 0)
      return null
    out.backtestFillLimitsAssumption = raw.backtestFillLimitsAssumption
  }
  return out as PineStrategyOverrides
}

function readPineWindow(raw: unknown): PineTestWindow | undefined | null {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) return null
  const out: Record<string, unknown> = {}
  for (const key of ['startBar', 'endBar'] as const) {
    if (raw[key] !== undefined) {
      if (!Number.isInteger(raw[key]) || (raw[key] as number) < 0) return null
      out[key] = raw[key]
    }
  }
  for (const key of ['startTime', 'endTime'] as const) {
    if (raw[key] !== undefined) {
      if (!isFiniteNumber(raw[key])) return null
      out[key] = Math.trunc(raw[key])
    }
  }
  return out as PineTestWindow
}

function readPineExitOverlay(raw: unknown): PineExitOverlayConfig | undefined | null {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) return null
  const out: Record<string, unknown> = {}
  for (const key of ['slStopPct', 'tpStopPct', 'tslStopPct', 'tslActivationPct'] as const) {
    if (raw[key] !== undefined) {
      if (!isFiniteNumber(raw[key]) || raw[key] < 0) return null
      out[key] = raw[key]
    }
  }
  for (const key of ['tdStopBars', 'fillLimitsTicks'] as const) {
    if (raw[key] !== undefined) {
      if (!Number.isInteger(raw[key]) || (raw[key] as number) < 0) return null
      out[key] = raw[key]
    }
  }
  return out as PineExitOverlayConfig
}

function readPineInputsMap(raw: unknown): Record<string, number | boolean | string> | undefined | null {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) return null
  const out: Record<string, number | boolean | string> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'boolean' || typeof v === 'string' || isFiniteNumber(v)) {
      out[k] = v
    } else {
      return null
    }
  }
  return out
}

function readFlatBars(bars: unknown): Float64Array | null {
  if (!Array.isArray(bars) || bars.length === 0 || bars.length % 6 !== 0 || bars.length / 6 > MAX_PINE_SWEEP_BARS)
    return null
  if (!bars.every(isFiniteNumber)) return null
  return Float64Array.from(bars as number[])
}

function readPineBacktest(body: Record<string, unknown>): PineBacktestServiceRequest | null {
  const bars = readFlatBars(body.bars)
  if (!bars) return null
  const { intervalMs, tick, source } = body
  if (!isFiniteNumber(intervalMs) || intervalMs < 0) return null
  if (!isFiniteNumber(tick) || tick < 0) return null
  if (typeof source !== 'string' || source.length === 0 || source.length > MAX_PINE_SWEEP_SOURCE_CHARS) return null
  const inputs = readPineInputsMap(body.inputs)
  const overrides = readPineOverrides(body.overrides)
  const window = readPineWindow(body.window)
  const exitOverlay = readPineExitOverlay(body.exitOverlay)
  if (inputs === null || overrides === null || window === null || exitOverlay === null) return null
  const { riskFreePercent, perYear, timezoneOffsetMs, includeTrades, includeCurves } = body
  if (riskFreePercent !== undefined && !isFiniteNumber(riskFreePercent)) return null
  if (perYear !== undefined && (!isFiniteNumber(perYear) || perYear <= 0)) return null
  if (timezoneOffsetMs !== undefined && !isFiniteNumber(timezoneOffsetMs)) return null
  if (includeTrades !== undefined && typeof includeTrades !== 'boolean') return null
  if (includeCurves !== undefined && typeof includeCurves !== 'boolean') return null
  const options: PineBacktestOptions = {
    ...(inputs === undefined ? {} : { inputs }),
    ...(overrides === undefined ? {} : { overrides }),
    ...(window === undefined ? {} : { window }),
    ...(exitOverlay === undefined ? {} : { exitOverlay }),
    ...(riskFreePercent === undefined ? {} : { riskFreePercent }),
    ...(perYear === undefined ? {} : { perYear }),
    ...(timezoneOffsetMs === undefined ? {} : { timezoneOffsetMs: Math.trunc(timezoneOffsetMs) }),
    ...(includeTrades === undefined ? {} : { includeTrades }),
    ...(includeCurves === undefined ? {} : { includeCurves }),
  }
  return { bars, intervalMs, tick, source, options }
}

function readPineMultiSymbol(body: Record<string, unknown>): PineMultiSymbolServiceRequest | null {
  const { source, symbols } = body
  if (typeof source !== 'string' || source.length === 0 || source.length > MAX_PINE_SWEEP_SOURCE_CHARS) return null
  if (!Array.isArray(symbols) || symbols.length === 0 || symbols.length > MAX_PINE_MULTI_SYMBOLS) return null
  const metas: PineSymbolSeriesMeta[] = []
  const barsList: Float64Array[] = []
  for (const item of symbols) {
    if (!isRecord(item) || typeof item.symbol !== 'string' || item.symbol.trim().length === 0) return null
    if (!isFiniteNumber(item.intervalMs) || item.intervalMs < 0) return null
    const tick = item.tick === undefined ? 0 : item.tick
    if (!isFiniteNumber(tick) || tick < 0) return null
    const bars = readFlatBars(item.bars)
    if (!bars) return null
    metas.push({ symbol: item.symbol, intervalMs: item.intervalMs, tick })
    barsList.push(bars)
  }
  const inputs = readPineInputsMap(body.inputs)
  const overrides = readPineOverrides(body.overrides)
  const window = readPineWindow(body.window)
  const exitOverlay = readPineExitOverlay(body.exitOverlay)
  if (inputs === null || overrides === null || window === null || exitOverlay === null) return null
  const { riskFreePercent, perYear, timezoneOffsetMs, numThreads } = body
  if (riskFreePercent !== undefined && !isFiniteNumber(riskFreePercent)) return null
  if (perYear !== undefined && (!isFiniteNumber(perYear) || perYear <= 0)) return null
  if (timezoneOffsetMs !== undefined && !isFiniteNumber(timezoneOffsetMs)) return null
  if (numThreads !== undefined && (!Number.isInteger(numThreads) || (numThreads as number) < 1)) return null
  return {
    source,
    barsList,
    options: {
      symbols: metas,
      ...(inputs === undefined ? {} : { inputs }),
      options: {
        ...(overrides === undefined ? {} : { overrides }),
        ...(window === undefined ? {} : { window }),
        ...(exitOverlay === undefined ? {} : { exitOverlay }),
        ...(riskFreePercent === undefined ? {} : { riskFreePercent }),
        ...(perYear === undefined ? {} : { perYear }),
        ...(timezoneOffsetMs === undefined ? {} : { timezoneOffsetMs: Math.trunc(timezoneOffsetMs) }),
        ...(numThreads === undefined ? {} : { numThreads: numThreads as number }),
      },
    },
  }
}

function readPineCpcv(body: Record<string, unknown>): PineCpcvServiceRequest | null {
  const bars = readFlatBars(body.bars)
  if (!bars) return null
  const { intervalMs, tick, source, axes } = body
  if (!isFiniteNumber(intervalMs) || intervalMs < 0) return null
  if (!isFiniteNumber(tick) || tick < 0) return null
  if (typeof source !== 'string' || source.length === 0 || source.length > MAX_PINE_SWEEP_SOURCE_CHARS) return null
  const parsedAxes = readPineAxes(axes)
  if (!parsedAxes) return null
  const overrides = readPineOverrides(body.overrides)
  if (overrides === null) return null
  const { nGroups, kTest, purgeBars, embargoBars, objective, minTrades, maxCombinations } = body
  if (nGroups !== undefined && (!Number.isInteger(nGroups) || (nGroups as number) < 3 || (nGroups as number) > 10))
    return null
  if (kTest !== undefined && (!Number.isInteger(kTest) || (kTest as number) < 1 || (kTest as number) > 9)) return null
  if (purgeBars !== undefined && (!Number.isInteger(purgeBars) || (purgeBars as number) < 0)) return null
  if (embargoBars !== undefined && (!Number.isInteger(embargoBars) || (embargoBars as number) < 0)) return null
  if (
    objective !== undefined &&
    (typeof objective !== 'string' || !PINE_OBJECTIVES.has(objective as PineObjectiveMetric))
  )
    return null
  if (minTrades !== undefined && (!Number.isInteger(minTrades) || (minTrades as number) < 0)) return null
  if (maxCombinations !== undefined && (!Number.isInteger(maxCombinations) || (maxCombinations as number) < 2))
    return null
  return {
    bars,
    intervalMs,
    tick,
    source,
    options: {
      axes: parsedAxes,
      ...(overrides === undefined ? {} : { overrides }),
      ...(nGroups === undefined ? {} : { nGroups: nGroups as number }),
      ...(kTest === undefined ? {} : { kTest: kTest as number }),
      ...(purgeBars === undefined ? {} : { purgeBars: purgeBars as number }),
      ...(embargoBars === undefined ? {} : { embargoBars: embargoBars as number }),
      ...(objective === undefined ? {} : { objective: objective as PineObjectiveMetric }),
      ...(minTrades === undefined ? {} : { minTrades: minTrades as number }),
      ...(maxCombinations === undefined ? {} : { maxCombinations: maxCombinations as number }),
    },
  }
}

function readPineRobustness(body: Record<string, unknown>): PineRobustnessServiceRequest | null {
  const base = readPineBacktest(body)
  if (!base) return null
  let monteCarlo: PineMonteCarloOptions | undefined
  if (body.monteCarlo !== undefined) {
    if (!isRecord(body.monteCarlo)) return null
    const { nSimulations, seed, ruinEquityFraction } = body.monteCarlo
    if (nSimulations !== undefined && (!Number.isInteger(nSimulations) || (nSimulations as number) < 1)) return null
    if (seed !== undefined && !Number.isInteger(seed)) return null
    if (ruinEquityFraction !== undefined && (!isFiniteNumber(ruinEquityFraction) || ruinEquityFraction < 0))
      return null
    monteCarlo = {
      ...(nSimulations === undefined ? {} : { nSimulations: nSimulations as number }),
      ...(seed === undefined ? {} : { seed: seed as number }),
      ...(ruinEquityFraction === undefined ? {} : { ruinEquityFraction }),
    }
  }
  let costStress: PineCostStressOptions | undefined
  if (body.costStress !== undefined) {
    if (!isRecord(body.costStress)) return null
    const { costMultipliers, extraSlippageTicks } = body.costStress
    if (
      costMultipliers !== undefined &&
      (!Array.isArray(costMultipliers) || !costMultipliers.every((v) => isFiniteNumber(v) && v >= 0))
    )
      return null
    if (
      extraSlippageTicks !== undefined &&
      (!Array.isArray(extraSlippageTicks) ||
        !extraSlippageTicks.every((v) => Number.isInteger(v) && (v as number) >= 0))
    )
      return null
    costStress = {
      ...(costMultipliers === undefined ? {} : { costMultipliers: costMultipliers as number[] }),
      ...(extraSlippageTicks === undefined ? {} : { extraSlippageTicks: extraSlippageTicks as number[] }),
    }
  }
  const options: PineRobustnessOptions = {
    ...(base.options?.inputs === undefined ? {} : { inputs: base.options.inputs }),
    ...(base.options?.overrides === undefined ? {} : { overrides: base.options.overrides }),
    ...(base.options?.window === undefined ? {} : { window: base.options.window }),
    ...(base.options?.exitOverlay === undefined ? {} : { exitOverlay: base.options.exitOverlay }),
    ...(monteCarlo === undefined ? {} : { monteCarlo }),
    ...(costStress === undefined ? {} : { costStress }),
  }
  return { bars: base.bars, intervalMs: base.intervalMs, tick: base.tick, source: base.source, options }
}

function readPinePlateau(body: Record<string, unknown>): PinePlateauOptions | null {
  const { axisSizes, cells, targetComboIndices, toleranceRatio } = body
  if (
    !Array.isArray(axisSizes) ||
    axisSizes.length === 0 ||
    !axisSizes.every((v) => Number.isInteger(v) && (v as number) >= 1)
  )
    return null
  if (!Array.isArray(cells) || cells.length === 0) return null
  const parsedCells: PineGridCellCompact[] = []
  for (const item of cells) {
    if (
      !isRecord(item) ||
      !Number.isInteger(item.combo_index) ||
      !isFiniteNumber(item.net_profit) ||
      !isFiniteNumber(item.return_percent) ||
      !Number.isInteger(item.closed_trades_count) ||
      !isFiniteNumber(item.max_drawdown_percent) ||
      !isFiniteNumber(item.closed_trade_drawdown) ||
      !isFiniteNumber(item.score) ||
      typeof item.qualified !== 'boolean'
    )
      return null
    parsedCells.push(item as unknown as PineGridCellCompact)
  }
  if (
    targetComboIndices !== undefined &&
    (!Array.isArray(targetComboIndices) ||
      !targetComboIndices.every((v) => Number.isInteger(v) && (v as number) >= 0))
  )
    return null
  if (toleranceRatio !== undefined && (!isFiniteNumber(toleranceRatio) || toleranceRatio < 0 || toleranceRatio > 1))
    return null
  return {
    axisSizes: axisSizes as number[],
    cells: parsedCells,
    ...(targetComboIndices === undefined ? {} : { targetComboIndices: targetComboIndices as number[] }),
    ...(toleranceRatio === undefined ? {} : { toleranceRatio }),
  }
}

function readPinePortfolioCombine(body: Record<string, unknown>): PinePortfolioCombineOptions | null {
  const { components, config } = body
  if (!Array.isArray(components) || components.length === 0 || components.length > MAX_PINE_PORTFOLIO_COMPONENTS)
    return null
  const parsed: PinePortfolioComponentInput[] = []
  for (const item of components) {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim().length === 0) return null
    if (!Array.isArray(item.timestamps) || !Array.isArray(item.equity)) return null
    if (item.timestamps.length === 0 || item.timestamps.length !== item.equity.length) return null
    if (!item.timestamps.every(isFiniteNumber) || !item.equity.every(isFiniteNumber)) return null
    if (!isFiniteNumber(item.initialCapital) || item.initialCapital <= 0) return null
    if (item.weight !== undefined && (!isFiniteNumber(item.weight) || item.weight < 0)) return null
    parsed.push({
      id: item.id,
      timestamps: (item.timestamps as number[]).map((t) => Math.trunc(t)),
      equity: item.equity as number[],
      initialCapital: item.initialCapital,
      ...(item.weight === undefined ? {} : { weight: item.weight }),
    })
  }
  let parsedConfig: PinePortfolioCombineOptions['config']
  if (config !== undefined) {
    if (!isRecord(config)) return null
    const { weighting, initialCapital, riskFreePercent, perYear, timezoneOffsetMs } = config
    if (
      weighting !== undefined &&
      (typeof weighting !== 'string' || !PINE_WEIGHTINGS.has(weighting as PinePortfolioWeighting))
    )
      return null
    if (initialCapital !== undefined && (!isFiniteNumber(initialCapital) || initialCapital <= 0)) return null
    if (riskFreePercent !== undefined && !isFiniteNumber(riskFreePercent)) return null
    if (perYear !== undefined && (!isFiniteNumber(perYear) || perYear <= 0)) return null
    if (timezoneOffsetMs !== undefined && !isFiniteNumber(timezoneOffsetMs)) return null
    parsedConfig = {
      ...(weighting === undefined ? {} : { weighting: weighting as PinePortfolioWeighting }),
      ...(initialCapital === undefined ? {} : { initialCapital }),
      ...(riskFreePercent === undefined ? {} : { riskFreePercent }),
      ...(perYear === undefined ? {} : { perYear }),
      ...(timezoneOffsetMs === undefined ? {} : { timezoneOffsetMs: Math.trunc(timezoneOffsetMs) }),
    }
  }
  return {
    components: parsed,
    ...(parsedConfig === undefined ? {} : { config: parsedConfig }),
  }
}

/** 页面取消（或关了页面）连接就断了：响应还没写完就断时中止。 */
function abortOnDisconnect(response: ServerResponse): AbortSignal {
  const aborted = new AbortController()
  response.once('close', () => {
    if (!response.writableFinished) aborted.abort()
  })
  return aborted.signal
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
  if (pathname === `${RESEARCH_PATH}/pine-sweep`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const sweep = readPineSweep(body)
      if (!sweep) return reply(400, { error: 'invalid', field: 'pineSweep' })
      const aborted = abortOnDisconnect(response)
      let started = false
      const line = (value: unknown) => response.write(`${JSON.stringify(value)}\n`)
      const outcome = await runPineSweep(sweep, aborted, {
        start: (info) => {
          started = true
          response.writeHead(200, {
            'content-type': 'application/x-ndjson; charset=utf-8',
            'cache-control': 'no-store',
            ...cors,
          })
          response.flushHeaders()
          line({ type: 'start', ...info })
        },
        cell: (index, cell) => line({ type: 'cell', index, cell }),
      })
      if (!outcome.ok) return reply(503, { error: 'no_native_engine' })
      if (started && !aborted.aborted) line({ type: 'done' })
      if (!response.writableEnded) response.end()
      return true
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (pathname === `${RESEARCH_PATH}/pine-grid`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const grid = readPineGrid(body)
      if (!grid) return reply(400, { error: 'invalid', field: 'pineGrid' })
      const aborted = abortOnDisconnect(response)
      const outcome = await runPineGridService(grid, aborted)
      if (!outcome.ok) {
        if (outcome.reason === 'unavailable') return reply(503, { error: 'no_native_engine' })
        if (outcome.reason === 'aborted') {
          if (!response.writableEnded) response.end()
          return true
        }
        if (outcome.reason === 'script') return reply(422, { error: 'script', message: outcome.message })
        return reply(400, { error: 'invalid', message: outcome.message })
      }
      return reply(200, outcome.report)
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (pathname === `${RESEARCH_PATH}/pine-walk-forward`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const wf = readPineWalkForward(body)
      if (!wf) return reply(400, { error: 'invalid', field: 'pineWalkForward' })
      const aborted = abortOnDisconnect(response)
      const outcome = await runPineWalkForwardService(wf, aborted)
      if (!outcome.ok) {
        if (outcome.reason === 'unavailable') return reply(503, { error: 'no_native_engine' })
        if (outcome.reason === 'aborted') {
          if (!response.writableEnded) response.end()
          return true
        }
        if (outcome.reason === 'script') return reply(422, { error: 'script', message: outcome.message })
        return reply(400, { error: 'invalid', message: outcome.message })
      }
      return reply(200, outcome.report)
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }

  const sendNative = <T>(outcome: PineNativeCallOutcome<T>): true => {
    if (!outcome.ok) {
      if (outcome.reason === 'unavailable') return reply(503, { error: 'no_native_engine' })
      if (outcome.reason === 'aborted') {
        if (!response.writableEnded) response.end()
        return true
      }
      if (outcome.reason === 'script') return reply(422, { error: 'script', message: outcome.message })
      return reply(400, { error: 'invalid', message: outcome.message })
    }
    return reply(200, outcome.report)
  }
  if (pathname === `${RESEARCH_PATH}/pine-introspect`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body) || typeof body.source !== 'string' || body.source.length > MAX_PINE_SWEEP_SOURCE_CHARS)
        return reply(400, { error: 'invalid', field: 'source' })
      return sendNative(introspectPineScriptService(body.source))
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (pathname === `${RESEARCH_PATH}/pine-backtest`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const bt = readPineBacktest(body)
      if (!bt) return reply(400, { error: 'invalid', field: 'pineBacktest' })
      return sendNative(await runPineBacktestService(bt, abortOnDisconnect(response)))
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (pathname === `${RESEARCH_PATH}/pine-multi-symbol`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const ms = readPineMultiSymbol(body)
      if (!ms) return reply(400, { error: 'invalid', field: 'pineMultiSymbol' })
      return sendNative(await runPineMultiSymbolService(ms, abortOnDisconnect(response)))
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (pathname === `${RESEARCH_PATH}/pine-cpcv`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const cpcv = readPineCpcv(body)
      if (!cpcv) return reply(400, { error: 'invalid', field: 'pineCpcv' })
      return sendNative(await runPineCpcvService(cpcv, abortOnDisconnect(response)))
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (pathname === `${RESEARCH_PATH}/pine-robustness`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const rob = readPineRobustness(body)
      if (!rob) return reply(400, { error: 'invalid', field: 'pineRobustness' })
      return sendNative(await runPineRobustnessService(rob, abortOnDisconnect(response)))
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (pathname === `${RESEARCH_PATH}/pine-plateau`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const plateau = readPinePlateau(body)
      if (!plateau) return reply(400, { error: 'invalid', field: 'pinePlateau' })
      return sendNative(analyzePineGridPlateauService(plateau))
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (pathname === `${RESEARCH_PATH}/pine-portfolio-combine`) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    try {
      const body = await readJson(request, MAX_PINE_SWEEP_REQUEST)
      if (!isRecord(body)) return reply(400, { error: 'invalid' })
      const port = readPinePortfolioCombine(body)
      if (!port) return reply(400, { error: 'invalid', field: 'pinePortfolioCombine' })
      return sendNative(combinePinePortfoliosService(port))
    } catch (error) {
      if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
      throw error
    }
  }
  if (!runner) return reply(404, { error: 'not_found' })
  if (
    ![`backtest`, `break-even`, `optimize`, `scan`, `universe`].some((name) => pathname === `${RESEARCH_PATH}/${name}`)
  )
    return reply(404, { error: 'not_found' })
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
  try {
    const body = await readJson(request, MAX_REQUEST)
    if (!isRecord(body)) return reply(400, { error: 'invalid' })
    if (pathname === `${RESEARCH_PATH}/universe`) {
      const scope = hub?.scope(principal)
      if (!scope) return reply(404, { error: 'not_found' })
      const asOf = body.asOf === undefined ? null : body.asOf
      if (asOf !== null && (typeof asOf !== 'string' || !DATE.test(asOf)))
        return reply(400, { error: 'invalid', field: 'asOf' })
      const universe = readUniverse(body.universe, asOf)
      if (!universe || typeof body.dataSource !== 'string') return reply(400, { error: 'invalid', field: 'universe' })
      const source = scope.resolve(body.dataSource, scope.clock) as ResearchSource | null
      if (!source) return reply(200, { ok: false, error: 'no_source', message: '' })
      return reply(200, await resolveUniverse(source, universe, AbortSignal.timeout(UNIVERSE_TIMEOUT)))
    }
    if (pathname === `${RESEARCH_PATH}/optimize`) {
      const combos = readCombos(body.combos)
      if (!combos) return reply(400, { error: 'invalid', field: 'combos' })
      const job = readJob({ ...body, inputs: [...combos[0]!] })
      if (!job) return reply(400, { error: 'invalid', field: 'script' })
      const read = readRun(body)
      if (!read.ok) return reply(400, { error: 'invalid', field: read.field })
      const stats = readStats(body.stats, read.bars.length)
      if (!stats) return reply(400, { error: 'invalid', field: 'stats' })
      const aborted = abortOnDisconnect(response)
      response.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-store',
        ...cors,
      })
      response.flushHeaders()
      const line = (value: unknown) => response.write(`${JSON.stringify(value)}\n`)
      await optimize(
        { source: job.source, bars: packBars(read.bars), slots: job.slots, combos, strategy: read.settings, stats },
        aborted,
        {
          start: (threads) => line({ type: 'start', total: combos.length, threads, limit: OPTIMIZE_THREADS }),
          row: (index, run) =>
            line(run.ok ? { type: 'row', index, ...run.stats } : { type: 'row', index, error: run.error }),
        },
      )
      if (!aborted.aborted) line({ type: 'done' })
      response.end()
      return true
    }
    const job = readJob(body)
    if (!job) return reply(400, { error: 'invalid', field: 'script' })

    if (pathname === `${RESEARCH_PATH}/backtest`) {
      const read = readRun(body)
      if (!read.ok) return reply(400, { error: 'invalid', field: read.field })
      const { bars, settings, fees } = read
      const benchmark = readBenchmark(body.benchmark)
      if (benchmark === null) return reply(400, { error: 'invalid', field: 'benchmark' })
      // 模拟成交也在脚本线程里跑（script-thread.ts），受同一个超时管住，不占服务的主线程。
      const [run, aligned] = await Promise.all([
        runner.backtest(job.source, packBars(bars), job.slots, job.inputs, settings),
        benchmark ? loadBenchmark(hub?.scope(principal) ?? null, benchmark, bars) : Promise.resolve(undefined),
      ])
      if (!run.ok) return reply(422, { error: 'script', message: run.error })
      return reply(200, { ...run.result, ...(fees ? { fees } : {}), ...(aligned ? { benchmark: aligned } : {}) })
    }

    if (pathname === `${RESEARCH_PATH}/break-even`) {
      const read = readRun(body)
      if (!read.ok) return reply(400, { error: 'invalid', field: read.field })
      const aborted = abortOnDisconnect(response)
      const run = await runner.breakEven(job.source, packBars(read.bars), job.slots, job.inputs, read.settings, aborted)
      return run.ok ? reply(200, run.breakEven) : reply(422, { error: 'script', message: run.error })
    }

    // 扫描：成员的 K 线并发取（scan-set.ts）、同一份脚本挨个跑，交回最后两根的输出与最后一根的行情（条件在页面上判，上穿下穿要前一根）。
    const { symbols, interval } = body
    if (typeof interval !== 'string' || !INTERVAL.test(interval))
      return reply(400, { error: 'invalid', field: 'interval' })
    const asOf = body.asOf === undefined ? null : body.asOf
    if (asOf !== null && (typeof asOf !== 'string' || !DATE.test(asOf) || interval !== 'D'))
      return reply(400, { error: 'invalid', field: 'asOf' })
    const scope = hub?.scope(principal)
    if (!scope) return reply(404, { error: 'not_found' })

    if (
      !Array.isArray(symbols) ||
      symbols.length > MAX_SCAN_SYMBOLS ||
      !symbols.every(
        (item) =>
          isRecord(item) &&
          typeof item.source === 'string' &&
          typeof item.symbol === 'string' &&
          (item.name === undefined || item.name === null || typeof item.name === 'string') &&
          (item.asset === undefined || item.asset === 'stock' || item.asset === 'fund'),
      )
    )
      return reply(400, { error: 'invalid', field: 'symbols' })
    const picked = symbols as { source: string; symbol: string; name?: string | null; asset?: ScanAsset }[]
    // 成员对象与它的数据源一一对应（不按代码做键：同一个代码挂在两个数据源下时各算各的，不互相覆盖）。
    const members = picked.map((item): ScanMember => ({
      symbol: item.symbol,
      name: item.name ?? null,
      ...(item.asset ? { asset: item.asset } : {}),
    }))
    const sources = new Map(members.map((member, index) => [member, picked[index]!.source]))
    const load = async (member: ScanMember, signal: AbortSignal) => {
      const source = scope.resolve(sources.get(member)!, scope.clock) as ResearchSource | null
      if (!source) return { ok: false, error: 'no_source' } as const
      return loaderFor(source, { interval, asOf, limit: SCAN_BARS })(member, signal)
    }
    // 页面取消（或关了页面）连接就断了：响应还没写完就断，中止还没开始取数的成员，不让这一批接着向上游问。
    const scanned = await scanSet({
      runner,
      job,
      members,
      load,
      signal: abortOnDisconnect(response),
      // 日线基础读数（#2846）只对日线算：分钟线上的「5 日涨幅」没有意义，页面写原因。
      ...(interval === 'D' ? { basics: { limitRule: ashareLimitRule() } } : {}),
    })
    if (!scanned.ok) return reply(422, { error: 'script', message: scanned.scriptError })
    return reply(200, { rows: scanned.rows })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

/**
 * A 股的涨跌幅规则（连板数用）：按代码认交易所与板块、按简称认 ST，取规则表（市场包 rules-cn.ts）那一刻的涨跌幅。
 * 上市日期不知道（扫描的名单不带），新股头几天不设涨跌幅这条用不上：那几天的连板会按 10% / 20% 判（新股头几天极少收在涨停价上）。
 * 认不出的（不是沪深京的代码）是 null。
 */
function ashareLimitRule(): LimitRuleOf {
  const known = new Map<string, ReturnType<typeof toInstrument>>()
  return (member, time) => {
    let instrument = known.get(member.symbol)
    if (instrument === undefined) {
      const symbol = parseRef(member.symbol)
      instrument = symbol ? toInstrument(symbol, member.name ?? '') : null
      known.set(member.symbol, instrument)
    }
    if (!instrument) return null
    const rules = rulesFor(instrument, time)
    return rules ? { percent: rules.priceLimitPercent, tickSize: instrument.tickSize } : null
  }
}

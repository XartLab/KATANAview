// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { TrialTrade } from '@katanaview/market/backtest-exit-trial'
import type { SegmentStats } from '@katanaview/market/backtest-stats'
import type { ServiceEndpoint } from '../service/local-service'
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
  pine?: TrialTrade['pine']
  side: 'long' | 'short'
  signal: number
  entryComment?: string
  exitComment?: string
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
  /** 出场原因、止损止盈的触发价、被推迟的原因与原定的价（执行包 strategy-sim 的 X5，#3039）；Pine 路径没有，未平的是 null。 */
  exitReason?: BacktestExitReason | null
  exitTrigger?: number | null
  exitDeferred?: BacktestBlock['reason'] | null
  exitIntended?: number | null
}

export const EXIT_REASONS = ['signal', 'stop-loss', 'take-profit', 'max-hold', 'ruined', 'margin-call'] as const
export type BacktestExitReason = (typeof EXIT_REASONS)[number]

/** 回测面板里设的离场规则（百分数、交易日数，null 是不开），随请求交给服务。 */
export type BacktestExits = {
  stopLossPercent: number | null
  takeProfitPercent: number | null
  maxHoldDays: number | null
}

/** 一次回测要的全部东西；参数优化拿图上那次的这一份，只换参数（#1105）。 */
export type BacktestRequest = {
  source: string
  slots: number
  inputs: number[]
  bars: readonly Bar[]
  strategy: StrategySettingsIn
  tickSize: string
  qtyStep: string
  /** A 股约束（T+1、涨跌停、申报单位、费率）：不给就不约束。 */
  ashare?: AshareConstraints
  /** 离场规则（止损止盈、最长持有）：不给就只按信号出场。 */
  exits?: BacktestExits
  /** 日线基准：数据源 id、品种与实际图表周期（非时间柱传 null）。 */
  benchmark?: { source: string; symbol: string; interval: string | null }
  /** 同向调仓按净变化量收费、不算平仓。只有参数优化要；图上的回测不给。 */
  netRebalance?: boolean
  /** 永续的资金费历史：[结算时刻毫秒, 费率百分数]，按时刻升序。给了就边撮合边结算。 */
  funding?: readonly (readonly [number, number])[]
}

/** 参数优化里的一组（#1105）：整段、样本内、样本外三份读数；ms 是这一组跑了多久。跑不出来的只有 error。 */
export type OptimizeRow =
  | {
      index: number
      ms: number
      whole: SegmentStats
      inSample: SegmentStats
      outSample: SegmentStats
      /** 资金费历史盖不住这一组的持仓，这一组没算。 */
      fundingShort?: 'inSample' | 'whole'
    }
  | { index: number; error: string }
/** threads 是这次开了几个线程，limit 是这台机器最多开几个。 */
export type OptimizeStart = { total: number; threads: number; limit: number }

export type BacktestFill = {
  bar: number
  time: number
  side: 'buy' | 'sell'
  qty: number
  price: number
  commission: number
  trade: number
  role: 'entry' | 'exit'
  /** 挂单成交，没有滑点。 */
  maker?: true
}

/** 三段读数怎么算：split 是样本外从第几根起；perYear 是一年几期，按品种的交易日历；daily 是有没有日频收益。 */
export type OptimizeStats = {
  split: number
  perYear: { inSample: number; whole: number }
  riskFreePercent: number
  daily: boolean
  wholeFunding?: boolean
}

/** 没下单或没成交完的意图（形状同执行包的 StrategyResult.skipped）：量一直不够（数据源没给成交量）时是 unfilled。 */
export type BacktestSkip = {
  bar: number
  reason: 'zero-qty' | 'last-bar' | 'unfilled' | 'limit-up' | 'no-short' | 'no-cash'
}

/** A 股约束拦下的出场（这一根没卖成、留到下一根）：跌停卖不掉、T+1 当天不能卖。 */
export type BacktestBlock = { bar: number; reason: 'limit-down' | 't1' }

/** 手续费的三个部分：佣金、印花税、过户费（没开 A 股约束时只有佣金）；slippage 是滑点让成交价变差的金额（已在成交价里，不是手续费）。 */
export type BacktestCosts = { commission: number; stamp: number; transfer: number; slippage?: number }

/** 日线基准对齐到每根 K 线的收盘（closes 与 K 线等长，起点之前没有是 null）；取不到时是 error 加原因。 */
export type BacktestBenchmark =
  | { symbol: string; closes: (number | null)[]; mode: 'same-day' | 'previous-close' }
  | { symbol: string; error: string; message?: string }

/** 一次资金费结算：哪根 K 线、归哪笔交易、收到多少（负数是付出）。 */
export type BacktestFunding =
  | { kind: 'ok'; charges: { bar: number; trade: number; amount: number }[] }
  /** 历史没盖住持仓，一期都没算；from 是历史从什么时候开始，need 是从什么时候起的持仓补不上。 */
  | { kind: 'missing'; from: number | null; need: number }

/** 平衡点：不计滑点，手续费收到 commission（百分比）时重跑一遍盈亏正好是零；不收也不赚是 null。 */
export type BacktestBreakEven = {
  /** 一分成本不收时的盈亏，和其中的资金费（没算是 null）。 */
  net: number
  funding: number | null
  commission: number | null
  /** 假：盈亏在这里由正变负，但没有正好是零的那一点。 */
  exact: boolean
  /** 真：成交数量不随成本变。 */
  fixed: boolean
}

export type BacktestFees = { commissionRate: number; commissionMin: number; stampRate: number; transferRate: number }

export type BacktestResult = {
  trades: BacktestTrade[]
  pending?: {
    id: string
    kind: string
    long?: boolean
    quantity?: number
    limit?: number
    stop?: number
    comment?: string
    from?: string
    profit?: number
    loss?: number
    percent?: number
  }[]
  fills: BacktestFill[]
  equity: number[]
  skipped: BacktestSkip[]
  /** Pine 路径（引擎在外部）没有：A 股约束只在脚本策略里。 */
  blocks?: BacktestBlock[]
  costs?: BacktestCosts
  /** 这次用的费率（服务取模拟盘默认值）。 */
  fees?: BacktestFees
  benchmark?: BacktestBenchmark
  /** 请求带了资金费历史才有；已经算进权益和每笔盈亏。 */
  funding?: BacktestFunding
  /** 本金在第几根亏光，当场强平，后面停止交易。 */
  /** short 是跳空亏过头、没记到账户的。 */
  ruined?: { bar: number; short: number }
  /** 只有 Pine 路径有：脚本按几成保证金检查（多、空；0 是不查），脚本自己写了没有。服务里的脚本策略用 `ruined` 与现金，没有这一项。 */
  margin?: { long: number; short: number; declared: boolean }
}

/** 请求里的 A 股约束：规则从规则表（market/rules）取、费率从模拟盘默认值取，服务只照着算（router 头注释）。 */
export type AshareConstraints = {
  settlement: 'T+0' | 'T+1'
  priceLimitPercent: number | null
  /** 涨跌幅随日期变化的分段（规则表按日期分层）：from（毫秒）起适用 percent；第一段之前用 priceLimitPercent。 */
  limitSchedule: { from: number; percent: number | null }[]
  lot: { min: number; step: number; max?: number }
  /** 卖出收不收印花税（只对股票收）；费率服务端取模拟盘默认值，随结果交回 `fees`。 */
  stampDuty: boolean
}

/** 最后一根的行情：前收是交易所口径（存档给的）或上一根的收盘；成交额数据源没给是 null。 */
export type ScanLast = {
  open: number
  high: number
  low: number
  close: number
  volume: number
  prevClose: number | null
  amount: number | null
}

/**
 * 最后一根上的日线基础读数（#2846，只有日线扫描才有；口径见数据层 ashare/basics.rs 与市场包 cn-limit-streak.ts）：算不了是 null。
 * 涨幅是小数（0.05 是 5%）；连板数是到这一根为止连续涨停的天数，不是 A 股是 null。
 */
export type ScanBasics = {
  momentum5: number | null
  momentum20: number | null
  volumeRatio5: number | null
  rsi14: number | null
  limitStreak: number | null
  /** 服务没有原生数据层：涨幅、量比、RSI 算不了。 */
  noEngine?: true
}

export type ScanRow =
  | {
      symbol: string
      name: string | null
      time: number
      values: (number | null)[]
      previous: (number | null)[]
      last: ScanLast
      /** 窗口里缺了几天（存档没存，或那天没行情）。 */
      gaps?: number
      basics?: ScanBasics
    }
  | { symbol: string; name: string | null; error: string; message?: string }

/** 一个品种集合的名单：涨停池或全市场（股票或 ETF），看哪个交易日；取不到写原因。 */
export type UniverseReply =
  | { ok: true; members: { symbol: string; name: string | null }[]; asOf: string | null; note?: string }
  | { ok: false; error: string; message: string }

/** absent：没连上本机服务；network：请求没发出去或断了（都该等链路恢复再试）；script：脚本编译不过或超时；failed：服务回了错（4xx / 5xx、形状不对）。 */
export type ResearchReply<T> =
  | { ok: true; value: T }
  | { ok: false; reason: 'absent' | 'network' | 'script' | 'failed'; message: string }

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isNumOrNull = (value: unknown) => value === null || isNum(value)

const SKIP_REASONS: readonly string[] = ['zero-qty', 'last-bar', 'unfilled', 'limit-up', 'no-short', 'no-cash']
const BLOCK_REASONS: readonly string[] = ['limit-down', 't1']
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
    ['exitTrigger', 'exitIntended'].every((key) => value[key] === undefined || isNumOrNull(value[key])) &&
    (value.exitReason === undefined ||
      value.exitReason === null ||
      (EXIT_REASONS as readonly unknown[]).includes(value.exitReason)) &&
    (value.exitDeferred === undefined ||
      value.exitDeferred === null ||
      (BLOCK_REASONS as readonly unknown[]).includes(value.exitDeferred)) &&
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

const isBlock = (value: unknown): value is BacktestBlock =>
  isRecord(value) && isNum(value.bar) && typeof value.reason === 'string' && BLOCK_REASONS.includes(value.reason)

function parseBenchmark(value: unknown): BacktestBenchmark | null {
  if (!isRecord(value) || typeof value.symbol !== 'string') return null
  if (typeof value.error === 'string')
    return {
      symbol: value.symbol,
      error: value.error,
      ...(typeof value.message === 'string' ? { message: value.message } : {}),
    }
  if (!Array.isArray(value.closes) || !value.closes.every(isNumOrNull)) return null
  if (value.mode !== 'same-day' && value.mode !== 'previous-close') return null
  return { symbol: value.symbol, closes: value.closes as (number | null)[], mode: value.mode }
}

function parseFunding(value: unknown): BacktestFunding | null {
  if (!isRecord(value)) return null
  if (value.kind === 'missing' && isNumOrNull(value.from) && isNum(value.need)) return value as BacktestFunding
  const { charges } = value
  return value.kind === 'ok' &&
    Array.isArray(charges) &&
    charges.every((item) => isRecord(item) && isNum(item.bar) && isNum(item.trade) && isNum(item.amount))
    ? (value as BacktestFunding)
    : null
}

export function parseBreakEven(value: unknown): BacktestBreakEven | null {
  if (!isRecord(value)) return null
  const { net, funding, commission, exact, fixed } = value
  return isNum(net) &&
    isNumOrNull(funding) &&
    isNumOrNull(commission) &&
    typeof exact === 'boolean' &&
    typeof fixed === 'boolean'
    ? (value as BacktestBreakEven)
    : null
}

export function parseBacktest(value: unknown): BacktestResult | null {
  if (!isRecord(value)) return null
  const { trades, fills, equity, skipped, blocks, costs, fees, benchmark, funding, ruined } = value
  if (!Array.isArray(trades) || !trades.every(isTrade)) return null
  if (!Array.isArray(fills) || !fills.every(isFill)) return null
  if (!Array.isArray(equity) || !equity.every(isNum)) return null
  if (!Array.isArray(skipped) || !skipped.every(isSkip)) return null
  if (blocks !== undefined && (!Array.isArray(blocks) || !blocks.every(isBlock))) return null
  if (
    costs !== undefined &&
    !(
      isRecord(costs) &&
      isNum(costs.commission) &&
      isNum(costs.stamp) &&
      isNum(costs.transfer) &&
      (costs.slippage === undefined || isNum(costs.slippage))
    )
  )
    return null
  if (
    fees !== undefined &&
    !(
      isRecord(fees) &&
      isNum(fees.commissionRate) &&
      isNum(fees.commissionMin) &&
      isNum(fees.stampRate) &&
      isNum(fees.transferRate)
    )
  )
    return null
  const parsedBenchmark = benchmark === undefined ? undefined : parseBenchmark(benchmark)
  if (parsedBenchmark === null) return null
  const parsedFunding = funding === undefined ? undefined : parseFunding(funding)
  if (parsedFunding === null || (ruined !== undefined && !isRuin(ruined))) return null
  return {
    trades,
    fills,
    equity,
    skipped,
    ...(blocks ? { blocks } : {}),
    ...(costs ? { costs: costs as BacktestCosts } : {}),
    ...(fees ? { fees: fees as BacktestFees } : {}),
    ...(parsedBenchmark ? { benchmark: parsedBenchmark } : {}),
    ...(parsedFunding ? { funding: parsedFunding } : {}),
    ...(isRuin(ruined) ? { ruined } : {}),
  }
}

const isLast = (value: unknown): value is ScanLast =>
  isRecord(value) &&
  ['open', 'high', 'low', 'close', 'volume'].every((key) => isNum(value[key])) &&
  isNumOrNull(value.prevClose) &&
  isNumOrNull(value.amount)

const BASICS_KEYS = ['momentum5', 'momentum20', 'volumeRatio5', 'rsi14', 'limitStreak'] as const
const isBasics = (value: unknown): value is ScanBasics =>
  isRecord(value) && BASICS_KEYS.every((key) => isNumOrNull(value[key]))

export function parseScan(value: unknown): ScanRow[] | null {
  if (!isRecord(value) || !Array.isArray(value.rows)) return null
  const rows: ScanRow[] = []
  for (const row of value.rows) {
    if (!isRecord(row) || typeof row.symbol !== 'string') return null
    const name = typeof row.name === 'string' ? row.name : null
    if (typeof row.error === 'string')
      rows.push({
        symbol: row.symbol,
        name,
        error: row.error,
        ...(typeof row.message === 'string' ? { message: row.message } : {}),
      })
    else if (
      isNum(row.time) &&
      Array.isArray(row.values) &&
      row.values.every(isNumOrNull) &&
      Array.isArray(row.previous) &&
      row.previous.every(isNumOrNull) &&
      isLast(row.last) &&
      (row.basics === undefined || isBasics(row.basics))
    )
      rows.push({
        symbol: row.symbol,
        name,
        time: row.time,
        values: row.values as (number | null)[],
        previous: row.previous as (number | null)[],
        last: row.last,
        ...(isNum(row.gaps) ? { gaps: row.gaps } : {}),
        ...(isBasics(row.basics)
          ? {
              basics: {
                momentum5: row.basics.momentum5,
                momentum20: row.basics.momentum20,
                volumeRatio5: row.basics.volumeRatio5,
                rsi14: row.basics.rsi14,
                limitStreak: row.basics.limitStreak,
              },
            }
          : {}),
      })
    else return null
  }
  return rows
}

export type ScanOutputMeta = { title: string; color: string }
type PineScanReply = { rows: ScanRow[]; outputs: ScanOutputMeta[] }

export function parsePineScan(value: unknown): PineScanReply | null {
  if (!isRecord(value) || !Array.isArray(value.outputs)) return null
  const rows = parseScan(value)
  if (rows === null) return null
  const outputs: ScanOutputMeta[] = []
  for (const output of value.outputs) {
    if (!isRecord(output) || typeof output.title !== 'string' || typeof output.color !== 'string') return null
    outputs.push({ title: output.title, color: output.color })
  }
  return { rows, outputs }
}

const isSegment = (value: unknown): value is SegmentStats =>
  isRecord(value) &&
  ['profit', 'maxDrawdown', 'maxDrawdownRate', 'trades'].every((key) => isNum(value[key])) &&
  ['returnRate', 'sharpe', 'profitFactor', 'winRate'].every((key) => isNumOrNull(value[key]))

const isRuin = (value: unknown): value is { bar: number; short: number } =>
  isRecord(value) && isNum(value.bar) && isNum(value.short)

function parseOptimizeRow(value: Record<string, unknown>): OptimizeRow | null {
  const { index, ms, whole, inSample, outSample, error } = value
  if (!isNum(index)) return null
  if (typeof error === 'string') return { index, error }
  if (!isNum(ms) || !isSegment(whole) || !isSegment(inSample) || !isSegment(outSample)) return null
  const short: Pick<Extract<OptimizeRow, { ms: number }>, 'fundingShort'> = value.fundingShort === 'inSample' ||
  value.fundingShort === 'whole'
    ? { fundingShort: value.fundingShort }
    : {}
  return { index, ms, whole, inSample, outSample, ...short }
}

export function parseUniverse(value: unknown): UniverseReply | null {
  if (!isRecord(value)) return null
  if (value.ok === false)
    return typeof value.error === 'string'
      ? { ok: false, error: value.error, message: typeof value.message === 'string' ? value.message : '' }
      : null
  if (value.ok !== true || !Array.isArray(value.members)) return null
  const members: { symbol: string; name: string | null }[] = []
  for (const member of value.members) {
    if (!isRecord(member) || typeof member.symbol !== 'string') return null
    members.push({ symbol: member.symbol, name: typeof member.name === 'string' ? member.name : null })
  }
  return {
    ok: true,
    members,
    asOf: typeof value.asOf === 'string' ? value.asOf : null,
    ...(typeof value.note === 'string' ? { note: value.note } : {}),
  }
}

/** 响应体按行切开；最后一行没有换行也算。 */
async function* readLines(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const lines = rest.split('\n')
      rest = lines.pop()!
      yield* lines
      if (done) break
    }
    if (rest) yield rest
  } finally {
    // 半路不读了（形状不对）就断开，服务那头跟着停。
    void reader.cancel().catch(() => {})
  }
}

const wireBars = (bars: readonly Bar[]) =>
  bars.map((bar) => [bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume])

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
    backtest(request: BacktestRequest, signal?: AbortSignal): Promise<ResearchReply<BacktestResult>> {
      const { bars, ...rest } = request
      return post('/research/backtest', { ...rest, bars: wireBars(bars) }, parseBacktest, signal)
    },
    /** 同一次回测的平衡点；request 里的手续费和滑点不影响结果。signal 中止就断开，那头立刻停。 */
    breakEven(request: BacktestRequest, signal?: AbortSignal): Promise<ResearchReply<BacktestBreakEven>> {
      const { bars, benchmark: _benchmark, ...rest } = request
      return post('/research/break-even', { ...rest, bars: wireBars(bars) }, parseBreakEven, signal)
    },
    /**
     * 同一次回测换多组参数各跑一遍（#1105）：跑完一组交回一组，先跑完的先到。signal 中止就断开，服务那头的线程立刻结束。
     * 收到结尾才算跑完；半路断了回 network，已经到的那些行仍然有效。
     */
    async optimize(
      request: BacktestRequest,
      combos: readonly (readonly number[])[],
      stats: OptimizeStats,
      on: { start?: (start: OptimizeStart) => void; row: (row: OptimizeRow) => void },
      signal?: AbortSignal,
    ): Promise<ResearchReply<null>> {
      const at = await endpoint()
      if (!at) return { ok: false, reason: 'absent', message: '' }
      const { bars, inputs: _inputs, benchmark: _benchmark, ...rest } = request
      try {
        const response = await fetchImpl(`${at.url}/research/optimize`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${at.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...rest, bars: wireBars(bars), combos, stats }),
          ...(signal ? { signal } : {}),
        })
        if (!response.ok || !response.body) return { ok: false, reason: 'failed', message: `HTTP ${response.status}` }
        for await (const line of readLines(response.body)) {
          const event: unknown = JSON.parse(line)
          if (!isRecord(event)) return { ok: false, reason: 'failed', message: 'bad event' }
          if (event.type === 'done') return { ok: true, value: null }
          if (event.type === 'start') {
            const { total, threads, limit } = event
            if (isNum(total) && isNum(threads) && isNum(limit)) on.start?.({ total, threads, limit })
            continue
          }
          const row = parseOptimizeRow(event)
          if (!row) return { ok: false, reason: 'failed', message: 'bad event' }
          on.row(row)
        }
        return { ok: false, reason: 'network', message: 'stream ended early' }
      } catch (error) {
        return { ok: false, reason: 'network', message: error instanceof Error ? error.message : String(error) }
      }
    },
    /** 服务按品种自己取 K 线跑同一份脚本，交回最后两根每个输出的值与最后一根的行情；asOf 是看哪个交易日（只配日线）。 */
    scan(
      request: {
        source: string
        slots: number
        inputs: number[]
        interval: string
        asOf?: string
        symbols: { source: string; symbol: string; name?: string | null; asset?: 'stock' | 'fund' }[]
      },
      signal?: AbortSignal,
    ): Promise<ResearchReply<ScanRow[]>> {
      return post('/research/scan', request, parseScan, signal)
    },
    /** 用 Pine 内核（@katanaview/pine-wasm）按品种取 K 线批量扫描，交回结果行与输出列定义。 */
    scanPine(
      request: {
        source: string
        inputs?: Readonly<Record<string, number | boolean | string>>
        interval: string
        asOf?: string
        symbols: { source: string; symbol: string; name?: string | null; asset?: 'stock' | 'fund' }[]
      },
      signal?: AbortSignal,
    ): Promise<ResearchReply<PineScanReply>> {
      return post('/research/scan', { language: 'pine', ...request }, parsePineScan, signal)
    },
    /** 一个品种集合的名单（涨停池、全市场的股票或 ETF）；dataSource 是数据源 id（不带 service: 前缀）。 */
    universe(
      request: {
        dataSource: string
        universe: { kind: 'limitUp' | 'all'; asset: 'stock' | 'fund' }
        asOf?: string
      },
      signal?: AbortSignal,
    ): Promise<ResearchReply<UniverseReply>> {
      return post('/research/universe', request, parseUniverse, signal)
    },
  }
}

export const research = createResearchClient()

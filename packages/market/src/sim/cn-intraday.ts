// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { SIM_INDICES, simCnIndexRows } from './cn-snapshot'
import { simTradeDate } from './cn-pools'
import { CN_INTRADAY } from '../wire/cn/intraday'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import type { SimAshareRows } from './ashare-rows'

// 模拟 A 股的分时（cn.intraday，#2204）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/intraday.ts）：当天每分钟一行，09:30 到 11:30、13:00 到 15:00 各含两头，共 242 点；
// 不写品种是看板用的五个指数（上证、深证成指、创业板指、科创 50，再加算两市成交用的深证综指），写了是一个模拟指数或模拟 A 股。
// 数全是时间的纯函数，同一时刻取两次逐项相等；日子照涨停池（今天是交易日且过了 09:25 是今天，否则是上一个交易日）；
// 在盘中只给到「现在」那一分钟，收盘后给全天。
// 跟别的模拟数据对得上：指数的收盘涨跌幅就是 cn.indices 那一天的涨跌幅（simCnIndexRows；今天开盘前问的是上一个交易日，cn.indices 那时给的还是今天的算法值，两边对不上，盘后才对得上），上证加深证综指的累计成交额收盘时是 1.1 万亿，
// 同涨跌分布里的两市成交额（cn-boards.ts）。昨天同一时刻的累计成交额 = 今天的乘一个按日变的比例（0.85 到 1.03），看得出放量还是缩量。

const DAY = 86_400_000
const MINUTE = 60_000
const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'

export const simCnIntradaySpecs = (): DatasetSpec[] => [
  describeDataset(CN_INTRADAY, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnIntraday = (dataset: string): boolean => dataset === CN_INTRADAY.id

/** 深证综指：cn.indices 里没有它，分时只拿它跟上证加出两市成交额。收盘累计成交额 1 万亿，加上证的 1000 亿正好是 1.1 万亿。 */
const SZ_COMPOSITE = { symbol: '399106.XSHE', name: 'SZSE Composite', base: 2300, amount: 1e12 }

/** 看板用的几个指数：上证、深证成指、创业板指、科创 50，再加深证综指（次序同真实源）。 */
const DEFAULT_SYMBOLS = ['000001.XSHG', '399001.XSHE', '399006.XSHE', '000688.XSHG', SZ_COMPOSITE.symbol]

type Series = { symbol: string; name: string; base: number; changePercent: number; amount: number | null }

const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)

/** 一个品种这一天的走势参数：昨收（基准价）、收盘涨跌幅（%）、全天成交额。找不到的品种返回 null。 */
function seriesOf(symbol: string, date: string): Series | null {
  const index = SIM_INDICES.find((item) => item.symbol === symbol)
  if (index) {
    // 指数的收盘涨跌幅与成交额取 cn.indices 的行（同一个函数、同一天），分时的最后一点跟指数表对得上。
    const row = simCnIndexRows(Date.parse(`${date}T04:00:00Z`)).find((item) => item.symbol === symbol)!
    return {
      symbol,
      name: index.name,
      base: index.base,
      changePercent: row.changePercent as number,
      amount: row.amount as number,
    }
  }
  if (symbol === SZ_COMPOSITE.symbol) {
    const change = (((dayIndex(date) * 7919 + 9 * 104_729) % 401) - 200) / 100
    return { ...SZ_COMPOSITE, changePercent: change }
  }
  const stock = SIM_INSTRUMENTS.find((item) => item.ref === symbol && item.quote === 'CNY' && item.board)
  if (!stock) return null
  // 模拟 A 股：基准价是品种的价，收盘涨跌幅由代码与日子算一个 ±3% 内的固定值，不给成交额（北交所一类上游不给成交额的写法，这里统一不给）。
  const change = (((dayIndex(date) * 31 + (stock.sim.seed % 997)) % 601) - 300) / 100
  return { symbol, name: stock.name ?? stock.code, base: stock.sim.price, changePercent: change, amount: null }
}

/** 这一天开盘的 242 个整分钟（北京时间 09:30–11:30、13:00–15:00，含两头）的毫秒时刻。 */
function sessionMinutes(date: string): number[] {
  const midnight = Date.parse(`${date}T00:00:00Z`) - BEIJING
  const out: number[] = []
  for (const [from, to] of [
    [9 * 60 + 30, 11 * 60 + 30],
    [13 * 60, 15 * 60],
  ] as const)
    for (let minute = from; minute <= to; minute += 1) out.push(midnight + minute * MINUTE)
  return out
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits
const hhmm = (time: number) => new Date(time + BEIJING).toISOString().slice(11, 16)

/** 走势：progress 0 到 1 走完全天；起点 0、终点正好是收盘涨跌幅，中间叠一个越走越小的波动（周期与相位由品种定）。 */
function changeAt(series: Series, progress: number): number {
  const seed = Number(series.symbol.slice(0, 6)) % 17
  const wiggle =
    Math.sin(progress * (6 + (seed % 5)) * Math.PI + seed) * Math.abs(series.changePercent + 1) * 0.25 * (1 - progress)
  return series.changePercent * progress + wiggle
}

/**
 * 累计成交额占全天的比例：progress 0 到 1，0 处是 0、1 处正好是 1。每分钟的量照 A 股常见的 U 形走：开盘最重、午间最轻、尾盘回升。
 * 密度取 1 + 2(1 − p)^8 + 1.5p^8 再归一，算出首 30 分钟约占两成、开盘一分钟约是午间的 3 倍、收盘一分钟约是 2.5 倍。
 * 形状是模拟用的近似，没有拿真实分时量过（待核对：接上真实 cn.intraday 后按几天的分钟成交额校一次）。原来按 progress^1.1，
 * 每分钟的量从开盘到收盘一路变大，画成柱看着像累计额（第 97 轮审查）。
 */
function cumAmountShare(progress: number): number {
  const open = (2 / 9) * (1 - (1 - progress) ** 9)
  const close = (1.5 / 9) * progress ** 9
  return (progress + open + close) / (1 + 2 / 9 + 1.5 / 9)
}

function rowsOf(series: Series, date: string, now: number): DatasetRow[] {
  const minutes = sessionMinutes(date)
  const last = minutes.length - 1
  const ratio = 0.85 + (dayIndex(date) % 7) * 0.03
  const rows: DatasetRow[] = []
  minutes.forEach((time, index) => {
    if (time > now) return
    const progress = index / last
    const change = changeAt(series, progress)
    const cum = series.amount === null ? null : Math.round(series.amount * cumAmountShare(progress))
    rows.push({
      symbol: series.symbol,
      name: series.name,
      time,
      clock: hhmm(time),
      price: round(series.base * (1 + change / 100), 2),
      changePercent: round(change, 4),
      cumAmount: cum,
      prevCumAmount: cum === null ? null : Math.round(cum * ratio),
    })
  })
  return rows
}

/**
 * 两市（上证 + 深证综指）这一天到 now 为止的分钟累计成交额（预测成交的模拟原料），跟 cn.intraday 的分时同一份数。
 * power 改这一天的成交节奏（累计 = 全天 × 进度^power，分时本身用 1.1）、scale 改全天：模拟的往日节奏用它造出每天不同的形状。
 */
export function simTwoMarketCum(
  date: string,
  now: number,
  shape: { power?: number; scale?: number } = {},
): { clock: string; cum: number }[] {
  const total = ['000001.XSHG', SZ_COMPOSITE.symbol].reduce(
    (sum, symbol) => sum + (seriesOf(symbol, date)?.amount ?? 0),
    0,
  )
  const minutes = sessionMinutes(date)
  const last = minutes.length - 1
  return minutes.flatMap((time, index) =>
    time > now
      ? []
      : [{ clock: hhmm(time), cum: Math.round(total * (shape.scale ?? 1) * (index / last) ** (shape.power ?? 1.1)) }],
  )
}

/** 取模拟分时；参数不对抛 invalid_request，品种不是模拟的指数或 A 股抛 not_found。 */
export async function querySimCnIntraday(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
  source?: SimAshareRows,
): Promise<DatasetTable> {
  if (!isSimCnIntraday(dataset)) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_INTRADAY.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const input = parsed.data as { symbol?: string; date?: string }
  const date = simTradeDate(now, input.date)
  const requested = input.symbol
  const symbols = requested === undefined ? DEFAULT_SYMBOLS : [requested]
  const rows = symbols.flatMap((symbol) => {
    const own = source?.intradayRows(symbol, date, now)
    if (own) return own
    const series = seriesOf(symbol, date)
    if (!series) throw new WireError('not_found', `模拟行情里没有 ${symbol} 的分时`)
    return rowsOf(series, date, now)
  })
  const asOf = Math.min(now, sessionMinutes(date).at(-1)!)
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { SIM_INDICES, simCnIndexRows } from './cn-snapshot'
import { simTradeDate } from './cn-pools'
import { previousTradingDay } from '../rules'
import { CN_INTRADAY } from '../wire/cn/intraday'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的分时（cn.intraday，#2204）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/intraday.ts）：当天每分钟一行，09:30 到 11:30、13:00 到 15:00 各含两头，共 242 点；
// 不写品种是看板用的五个指数（上证、深证成指、创业板指、科创 50，再加算两市成交用的深证综指），写了是一个模拟指数或模拟 A 股。
// 数全是时间的纯函数，同一时刻取两次逐项相等；日子照涨停池（今天是交易日且过了 09:25 是今天，否则是上一个交易日）；
// 在盘中只给到「现在」那一分钟，收盘后给全天。
// 跟别的模拟数据对得上：指数的收盘涨跌幅就是 cn.indices 那一天的涨跌幅（simCnIndexRows；今天开盘前问的是上一个交易日，cn.indices 那时给的还是今天的算法值，两边对不上，盘后才对得上），上证加深证综指的累计成交额收盘时是 1.1 万亿，
// 同涨跌分布里的两市成交额（cn-boards.ts）。昨天同一时刻的累计成交额：全天总额是今天的乘一个按日变的比例（0.85 到 1.03），日内按另一条曲线累计（progress^1.4，今天是 ^1.1），
// 所以各时段比昨天同段的放量缩量不一样（#2704 评审：原来是今天的等比缩放，四段放量一模一样，真实源不会这样）。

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

/** 按日取分时时给最近几个交易日：同腾讯分时接口（服务 ashare/tencent.ts 的 parseDays，一次 5 天；#2704，同 #2661）。 */
export const SIM_INTRADAY_DAYS = 5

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

function rowsOf(series: Series, date: string, now: number): DatasetRow[] {
  const minutes = sessionMinutes(date)
  const last = minutes.length - 1
  const ratio = 0.85 + (dayIndex(date) % 7) * 0.03
  const rows: DatasetRow[] = []
  minutes.forEach((time, index) => {
    if (time > now) return
    const progress = index / last
    const change = changeAt(series, progress)
    const cum = series.amount === null ? null : Math.round(series.amount * progress ** 1.1)
    rows.push({
      symbol: series.symbol,
      name: series.name,
      time,
      clock: hhmm(time),
      price: round(series.base * (1 + change / 100), 2),
      changePercent: round(change, 4),
      cumAmount: cum,
      prevCumAmount: series.amount === null ? null : Math.round(series.amount * ratio * progress ** 1.4),
    })
  })
  return rows
}

/** 取模拟分时；参数不对抛 invalid_request，品种不是模拟的指数或 A 股抛 not_found。 */
export async function querySimCnIntraday(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  if (!isSimCnIntraday(dataset)) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_INTRADAY.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const latest = simTradeDate(now, undefined)
  const { symbol: requested, date: wanted } = parsed.data as { symbol?: string; date?: string }
  const date = wanted === undefined ? latest : simTradeDate(now, wanted)
  const window = [latest]
  while (window.length < SIM_INTRADAY_DAYS) window.push(previousTradingDay(window.at(-1)!, 'cn'))
  if (!window.includes(date)) {
    // 不在里面是预期的限制（source_unsupported，看板画中性空态），同真实源。
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 失败原因的原文，同别的 WireError 的文字直接给人看，不进界面的翻译
    const text = `模拟分时只给最近 ${SIM_INTRADAY_DAYS} 个交易日（${window.at(-1)} 到 ${window[0]}），${date} 不在里面`
    throw new WireError('source_error', text, { code: 'source_unsupported', text })
  }
  const symbols = requested === undefined ? DEFAULT_SYMBOLS : [requested]
  const rows = symbols.flatMap((symbol) => {
    const series = seriesOf(symbol, date)
    if (!series) throw new WireError('not_found', `模拟行情里没有 ${symbol} 的分时`)
    return rowsOf(series, date, now)
  })
  const asOf = Math.min(now, sessionMinutes(date).at(-1)!)
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
}

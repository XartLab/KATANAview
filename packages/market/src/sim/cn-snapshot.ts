// SPDX-License-Identifier: AGPL-3.0-only
import { previousTradingDay } from '../rules'
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simQuote } from './sim-market'
import { CN_INDICES, CN_SNAPSHOT } from '../wire/cn/market'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的全市场快照（cn.snapshot，#464）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/market.ts）；模拟 A 股品种各一行，行情取模拟行情的最新一天（simQuote），同一时刻取两次逐项相等。
// 换手率按品种的种子算一个固定值；模拟行情没有开盘价，快照也不给（跟真实的腾讯快照一样，日内、跳空榜因此写缺什么）。
// 品种是「代码.场所」（600519.XSHG 这样的，跟模拟的涨停池一样），点它能在模拟的图上打开。
// 主要指数（cn.indices）也在这里：九只，点位是固定的基准，涨跌幅按交易日与指数算一个 ±2% 以内的固定值，同一天取两次逐项相等。
// 模拟行情里没有指数品种，所以这几行点了打不开图（真实源的指数能打开）。

const PROVIDER = 'sim'

const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }

export const simCnSnapshotSpecs = (): DatasetSpec[] => [
  describeDataset(CN_SNAPSHOT, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  describeDataset(CN_INDICES, { refresh: { kind: 'interval', seconds: 5 }, origin: ORIGIN }),
]

export const isSimCnSnapshot = (dataset: string): boolean => dataset === CN_SNAPSHOT.id || dataset === CN_INDICES.id

/** 模拟的主要指数：编号与次序同真实源（服务 ashare/datasets.ts 的 INDICES），名字用英文（这个文件不进翻译）。 */
export const SIM_INDICES: readonly { symbol: string; name: string; base: number }[] = [
  { symbol: '000001.XSHG', name: 'SSE Composite', base: 3600 },
  { symbol: '399001.XSHE', name: 'SZSE Component', base: 11800 },
  { symbol: '399006.XSHE', name: 'ChiNext', base: 2700 },
  { symbol: '000688.XSHG', name: 'STAR 50', base: 1300 },
  { symbol: '000300.XSHG', name: 'CSI 300', base: 4300 },
  { symbol: '000905.XSHG', name: 'CSI 500', base: 6800 },
  { symbol: '000852.XSHG', name: 'CSI 1000', base: 7100 },
  { symbol: '000016.XSHG', name: 'SSE 50', base: 2900 },
  { symbol: '899050.BJSE', name: 'BSE 50', base: 1400 },
]

const BEIJING = 8 * 3_600_000
const DAY = 86_400_000

/** 第几只指数在第几天（UTC 0 点起的天数）的涨跌幅（%）：按（日子，第几只）算的固定值，−2.00% 到 +2.00%。 */
const changeOn = (day: number, index: number) => (((day * 7919 + index * 104_729) % 401) - 200) / 100

/**
 * 点位从哪天起按每天的涨跌幅连乘走（#2661）：在这之前每天的昨收都是基准点位。原来每天都以基准为昨收，日 K 画出来是一排围着基准上下跳的柱，
 * 不像指数；连乘以后日 K 是一条走势，某天的收盘 = 它的昨收 ×（1 + 那天的涨跌幅），跟分时、日 K 三处对得上。起点取 2025 年最后一天，
 * 往后一年多的交易日走下来点位还在基准的几成之内（每天 ±2% 均匀分布，期望接近 0）。
 */
const WALK_FROM = '2025-12-31'
const prevCloses = new Map<string, number>()

/** 模拟指数（SIM_INDICES 的第 index 只）在 date 那天的昨收：上一个交易日的收盘；WALK_FROM 及以前是基准点位。 */
export function simIndexPrevClose(index: number, date: string): number {
  const base = SIM_INDICES[index]!.base
  if (date <= WALK_FROM) return base
  const key = `${index}@${date}`
  const hit = prevCloses.get(key)
  if (hit !== undefined) return hit
  const before = previousTradingDay(date, 'cn')
  const level =
    before <= WALK_FROM
      ? base
      : Math.round(
          simIndexPrevClose(index, before) * (1 + changeOn(Date.parse(`${before}T00:00:00Z`) / DAY, index) / 100) * 100,
        ) / 100
  prevCloses.set(key, level)
  return level
}

/** 模拟的主要指数行：涨跌幅 = 按（北京时间的日子，第几只）算的固定值，−2.00% 到 +2.00%；点位是那天的昨收按涨跌幅走一步。 */
export function simCnIndexRows(now: number): DatasetRow[] {
  const day = Math.floor((now + BEIJING) / DAY)
  const date = new Date(day * DAY).toISOString().slice(0, 10)
  return SIM_INDICES.map(({ symbol, name }, index) => {
    const changePercent = changeOn(day, index)
    return {
      symbol,
      name,
      last: Math.round(simIndexPrevClose(index, date) * (1 + changePercent / 100) * 100) / 100,
      changePercent,
      amount: (index + 1) * 1e11,
    }
  })
}

/** 取模拟快照；参数不对抛 invalid_request。venue 只留那个交易所的模拟 A 股。 */
export async function querySimCnSnapshot(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
  dataset: string = CN_SNAPSHOT.id,
): Promise<DatasetTable> {
  const now = clock.now()
  if (dataset === CN_INDICES.id) {
    const checked = CN_INDICES.params.safeParse(params)
    if (!checked.success) throw new WireError('invalid_request', `参数不对：${checked.error.issues[0]?.message ?? ''}`)
    return {
      dataset,
      asOf: now,
      availableAt: now,
      source: { provider: PROVIDER, fallback: false },
      rows: simCnIndexRows(now),
    }
  }
  const parsed = CN_SNAPSHOT.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const { venue } = parsed.data as { venue?: string }
  const rows: DatasetRow[] = SIM_INSTRUMENTS.flatMap((instrument) => {
    if (instrument.quote !== 'CNY' || !instrument.board || (venue && instrument.venue !== venue)) return []
    const quote = simQuote(instrument, now)
    return [
      {
        symbol: instrument.ref,
        name: instrument.name ?? instrument.code,
        board: instrument.board,
        last: quote?.last ?? null,
        changePercent: quote?.changePercent ?? null,
        amount: quote?.quoteVolume ?? null,
        volume: quote ? Math.round(quote.quoteVolume / quote.last) : null,
        turnoverRate: Math.round((1 + (instrument.sim.seed % 97) / 10) * 100) / 100,
        volumeRatio: 1,
        marketCap: quote ? Math.round(quote.last * 2e9) : null,
        floatMarketCap: quote ? Math.round(quote.last * 1e9) : null,
      },
    ]
  })
  return { dataset: CN_SNAPSHOT.id, asOf: now, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}

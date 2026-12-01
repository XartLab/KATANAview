// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS } from './sim-market'
import { simTradeDate } from './cn-pools'
import { dragonTigerDayRows, dragonTigerStockRows } from '../cn-dragon-tiger-derived'
import {
  CN_DRAGON_TIGER,
  CN_DRAGON_TIGER_DATASETS,
  CN_DRAGON_TIGER_DAY,
  CN_DRAGON_TIGER_STOCKS,
} from '../wire/cn/dragon-tiger'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的龙虎榜（#628）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/dragon-tiger.ts）：模拟 A 股品种里两只上榜，其中一只同一天有两条上榜原因（两行），
// 席位表有买卖各五个，其中一个是机构专用。数是写死的，同一天取两次逐项相等；日子的核对同涨停四池（simTradeDate）。

const BEIJING = 8 * 3_600_000
const PROVIDER = 'sim'

/** 能力声明里的两项。 */
export const simCnDragonTigerSpecs = (): DatasetSpec[] =>
  CN_DRAGON_TIGER_DATASETS.map((definition) =>
    describeDataset(definition, {
      refresh: { kind: 'interval', seconds: 300 },
      origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
    }),
  )

export const isSimCnDragonTiger = (dataset: string): boolean =>
  CN_DRAGON_TIGER_DATASETS.some((definition) => definition.id === dataset)

const byCode = (code: string) => SIM_INSTRUMENTS.find((instrument) => instrument.code === code)!

/** 沪股通专用（真实源的席位名，按名字认北向）；用码点拼，这个文件不进翻译也不放中文字面量。 */
const NORTHBOUND_SEAT = String.fromCodePoint(0x6caa, 0x80a1, 0x901a, 0x4e13, 0x7528)
const REASON_RISE = 'Daily rise deviation above 7%'
const REASON_TURNOVER = 'Daily turnover rate above 20%'

function board(code: string, reason: string, netBuy: number, changePercent: number): DatasetRow {
  const instrument = byCode(code)
  const price = instrument.sim.price
  const buy = 3e8 + Math.max(netBuy, 0)
  const sell = buy - netBuy
  return {
    symbol: instrument.ref,
    name: instrument.name ?? instrument.code,
    reason,
    price,
    changePercent,
    netBuyAmount: netBuy,
    buyAmount: buy,
    sellAmount: sell,
    dealAmount: buy + sell,
    amount: 2e9,
    netBuyRatio: Math.round((netBuy / 2e9) * 10_000) / 100,
    dealRatio: Math.round(((buy + sell) / 2e9) * 10_000) / 100,
    turnoverRate: 12.5,
    floatMarketCap: Math.round(price * 1e9),
    // 上榜后涨幅：最近一天上榜的还没有，这里统一给 1 日和 2 日没有（null），后面的有。
    change1d: null,
    change2d: null,
    change5d: 4.2,
    change10d: -1.1,
  }
}

function seat(
  symbol: string,
  side: 'buy' | 'sell',
  rank: number,
  name: string,
  code: string,
  amount: number,
): DatasetRow {
  const own = side === 'buy'
  return {
    symbol,
    side,
    rank,
    seat: name,
    seatCode: code,
    institution: code === '0',
    buyAmount: own ? amount : 1e6,
    buyRatio: own ? Math.round((amount / 2e9) * 10_000) / 100 : 0.05,
    sellAmount: own ? 1e6 : amount,
    sellRatio: own ? 0.05 : Math.round((amount / 2e9) * 10_000) / 100,
    netAmount: own ? amount - 1e6 : 1e6 - amount,
    reason: REASON_RISE,
  }
}

function seats(symbol: string): DatasetRow[] {
  return (['buy', 'sell'] as const).flatMap((side) =>
    [1, 2, 3, 4, 5].map((rank) => {
      // 买入榜第 1、卖出榜第 2 是机构专用（同一天可以又买又卖）。
      const institution = (side === 'buy' && rank === 1) || (side === 'sell' && rank === 2)
      return seat(
        symbol,
        side,
        rank,
        institution ? 'Institutional seat' : rank === 5 ? NORTHBOUND_SEAT : `Sim securities branch ${rank}`,
        institution ? '0' : `9000${rank}`,
        (6 - rank) * 1e7,
      )
    }),
  )
}

/** 取一张模拟龙虎榜；参数不对抛 invalid_request。 */
export async function querySimCnDragonTiger(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = CN_DRAGON_TIGER_DATASETS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const { date: requested, symbol } = parsed.data as { date?: string; symbol?: string }
  const date = simTradeDate(now, requested)
  const asOf = Math.min(now, Date.parse(`${date}T00:00:00Z`) - BEIJING + 15 * 3_600_000)
  let rows: DatasetRow[]
  const daily = [
    board('605990', REASON_RISE, 8e7, 10),
    // 同一只票同一天的第二条上榜原因，另起一行。
    board('605990', REASON_TURNOVER, 8e7, 10),
    board('689990', REASON_RISE, -1.5e8, -9.8),
  ]
  // 全日席位与上榜个股（#2463）：跟真实源同一份算法（cn-dragon-tiger-derived.ts），拼的是上面两只票的模拟席位。
  // 第一只在模拟涨停池里（2 连板、有题材），第二只不在：封板是 false、连板与题材是 null。
  const listed = ['605990', '689990'].map((code) => byCode(code).ref)
  const day = () => dragonTigerDayRows(daily, new Map(listed.map((ref) => [ref, seats(ref)])))
  if (dataset === CN_DRAGON_TIGER.id) rows = daily
  else if (dataset === CN_DRAGON_TIGER_DAY.id) rows = day()
  else if (dataset === CN_DRAGON_TIGER_STOCKS.id)
    rows = dragonTigerStockRows(daily, day(), {
      streaks: new Map([[listed[0]!, 2]]),
      themes: new Map([[listed[0]!, 'Sim theme']]),
    })
  else {
    const known = SIM_INSTRUMENTS.find((instrument) => instrument.ref === symbol)
    // 模拟的席位只给上了日榜的两只，别的票这一天没上榜，是空表（跟真实源一样，不编席位）。
    rows = known && ['605990', '689990'].includes(known.code) ? seats(known.ref) : []
  }
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
}

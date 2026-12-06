// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { simTradeDate } from './cn-pools'
import { simTwoMarketCum } from './cn-intraday'
import { turnoverProjectionRows, PROJECTION_DAYS, type CumDay } from '../cn-limit-desk'
import { previousTradingDay } from '../rules'
import { CN_TURNOVER_PROJECTION } from '../wire/cn/turnover'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟的两市预测成交（cn.turnoverProjection，#2739）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 所选那天的累计成交额跟模拟分时 cn.intraday 同一份（上证 + 深证综指）；往日的节奏按日子各给一个不同的形状（进度的幂 1.04 到 1.16、全天 0.9 到 1.1 倍），
// 走市场包同一份算法（turnoverProjectionRows）。在盘中只给到此刻那一分钟；09:30 前的今天、非交易日照涨停池的规矩抛 not_ready / non_trading_day。

const DAY = 86_400_000
const PROVIDER = 'sim'

export const simCnTurnoverSpecs = (): DatasetSpec[] => [
  describeDataset(CN_TURNOVER_PROJECTION, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnTurnover = (dataset: string): boolean => dataset === CN_TURNOVER_PROJECTION.id

/** 往日的节奏形状：由日子定死，每天不同。 */
function pastShape(date: string) {
  const index = Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
  return { power: 1.04 + (index % 4) * 0.04, scale: 0.9 + ((index * 7) % 5) * 0.05 }
}

export async function querySimCnTurnover(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  if (!isSimCnTurnover(dataset)) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_TURNOVER_PROJECTION.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const date = simTradeDate(now, (parsed.data as { date?: string }).date)
  const history: CumDay[] = []
  let day = date
  for (let count = 0; count < PROJECTION_DAYS; count++) {
    day = previousTradingDay(day, 'cn')
    history.push({ date: day, points: simTwoMarketCum(day, Number.POSITIVE_INFINITY, pastShape(day)) })
  }
  const rows = turnoverProjectionRows({ date, points: simTwoMarketCum(date, now) }, history)
  const last = rows.at(-1)?.time
  const asOf = typeof last === 'number' ? last : now
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { ashareTurnoverProjection, type AshareCumDay } from '@katanaview/data-engine'
import { previousTradingDay } from '@katanaview/market/rules'
import { simTradeDate, simTwoMarketCum } from '@katanaview/market/sim'
import { CN_TURNOVER_PROJECTION } from '@katanaview/market/wire/cn/turnover'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { turnoverRowsOf } from '../exchanges/ashare/intraday.ts'

// 模拟的两市预测成交（cn.turnoverProjection）：只给开发与测试。累计成交额跟模拟分时同一份（上证 + 深证综指），往日节奏按日子各给一个形状，
// 算法走 data-engine，跟真实源一份。盘中只给到此刻那一分钟。

const DAY = 86_400_000
/** 往日给几天：跟引擎用的节奏天数一样（turnover.rs 的 DAYS）。 */
const PAST_DAYS = 5
const PROVIDER = 'sim'

export const simCnTurnoverSpecs = (): DatasetSpec[] => [
  describeDataset(CN_TURNOVER_PROJECTION, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnTurnover = (dataset: string): boolean => dataset === CN_TURNOVER_PROJECTION.id

/** 往日的节奏形状：由日子定死，每天不同；power 在 1（跟今天一样的节奏）上下，有的天早盘重一点、有的天轻一点。 */
function pastShape(date: string) {
  const index = Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)
  return { power: 0.94 + (index % 4) * 0.04, scale: 0.9 + ((index * 7) % 5) * 0.05 }
}

export async function querySimCnTurnover(
  clock: { now(): number },
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  if (!isSimCnTurnover(dataset)) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = CN_TURNOVER_PROJECTION.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const date = simTradeDate(now, (parsed.data as { date?: string }).date)
  const history: AshareCumDay[] = []
  let day = date
  for (let count = 0; count < PAST_DAYS; count++) {
    day = previousTradingDay(day, 'cn')
    history.push({ date: day, points: simTwoMarketCum(day, Number.POSITIVE_INFINITY, pastShape(day)) })
  }
  const rows = turnoverRowsOf(date, ashareTurnoverProjection({ date, points: simTwoMarketCum(date, now) }, history))
  const last = rows.at(-1)?.time
  const asOf = typeof last === 'number' ? last : now
  return { dataset, asOf, availableAt: asOf, source: { provider: PROVIDER, fallback: false }, rows }
}

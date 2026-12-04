// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { simFundFlowRows } from './cn-attention'
import { querySimCnHistory } from './cn-history'
import { querySimCnPool, simTradeDate } from './cn-pools'
import { querySimCnSnapshot } from './cn-snapshot'
import { cnBoardLeaderRows, cnBoardRotationRows } from '../cn-sectors'
import { previousTradingDay } from '../rules'
import { CN_ROTATION_DAYS, CN_SECTOR_DATASETS, type CnBoardRotationParams } from '../wire/cn/sectors'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的板块分析（#2645）：板块轮动矩阵与板块龙头，跟真实源跑同一份算法（cn-sectors.ts）。
// 只给开发与测试，是模拟，不是真实数据（决策记录 0009）；正式构建碰不到（依赖规则 no-sim-in-product）。
// 轮动矩阵的每一天取模拟资金流向（cn-attention.ts）那天的板块，模拟源每天都有，所以没有缺的日子；真实源只有存过档的日子（见服务的 sectors.ts）。
// 龙头取模拟板块成分（cn-history.ts）配模拟快照的量比与模拟涨停梯队的连板数。

const PROVIDER = 'sim'
const ORIGIN = { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' }

export const simCnSectorSpecs = (): DatasetSpec[] =>
  CN_SECTOR_DATASETS.map((definition) =>
    describeDataset(definition, { refresh: { kind: 'interval', seconds: 60 }, origin: ORIGIN }),
  )

export const isSimCnSectors = (dataset: string): boolean =>
  CN_SECTOR_DATASETS.some((definition) => definition.id === dataset)

/** 从 end 往回数 count 个交易日，旧到新。 */
function tradingDays(end: string, count: number): string[] {
  const days = [end]
  while (days.length < count) days.unshift(previousTradingDay(days[0]!, 'cn'))
  return days
}

export async function querySimCnSectors(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const definition = CN_SECTOR_DATASETS.find((item) => item.id === dataset)
  if (!definition) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = definition.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const now = clock.now()
  const source = { provider: PROVIDER, fallback: false } as const
  if (dataset === 'cn.boardRotation') {
    const input = parsed.data as CnBoardRotationParams
    const end = simTradeDate(now, input.date)
    const days = tradingDays(end, input.days ?? CN_ROTATION_DAYS.default)
    const rows = cnBoardRotationRows(days.map((date) => ({ date, rows: simFundFlowRows(input.type, date) })))
    return { dataset, asOf: now, availableAt: now, source, rows }
  }
  const { board } = parsed.data as { board: string }
  if (!board) return { dataset, asOf: now, availableAt: now, source, rows: [] }
  const [members, snapshot, ladder] = await Promise.all([
    querySimCnHistory(clock, 'cn.boardMembers', { board }),
    querySimCnSnapshot(clock, {}),
    querySimCnPool(clock, 'cn.ladder', {}),
  ])
  const ratio = new Map(snapshot.rows.map((row) => [String(row.symbol), row.volumeRatio]))
  const streak = new Map(
    ladder.rows.filter((row) => row.status === 'sealed').map((row) => [String(row.symbol), row.tier]),
  )
  const rows = cnBoardLeaderRows(
    members.rows,
    (symbol) => (typeof ratio.get(symbol) === 'number' ? (ratio.get(symbol) as number) : null),
    (symbol) => (typeof streak.get(symbol) === 'number' ? (streak.get(symbol) as number) : 0),
  )
  return { dataset, asOf: members.asOf, availableAt: now, source, rows }
}

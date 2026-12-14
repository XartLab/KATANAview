// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { simFactors } from './sim-market'
import { CN_ADJUST_FACTORS } from '../wire/cn/market'
import { describeDataset, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的复权因子数据集（cn.adjustFactors，#2693）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。
// 跟模拟行情复权用的是同一组因子（simFactors），图表标注「最近一次因子日期」从这里取，跟图上复权的口径对得上。

const ORIGIN = { provider: 'sim', official: false, note: 'Deterministic simulated data, not a real market' }

export const simCnAdjustFactorSpecs = (): DatasetSpec[] => [
  describeDataset(CN_ADJUST_FACTORS, { refresh: { kind: 'once' }, origin: ORIGIN }),
]

export const isSimCnAdjustFactors = (dataset: string): boolean => dataset === CN_ADJUST_FACTORS.id

export async function querySimCnAdjustFactors(clock: SimClock, params: Record<string, unknown>): Promise<DatasetTable> {
  const parsed = CN_ADJUST_FACTORS.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', parsed.error.issues[0]?.message ?? 'invalid params')
  const at = clock.now()
  return {
    dataset: CN_ADJUST_FACTORS.id,
    asOf: at,
    availableAt: at,
    source: { provider: 'sim', fallback: false },
    // PIT：模拟时钟那一刻还没生效的不给（跟真实源只给今天以前生效的一样）。
    rows: simFactors(parsed.data.symbol)
      .filter((item) => item.time <= at)
      .map(({ time, factor }) => ({ date: time, factor })),
  }
}

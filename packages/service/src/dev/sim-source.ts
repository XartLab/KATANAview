// SPDX-License-Identifier: AGPL-3.0-only
// 模拟市场作为服务里的数据源（#324）：第一个适配器，也是现在唯一一个。只在开发 / 测试入口里装配（依赖规则 no-sim-in-product），
// 正式入口（child.ts、index.ts）的依赖图里没有它，打出来的 service.cjs 里搜不到模拟品种。
// 周期合成（withResample）从前端搬到这里：模拟市场能算任意周期的桶，所以声明全都原生（intervals: 'all'），包装透传、行为不变。
// 数据集（#441）：一张确定性的模拟「涨跌排行」（sim.movers，@katanaview/market/sim 的 dataset.ts），分析层与浏览器测试拿它当夹具；是模拟，不是真实数据。
// 模拟 A 股的涨停四池（#627，cn-pools.ts）和真实源同编号，A 股看板与浏览器测试用。

import { withResample } from '@katanaview/market'
import {
  createSimFeed,
  isSimCnPool,
  loadSimDirectory,
  querySimCnPool,
  querySimDataset,
  SIM_EPOCH,
  SIM_VENUES,
  simCnPoolSpecs,
  simDatasetSpecs,
  subscribeSimQuotes,
} from '@katanaview/market/sim'
import {
  CAPABILITY_IDS,
  WireError,
  type ReasonCode,
  type ServedSource,
  type ServiceClock,
  type SourceInfo,
} from '@katanaview/market/wire'
import type { SourceAdapter } from '../sources.ts'

export const SIM_SOURCE_ID = 'sim'

/** 数据集取不到的原因（线上的原因码，见 wire/protocol）。 */
export type SimFault = { reason: { code: ReasonCode; text: string } | null }

/** 只给 K 线的数据源缺的这几项（逐笔、盘口、盘口历史，和由它们算出来的）；测试车道的 barsOnly 用（#970）。 */
const BARS_ONLY_MISSING = ['trades', 'tradeQuotes', 'liquidations', 'depth', 'depthHistory', 'volumeAtPrice'] as const

export function simSourceInfo({ barsOnly = false }: { barsOnly?: boolean } = {}): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = id === 'bars' ? { ok: true, intervals: 'all' } : { ok: true }
  if (barsOnly)
    for (const id of BARS_ONLY_MISSING)
      capabilities[id] = { ok: false, reason: { code: 'source_unsupported', text: '这个模拟数据源只提供 K 线' } }
  // 模拟市场没有账户：不假装有（不画假数据）。
  for (const id of ['account', 'trading'] as const)
    capabilities[id] = { ok: false, reason: { code: 'source_unsupported', text: '模拟行情没有账户' } }
  return {
    id: SIM_SOURCE_ID,
    venues: [...SIM_VENUES],
    name: '模拟行情',
    scope: '开发与测试',
    note: '确定性的模拟市场，不是真实行情',
    firstTime: SIM_EPOCH,
    state: 'ready',
    capabilities,
    datasets: [...simDatasetSpecs(), ...simCnPoolSpecs()],
  }
}

const resampled = (clock: ServiceClock) => withResample(createSimFeed(clock), { native: () => 'all' })

/** 只留 K 线的两个方法：逐笔、盘口这些可选方法不在对象上，跟前端对「没有就不提供」的约定一致。 */
const barsOnlyFeed = (full: NonNullable<ServedSource['feed']>): NonNullable<ServedSource['feed']> => ({
  getBars: (request) => full.getBars(request),
  subscribeBars: (request, onBar, onStatus, onReset) => full.subscribeBars(request, onBar, onStatus, onReset),
})

/**
 * barsOnly：同一个 sim 数据源，只留 K 线——能力声明如实写缺逐笔与盘口，数据源对象上也没有对应的方法。
 * 只有测试车道开得出来（dev/lanes.ts），用来走「数据源只有 K 线」的流程（J01 第 5 步）。
 */
export function simAdapter({
  barsOnly = false,
  fault,
}: {
  barsOnly?: boolean
  /** 测试车道让数据集取不到：reason 是 null 时照常取，否则每次 query 都抛这个原因（测「一格坏了留着最后的画面」，决策记录 0037）。 */
  fault?: SimFault
} = {}): SourceAdapter {
  const info = simSourceInfo({ barsOnly })
  return {
    info: () => info,
    open: (clock) => ({
      feed: barsOnly ? barsOnlyFeed(resampled(clock)) : resampled(clock),
      directory: async () => loadSimDirectory(clock),
      subscribeQuotes: (refs, onQuotes) => subscribeSimQuotes(refs, onQuotes, clock),
      query: (dataset, params) => {
        if (fault?.reason) {
          const { code, text } = fault.reason
          throw new WireError('source_error', text, { code, text })
        }
        return isSimCnPool(dataset) ? querySimCnPool(clock, dataset, params) : querySimDataset(clock, dataset, params)
      },
    }),
  }
}

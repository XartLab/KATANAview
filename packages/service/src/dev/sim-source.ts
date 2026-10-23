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
import { CAPABILITY_IDS, type SourceInfo } from '@katanaview/market/wire'
import type { SourceAdapter } from '../sources.ts'

export const SIM_SOURCE_ID = 'sim'

export function simSourceInfo(): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = id === 'bars' ? { ok: true, intervals: 'all' } : { ok: true }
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

export function simAdapter(): SourceAdapter {
  const info = simSourceInfo()
  return {
    info: () => info,
    open: (clock) => ({
      feed: withResample(createSimFeed(clock), { native: () => 'all' }),
      directory: async () => loadSimDirectory(clock),
      subscribeQuotes: (refs, onQuotes) => subscribeSimQuotes(refs, onQuotes, clock),
      query: (dataset, params) =>
        isSimCnPool(dataset) ? querySimCnPool(clock, dataset, params) : querySimDataset(clock, dataset, params),
    }),
  }
}

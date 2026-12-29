// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源（#450）做 A 股能力路由里「财务报表」的候选（#3021）：配置里接了标准数据集 cn.financials 的连接，
// 在「A 股数据源」的财务报表那一行可以选它；选了以后 A 股这一个数据源的 cn.financials 经这个连接的适配器取（同界面取表走的那条路，
// 限频按配置的 rpm 排队）。别的能力不从这里来：按配置接的行情（records）另有自己的数据源，不进 A 股的路由。
// 清单跟着配置变（加、改、删连接）：同一个适配器对象只造一个 provider，组合层按 provider 对象缓存取数方法，换了配置旧的跟着作废。

import { CN_FINANCIALS } from '@katanaview/market/wire/cn/financials'
import { WireError } from '@katanaview/market/wire/protocol'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { AshareProvider, AshareProviderSet } from '../ashare/routing.ts'
import type { AdapterSet, SourceAdapter } from '../../sources.ts'

const declaresFinancials = (adapter: SourceAdapter) =>
  adapter.info().datasets?.some((spec) => spec.id === CN_FINANCIALS.id) ?? false

export function customFinancialProviders(custom: AdapterSet): AshareProviderSet {
  const made = new WeakMap<SourceAdapter, AshareProvider>()
  const providerOf = (adapter: SourceAdapter): AshareProvider => {
    const found = made.get(adapter)
    if (found) return found
    const info = adapter.info()
    const provider: AshareProvider = {
      id: info.id,
      name: info.name,
      provides: ['financials'],
      open: (clock: ServiceClock) => {
        let source: ReturnType<SourceAdapter['open']> | null = null
        return {
          financials: async (params, signal) => {
            source ??= adapter.open(clock)
            if (!source.query) throw new WireError('unsupported', `${info.id} has no query`)
            return source.query(CN_FINANCIALS.id, params, signal)
          },
        }
      },
    }
    made.set(adapter, provider)
    return provider
  }
  return {
    list: () => custom.list().filter(declaresFinancials).map(providerOf),
    watch: (listener) => custom.watch(listener),
  }
}

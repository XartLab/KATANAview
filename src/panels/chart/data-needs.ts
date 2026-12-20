// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import type { DataNeed } from './indicators/indicators'

// 指标（组合）要的数据，当前数据源给不给得了（#1653）。判法跟面板的空态一致：逐笔 = 数据源能取历史逐笔并订阅实时逐笔
// （k线之外的成交带、足迹按它建柱），L2 = 数据源能订阅盘口；持仓量是外部数据集，要有连着的数据源提供它。

export type DataHave = Readonly<Record<DataNeed, boolean>>

export function dataHave(feed: Datafeed, openInterest: boolean): DataHave {
  return {
    tape: feed.getTrades !== undefined && feed.subscribeTrades !== undefined,
    book: feed.subscribeDepth !== undefined,
    'open-interest': openInterest,
  }
}

/** 要的数据里当前给不了的；have 是 null（品种的数据源没连）时全都给不了。 */
export function missingNeeds(needs: readonly DataNeed[], have: DataHave | null): DataNeed[] {
  return needs.filter((need) => !have?.[need])
}

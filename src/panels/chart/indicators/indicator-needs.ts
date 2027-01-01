// SPDX-License-Identifier: AGPL-3.0-only
import { studyDef } from '@katanaview/chart'
import { needName, type DataNeed, type IndicatorDef } from './indicators'

export function needOf(item: IndicatorDef): DataNeed | null {
  if (item.external) return item.external
  // 「Delta 与量」那一类没有逐笔时退回 K 线的主动买入量，照样能画；订单流、足迹两类要每个价位、每笔单，没有逐笔就是空的。
  const tape = item.category === 'orderflow' || item.category === 'clusters'
  return tape && studyDef(item.ref)?.needs === 'trades' ? 'tape' : null
}

export function requirementOf(item: IndicatorDef): string | null {
  const need = needOf(item)
  return need === null ? null : needName(need)
}

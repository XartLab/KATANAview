// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import { withDerivatives, type Wanted } from '@katanaview/market/with-derivatives'
import { useMemo } from 'react'
import { serviceSources } from '../../connections/sources/service-sources'
import type { Layer } from '../kit/types'

// 图上有持仓量、资金费率、强平指标时，给图的数据源套上衍生品对齐（market 包的 withDerivatives）：柱上带 openInterest、fundingRate、
// liqLong、liqShort，指标只读柱。哪类指标没有加就不取那类（不白占交易所接口，也不白订强平流）；数据源没有这些数据集
// （现货、模拟、A 股）取不到时那一类留空，柱照常。

const REFS: Readonly<Record<string, keyof Wanted>> = {
  'open-interest': 'openInterest',
  'funding-rate': 'funding',
  liquidations: 'liquidations',
}

/** 图层里要的是哪几类衍生品数据（隐藏的图层不算）。 */
export function wantedDerivatives(layers: readonly Layer[]): Wanted | null {
  const wanted: Wanted = { openInterest: false, funding: false, liquidations: false }
  let any = false
  for (const layer of layers) {
    const kind = REFS[layer.ref]
    if (kind && !layer.hidden) {
      wanted[kind] = true
      any = true
    }
  }
  return any ? wanted : null
}

/** 套上衍生品对齐的数据源；没有要的指标、没有数据源就是原样。 */
export function useDerivativesFeed(
  sourceId: string | null,
  feed: Datafeed | null,
  layers: readonly Layer[],
): Datafeed | null {
  const wanted = wantedDerivatives(layers)
  const key = wanted ? `${Number(wanted.openInterest)}${Number(wanted.funding)}${Number(wanted.liquidations)}` : ''
  return useMemo(() => {
    if (!feed || !sourceId || !wanted) return feed
    return withDerivatives(feed, serviceSources.query(sourceId) ?? undefined, { want: wanted })
    // wanted 每次渲染是新对象，按内容（key）比。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed, sourceId, key])
}

// SPDX-License-Identifier: AGPL-3.0-only
import { attachBidAsk } from '@katanaview/chart'
import { useEffect } from 'react'
import { useResolvedSymbol } from '../../kit/symbol/resolve-symbol'
import { bidAskShown } from '../appearance/axis-values'
import type { ChartFeatureEnv } from '../feature-env'

// 图上的买一、卖一（#196）：设置里「Bid 和 Ask」不是隐藏时，订阅这个品种的实时盘口，把最优买卖价交给图；线与价格轴标签画不画、
// 什么颜色由引擎选项决定（LiveChart 的 chartOptions）。关着不订阅：盘口每 100ms 推一次，没人要就不收。
// 数据源没有盘口、断线、盘口还没到时图上没有价，两条线都不画（不拿现价顶）。

/** 设置 bidAsk 换成引擎选项的值（off / label / line / both，见 axis-values.ts）决定订不订。 */
export function useBidAsk({ api, ctx, symbol }: ChartFeatureEnv) {
  const mode = bidAskShown(ctx.settings)
  const resolved = useResolvedSymbol(symbol)
  const feed = resolved.state === 'ready' ? resolved.feed : null
  const wanted = mode === 'label' || mode === 'line' || mode === 'both'
  useEffect(() => {
    if (!api || !feed || !wanted) return
    return attachBidAsk(api, feed, { symbol }).detach
  }, [api, feed, wanted, symbol])
}

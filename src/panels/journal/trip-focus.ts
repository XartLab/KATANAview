// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Trip } from '@katanaview/ledger'
import type { ActionResult, PanelContext } from '../kit/types'

// 「在图上看」（#578）：照 TradingView 点策略测试器交易列表里的一笔，主图滚到那一笔（成交标记在图上，见图表设置 › 交易 › 成交标记）。
// 日志面板不自带图：它让联动组里的图表换到这个品种（symbol 动作，同「交易」表点一行），再把可见范围摆到这一笔的开仓到平仓（showRange 动作，
// 图自己前后留出上下文，见 chart/go-to-date.ts 的 focusWindow）。面板之间只经 ctx.dispatch（决策记录 0003），工作区里的图是用户自己在看的，
// 换的是它的品种和视野，不是另造一张。

/** 要看的这一段：开仓到平仓；进行中的一笔右边到「现在」。 */
export function tripShowRange(trip: Pick<Trip, 'instrument' | 'openTime' | 'closeTime'>, now: number) {
  return { symbol: trip.instrument, from: trip.openTime, to: Math.max(trip.openTime, trip.closeTime ?? now) }
}

export function showTripOnChart(
  ctx: Pick<PanelContext, 'instance' | 'dispatch'>,
  trip: Pick<Trip, 'id' | 'instrument' | 'openTime' | 'closeTime'>,
  now: number,
): ActionResult {
  if (ctx.instance.group === null)
    return { ok: false, message: t`先联动：给日志和图表选同一个联动组（面板左上角的圆点），才能在图上打开。` }
  const target = tripShowRange(trip, now)
  if (ctx.instance.symbol !== target.symbol) {
    const changed = ctx.dispatch({ type: 'symbol', symbol: target.symbol })
    if (!changed.ok) return changed
  }
  return ctx.dispatch({ type: 'showRange', ...target, trip: trip.id })
}

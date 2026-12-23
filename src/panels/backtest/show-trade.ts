// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ActionResult, PanelContext } from '../kit/types'

// 交易 K 线弹层的「在图表里打开」（#2852）：让联动组里的图表换到这笔交易的品种、摆到进场到出场这一段（图自己前后留上下文，
// 见 chart/go-to-date.ts 的 focusWindow）。跟交易日志的「在图上看」（journal/trip-focus.ts，#578）、数据体检的「在图上看」
// （data-status/show-on-chart.ts，#2787）走同一对面板动作：先 symbol 再 showRange，只经 ctx.dispatch（决策记录 0003）。
// 面板之间不互相引入，所以照它们的做法写了一份。

export function showTradeOnChart(
  ctx: Pick<PanelContext, 'instance' | 'dispatch'>,
  target: { symbol: string; from: number; to: number },
): ActionResult {
  if (ctx.instance.group === null)
    return { ok: false, message: t`先联动：给回测面板和图表选同一个联动组（面板左上角的圆点），才能在图表里打开。` }
  if (ctx.instance.symbol !== target.symbol) {
    const changed = ctx.dispatch({ type: 'symbol', symbol: target.symbol })
    if (!changed.ok) return changed
  }
  return ctx.dispatch({ type: 'showRange', ...target })
}

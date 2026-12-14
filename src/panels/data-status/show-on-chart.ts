// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { ActionResult, PanelContext } from '../kit/types'
import { dayRange } from './data-health-model'

// 「在图上看」（#2787）：体检的一条问题，让联动组里的图表换到这个品种、摆到那一天。同日志面板的「在图上看」（journal/trip-focus.ts，#578）
// 走的同一对面板动作——先 symbol 再 showRange（图等换好、数据到了再摆，前后留上下文）；面板之间只经 ctx.dispatch（决策记录 0003），
// 面板之间不互相引入，所以这里照它的做法写了一份，不引日志面板的文件。

export function showDayOnChart(
  ctx: Pick<PanelContext, 'instance' | 'dispatch'>,
  issue: { instrument: string; date: string },
): ActionResult {
  if (ctx.instance.group === null)
    return { ok: false, message: t`先联动：给「数据」和图表选同一个联动组（面板左上角的圆点），才能在图上打开。` }
  if (ctx.instance.symbol !== issue.instrument) {
    const changed = ctx.dispatch({ type: 'symbol', symbol: issue.instrument })
    if (!changed.ok) return changed
  }
  return ctx.dispatch({ type: 'showRange', symbol: issue.instrument, ...dayRange(issue.date) })
}

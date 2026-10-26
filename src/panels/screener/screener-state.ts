// SPDX-License-Identifier: AGPL-3.0-only
import { resolveColumns } from '../kit/config'
import type { ScreenState } from '../kit/screens'
import type { PanelAction, PanelContext } from '../kit/types'
import { parseConditions, SCREENER_FIELDS } from './screener-model'

// 面板正在用的条件、列、排序（面板设置与列配置）和方案（ScreenState）之间来回：存方案时取快照，选方案时写回面板。
// 写回只走 ctx.dispatch（跟 Agent 的 panelAction 同一个入口）。

/** 面板现在的样子：条件、看得见的列（按顺序）、排序。 */
export function currentState(ctx: PanelContext): ScreenState {
  const columns = resolveColumns(ctx.spec.columns, ctx.instance.config.columns)
    .filter((column) => column.visible)
    .map((column) => column.id)
  return {
    conditions: parseConditions(ctx.settings.conditions),
    columns,
    sort: typeof ctx.settings.sort === 'string' ? ctx.settings.sort : '',
  }
}

/** 换成这几列、这个顺序：品种列固定在最前（不能藏），其余不在里面的藏起来。 */
export function columnActions(columns: readonly string[]): PanelAction[] {
  const known = new Set(SCREENER_FIELDS.map((field) => field.id))
  const wanted = ['symbol', ...columns.filter((id) => id !== 'symbol' && known.has(id))]
  return [
    ...SCREENER_FIELDS.filter((field) => field.id !== 'symbol').map((field): PanelAction => ({
      type: 'column',
      id: field.id,
      visible: wanted.includes(field.id),
    })),
    ...wanted.map((id, to): PanelAction => ({ type: 'moveColumn', id, to })),
  ]
}

/** 选一份方案：条件、排序照它；方案里没记列（预设方案）就不动现在的列。 */
export function applyState(ctx: PanelContext, state: ScreenState) {
  ctx.dispatch({ type: 'set', key: 'conditions', value: JSON.stringify(state.conditions) })
  ctx.dispatch({ type: 'set', key: 'sort', value: state.sort })
  if (state.columns.length > 0) for (const action of columnActions(state.columns)) ctx.dispatch(action)
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { ColumnSpec, PanelAction, PanelContext } from '../kit/types'
import { positionsSpec } from './spec'

// 账户面板选「全部账户」时看的就是仓位簿。账户表也有浮动盈亏、手续费这些列，两张表的列宽和显隐要各记各的，
// 仓位簿的列在账户面板的存档里一律带前缀，进出仓位簿时换回来。
const PREFIX = 'book-'

export const embeddedBookColumns: ColumnSpec[] = (positionsSpec.columns ?? []).map((column) => ({
  ...column,
  id: PREFIX + column.id,
}))

export const isBookColumn = (id: string): boolean => id.startsWith(PREFIX)

/** 给仓位簿的上下文。allColumns 是账户面板存档里全部列的先后，挪列的位置要按它算。 */
export function embeddedBookContext(ctx: PanelContext, allColumns: readonly string[]): PanelContext {
  const { config } = ctx.instance
  const first = allColumns.findIndex(isBookColumn)
  const outward = (action: PanelAction): PanelAction => {
    if (action.type === 'column') return { ...action, id: PREFIX + action.id }
    if (action.type === 'moveColumn') return { ...action, id: PREFIX + action.id, to: first + action.to }
    return action
  }
  return {
    ...ctx,
    spec: positionsSpec,
    instance: {
      ...ctx.instance,
      config: {
        ...config,
        columns: config.columns
          .filter((column) => isBookColumn(column.id))
          .map((column) => ({ ...column, id: column.id.slice(PREFIX.length) })),
      },
    },
    dispatch: (action) => ctx.dispatch(outward(action)),
  }
}

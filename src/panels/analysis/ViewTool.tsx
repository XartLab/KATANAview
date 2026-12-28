// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { activeTool } from '../../analysis/tools'
import { parseViews, viewCandidates, viewName } from '../../analysis/view-switch'
import { knownDataset } from '../../connections/sources/sources'
import { i18n } from '../../i18n/i18n'
import { usePanelHost } from '../kit/host'
import type { MenuEntry, PanelContext } from '../kit/types'
import { ViewSwitch } from './ViewSwitch'
import { useViewSource } from '../kit/analysis-body/view-source'

// 工具条上的「画法」（issue #2225，决策记录 0058「落地」第 2 步）：同一份数据换着画，选了存在面板设置 views（{ 工具编号: 组件名 }）。
// 只对内置工具与「我的工具」出：Agent 给的定义没有工具编号；工具里不止一个数据组件、rows 不是单次 query 的也没有。
// 正文怎么套这个选择在 AnalysisBody。

/** 这个面板现在选的工具编号；Agent 给的定义（没有编号）是 null。 */
const toolKey = (ctx: PanelContext): string | null =>
  typeof ctx.settings.definition === 'string' && ctx.settings.definition ? null : String(ctx.settings.tool)

const chosenView = (ctx: PanelContext, key: string, candidates: readonly string[]): string => {
  const view = parseViews(ctx.settings.views)[key]
  return view !== undefined && candidates.includes(view) ? view : candidates[0]
}

/** 存一次选择：选回原来的（默认）就删掉这一项。 */
const saveView = (ctx: PanelContext, key: string, view: string, candidates: readonly string[]) => {
  const next = { ...parseViews(ctx.settings.views) }
  if (view === candidates[0]) delete next[key]
  else next[key] = view
  ctx.dispatch({ type: 'set', key: 'views', value: Object.keys(next).length > 0 ? JSON.stringify(next) : '' })
}

export function ViewTool({ ctx }: { ctx: PanelContext }) {
  const host = usePanelHost()
  const mine = useSelector(host.store, (state) => state.prefs.myTools)
  const source = useViewSource()
  const { i18n } = useLingui()
  const key = toolKey(ctx)
  const tool = useMemo(
    () => activeTool(ctx.settings.tool, ctx.settings.definition, mine),
    // 名字按当前语言取，语言变了重算（同 AnalysisBody）。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [ctx.settings.tool, ctx.settings.definition, mine, i18n.locale],
  )
  const candidates = useMemo(
    () => (key !== null && tool.definition ? viewCandidates(tool.definition, source) : []),
    [key, tool.definition, source],
  )
  if (key === null || candidates.length === 0) return null
  return (
    <ViewSwitch
      candidates={candidates}
      value={chosenView(ctx, key, candidates)}
      tool={tool.name}
      onChange={(view) => saveView(ctx, key, view, candidates)}
      className="k-tool"
    />
  )
}

/** 放不下收进 ⋮ 菜单的样子：用服务报过的数据集说明（⋮ 菜单里拿不到连接偏好，同自选列表的做法）。 */
export const viewToolEntry = (ctx: PanelContext): MenuEntry => {
  const key = toolKey(ctx)
  const tool = activeTool(ctx.settings.tool, ctx.settings.definition)
  const candidates =
    key !== null && tool.definition ? viewCandidates(tool.definition, (id) => knownDataset(id)?.spec ?? null) : []
  if (key === null || candidates.length === 0)
    return { type: 'item', label: t`画法：这份工具没有别的画法`, disabled: true, onSelect: () => {} }
  const value = chosenView(ctx, key, candidates)
  return {
    type: 'submenu',
    label: t`画法`,
    entries: candidates.map((view, index): MenuEntry => {
      const name = viewName(i18n, view)
      return {
        type: 'item',
        label: index === 0 ? t`${name}（默认）` : name,
        checked: view === value,
        onSelect: () => saveView(ctx, key, view, candidates),
      }
    }),
  }
}

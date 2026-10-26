// SPDX-License-Identifier: AGPL-3.0-only
import { activeTool, BUILT_IN_TOOLS } from '../../analysis/tools'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'

/** 选哪份分析工具（工具条左边，跟自选面板的列表选择一样：名字就是选择器）。Agent 给的那份排在最前，换成内置工具就清掉它。 */
export function AnalysisToolPicker({ ctx }: { ctx: PanelContext }) {
  const tool = activeTool(ctx.settings.tool, ctx.settings.definition)
  return (
    <DropdownTool
      className="kc-tool-text"
      title={`工具：${tool.name}——${tool.description}`}
      label={
        <>
          <b>{tool.name}</b>
          <span className="kc-caret" aria-hidden="true">
            ▾
          </span>
        </>
      }
      entries={toolEntries(ctx)}
    />
  )
}

export const toolEntries = (ctx: PanelContext): MenuEntry[] => {
  const tool = activeTool(ctx.settings.tool, ctx.settings.definition)
  const custom: MenuEntry[] = tool.custom
    ? [{ type: 'item', label: tool.name, checked: true, onSelect: () => {} }, { type: 'separator' }]
    : []
  return [
    ...custom,
    ...BUILT_IN_TOOLS.map((builtIn): MenuEntry => ({
      type: 'item',
      label: builtIn.name,
      checked: !tool.custom && ctx.settings.tool === builtIn.id,
      onSelect: () => {
        ctx.dispatch({ type: 'set', key: 'definition', value: '' })
        ctx.dispatch({ type: 'set', key: 'params', value: '' })
        ctx.dispatch({ type: 'set', key: 'tool', value: builtIn.id })
      },
    })),
  ]
}

// SPDX-License-Identifier: AGPL-3.0-only
import { BUILT_IN_TOOLS, builtInTool } from '../../analysis/tools'
import { DropdownTool } from '../kit/MenuEntries'
import type { MenuEntry, PanelContext } from '../kit/types'

/** 选哪份分析工具（工具条左边，跟自选面板的列表选择一样：名字就是选择器）。 */
export function AnalysisToolPicker({ ctx }: { ctx: PanelContext }) {
  const tool = builtInTool(ctx.settings.tool)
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

export const toolEntries = (ctx: PanelContext): MenuEntry[] =>
  BUILT_IN_TOOLS.map((tool) => ({
    type: 'item',
    label: tool.name,
    checked: builtInTool(ctx.settings.tool).id === tool.id,
    onSelect: () => ctx.dispatch({ type: 'set', key: 'tool', value: tool.id }),
  }))

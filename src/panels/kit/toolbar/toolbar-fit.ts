// SPDX-License-Identifier: AGPL-3.0-only
import type { MenuEntry, PanelContext, ToolSpec } from '../types'

// 工具条放不下时的算法（纯函数，PanelToolbar 量完宽度后调用）：收哪些进 ⋮、哪里画分隔线、⋮ 里怎么排。
// 收的顺序按 ToolSpec.fold（常用程度），不再是「从尾巴往前收」；没写 fold 的面板，所有工具同档，行为跟以前一样（右组尾、右组头、左组尾……）。

/** 组间留白的宽（panel.css 的 .kc-toolbar .k-tool-slot[data-sep]::before；2026-12-02 起不画竖线，只留白）。 */
export const SEP_WIDTH = 8

const DEFAULT_FOLD = 5
const rank = (tool: ToolSpec) => tool.fold ?? DEFAULT_FOLD

/**
 * 在 budget 宽度里放不下时，返回要收起来的工具 id。tools 是左组加右组、按显示顺序的全部工具；
 * 宽度为 0 的（还没有数据的行情块）不占位，也不用收；keep 的不收，收光了还放不下就由工具条裁掉。
 */
export function foldTools(tools: readonly ToolSpec[], width: (tool: ToolSpec) => number, budget: number): Set<string> {
  const folded = new Set<string>()
  let used = tools.reduce((sum, tool) => sum + width(tool), 0)
  while (used > budget) {
    let pick = -1
    for (let index = 0; index < tools.length; index++) {
      const tool = tools[index]
      if (tool.keep || folded.has(tool.id) || width(tool) === 0) continue
      if (pick < 0 || rank(tool) >= rank(tools[pick])) pick = index
    }
    if (pick < 0) break
    folded.add(tools[pick].id)
    used -= width(tools[pick])
  }
  return folded
}

/** 一格「⋮」/「»」占的宽。 */
export const MORE_WIDTH = 24

/**
 * 在容器宽 clientWidth 里放工具：面板的 ⋮ 永远占一格；有东西收起、而且收起的工具在 ⋮ 里有项（menu / menuItems）时再多占一格「»」，
 * 占了以后可能又要多收，所以算到稳定为止（最多两轮：占的格数只增不减）。
 */
export function fitTools(
  tools: readonly ToolSpec[],
  width: (tool: ToolSpec) => number,
  clientWidth: number,
): Set<string> {
  let chevrons = 0
  let next = new Set<string>()
  for (let round = 0; round < 2; round++) {
    next = foldTools(tools, width, clientWidth - MORE_WIDTH * (1 + chevrons))
    const needed = tools.some((tool) => next.has(tool.id) && (tool.menu || tool.menuItems)) ? 1 : 0
    if (needed === chevrons) break
    chevrons = needed
  }
  return next
}

/**
 * 哪些工具的前面要画分隔线：同一侧、没被收起的相邻两个工具，都写了 cluster 而且不一样。
 * 被收起的不参与（分组里头一个被收了，下一个顶上去，分隔线跟着它）。
 */
export function separatorIds(tools: readonly ToolSpec[], folded: ReadonlySet<string>): Set<string> {
  const ids = new Set<string>()
  let previous: ToolSpec | null = null
  for (const tool of tools) {
    if (folded.has(tool.id)) continue
    if (previous?.cluster && tool.cluster && previous.cluster !== tool.cluster) ids.add(tool.id)
    previous = tool
  }
  return ids
}

/** ⋮ 里的项：收起来的工具按显示顺序，分组变了画一条分隔线；只读的信息块（没有 menu）不进。 */
export function overflowEntries(ctx: PanelContext, overflow: readonly ToolSpec[]): MenuEntry[] {
  const entries: MenuEntry[] = []
  let cluster: string | undefined
  for (const tool of overflow) {
    const made = tool.menuItems?.(ctx) ?? (tool.menu ? [tool.menu(ctx)] : [])
    if (made.length === 0) continue
    if (entries.length && cluster && tool.cluster && cluster !== tool.cluster) entries.push({ type: 'separator' })
    entries.push(...made)
    cluster = tool.cluster ?? cluster
  }
  return entries
}

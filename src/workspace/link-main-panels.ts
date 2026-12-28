// SPDX-License-Identifier: AGPL-3.0-only
import { isBoardPanel } from '../analysis/board'
import { activeTool, type MyTool } from '../analysis/tools'
import { resolveSettings } from '../panels/kit/config'
import { linkMainWidgets, type LinkMain } from '../panels/kit/link-main'
import type { PanelInstance } from '../panels/kit/types'
import { specFor } from '../panels/registry'
import type { WorkspacePane } from './model'

/**
 * 这个面板的标题栏画得出品种框：工具条里有品种工具，而且它真的画出来。
 * 分析面板的品种工具有两道条件，这里照它们一样判（不然选中一个不画框的分析面板当主面板，组里别的格子又把品种工具让了出去，
 * 整组没有地方能选品种，#2365 Codex P2）：
 * - 放着看板时没有（analysis/spec.tsx 的 notBoard）；
 * - 当前工具不绑联动品种（/symbol）时 AnalysisSymbolBlock 返回 null。按面板实际的设置（resolveSettings，同面板拿到的 ctx.settings）
 *   与「我的工具」清单（mine，同 AnalysisSymbolBlock 读的 prefs.myTools）问 activeTool。扩展登记的工具还没取到时 keys 是空的，
 *   算作不画：组里别的面板顶上；取到以后画布按扩展工具清单重算映射（WorkspaceCanvas 的 usePackTools）。
 * 前提：品种工具是 `keep: true`，用户不能在工具条设置里把它隐藏（kit/config.ts 的 orderedTools 不认 keep 项的隐藏）。
 * 以后品种工具允许隐藏，这里也要问真正画出来的（否则主面板藏了框，整组一个都没有）。
 */
export function hasSymbolBlock(widget: PanelInstance, mine: readonly MyTool[] = []): boolean {
  const spec = specFor(widget.kind)
  if (!(spec.tools ?? []).some((tool) => tool.id === 'symbol')) return false
  if (widget.kind !== 'analysis') return true
  const settings = resolveSettings(spec, widget.config.settings)
  if (isBoardPanel(settings)) return false
  return activeTool(settings.tool, settings.definition, mine).keys.has('symbol')
}

/** 眼下看得见哪些格子：solo 是最大化或窄屏时唯一画着的格子，hidden 是交易台收起的左右栏，floating 是移到浮窗的格子。 */
export type PaneView = { solo: string | null; hidden: readonly string[]; floating: readonly string[] }

/** 浮窗一直看得见（主窗口最大化、收起侧栏都盖不住它）；其余的有 solo 只看那一格，没有就是 hidden 之外的全部。 */
export const visiblePanes = (panes: readonly WorkspacePane[], { solo, hidden, floating }: PaneView) =>
  panes.filter((pane) => floating.includes(pane.id) || (solo === null ? !hidden.includes(pane.id) : pane.id === solo))

/**
 * 画布上每个联动组的主面板（panels/kit/link-main.ts）。只看看得见的格子（visiblePanes）里当前页签的面板，按面板放进来的先后（placed）。
 * 主窗口与浮窗合起来算一份：每组只有一个品种框（#2365 审查）。
 * 兜底：没有 placed 的（成套建出来的、旧存档里的）算最早，彼此按格子次序；旧存档里不再有无 placed 的面板时可删 `?? 0`。
 * mine 是个人偏好里的「我的工具」（分析面板用「我的工具」时，看它的定义绑没绑品种）。
 */
export function linkMainOf(panes: readonly WorkspacePane[], view: PaneView, mine: readonly MyTool[] = []): LinkMain {
  const shown = visiblePanes(panes, view)
    .flatMap((pane) => pane.widgets[pane.activeWidgetIndex] ?? [])
    .sort((a, b) => (a.placed ?? 0) - (b.placed ?? 0))
  return linkMainWidgets(shown, (widget) => hasSymbolBlock(widget, mine))
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { AgentMark, AgentOrigin, Layer, PanelInstance } from '../panels/kit/types'
import { specFor } from '../panels/registry'
import { mapWidgets, type WorkspaceState } from './model'

// 「Agent 生成 · 未核对」（#712）：试穿（#658、决策记录 0037）管「接不接受」，接受以后 Agent 做的面板、图层、分析工具的定义
// 跟内置的长得一样，几天后人就分不出哪个数是 Agent 写的。所以 Agent 做的东西在存档里常驻一个标记，只有人在界面上点「标为已核对」才清。
// 标记只由控制器在 Agent 的写入（window.katana 经 gate.ts 调进来、带着授权键）之后填：比较写入前后这个工作区的面板，
// 什么算「Agent 做的」写在 markAgentWrites 里。Agent 交来的动作里带的 origin / verified 一律不认（动作本来就不会把它们抄进存档）。
// 纯函数。

/** 一次 Agent 写入的身份：授权键（kind:name）。由 gate.ts 的 ctx 给，不来自 Agent 交的参数。 */
export type AgentWriter = { agent: string }

export const agentOrigin = (writer: AgentWriter, at = new Date()): AgentOrigin => ({
  kind: 'agent',
  agent: writer.agent,
  at: at.toISOString(),
})

/** 打上（或重新打上）标记：谁、什么时候，回到未核对。 */
export const stampAgent = <T extends AgentMark>(item: T, origin: AgentOrigin): T => ({
  ...item,
  origin,
  verified: false,
})

/** 去掉标记（人做的东西上不该有的标记，比如 Agent 加载的模板里夹带的）。 */
const withoutMark = <T extends AgentMark>(item: T): T => {
  if (item.origin === undefined && item.verified === undefined) return item
  const copy = { ...item }
  delete copy.origin
  delete copy.verified
  return copy
}

/** 人点「标为已核对」：只有带标记、还没核对的才变。 */
export const verifyMark = <T extends AgentMark>(item: T): T =>
  item.origin && item.verified === false ? { ...item, verified: true } : item

/** 这类面板里哪几项设置是写的人自己写的定义（分析工具的定义）。 */
const authoredKeys = (widget: PanelInstance) =>
  specFor(widget.kind)
    .fields.filter((field) => field.authored)
    .map((field) => field.key)

/**
 * Agent 写过以后这个工作区该带的标记。before 是写入前的存档，after 是写入后的；只看 workspaceId 这个工作区（合并进来的别的窗口的改动不算）。
 * - Agent 新加的面板（addPanel、setWorkspace，连同它带来的全部图层）和新加的图层（addLayer、加载了带新图层的模板）：打上标记。
 * - Agent 写了分析工具的定义（设置里 authored 的那几项，写成非空）：这个面板打上标记（工具就是这份定义）。
 * - Agent 改了已经带标记的面板或图层（不管人核对过没有）：重新打上，回到未核对。
 * - Agent 改了人做的面板的别的东西（换品种、调列宽）、改了人加的图层：不打标记，那不是 Agent 做的东西。
 */
export function markAgentWrites(
  before: WorkspaceState,
  after: WorkspaceState,
  workspaceId: string,
  origin: AgentOrigin,
): WorkspaceState {
  const previous = new Map<string, PanelInstance>()
  for (const workspace of before.workspaces)
    if (workspace.id === workspaceId)
      for (const pane of workspace.layout.panes) for (const widget of pane.widgets) previous.set(widget.id, widget)

  return mapWidgets(after, workspaceId, (widget) => {
    const old = previous.get(widget.id)
    if (old === widget) return widget
    // 新面板整个是 Agent 加的，连同图层：默认模板里带来的 origin / verified 不认（模板可能是 Agent 导入的）。
    if (!old)
      return stampAgent(
        {
          ...widget,
          config: { ...widget.config, layers: widget.config.layers.map((layer) => stampAgent(layer, origin)) },
        },
        origin,
      )
    const oldLayers = new Map(old.config.layers.map((layer) => [layer.id, layer]))
    let layersChanged = false
    const layers = widget.config.layers.map((layer): Layer => {
      const was = oldLayers.get(layer.id)
      if (was === layer) return layer
      // 看写入前的出处，不看写入后的：Agent 加载的模板可以留着图层 id、省掉 origin，不能借此把标记清掉；
      // 反过来人加的图层上也不认模板里夹带的标记。
      const next = was && !was.origin ? withoutMark(layer) : stampAgent(layer, origin)
      if (next !== layer) layersChanged = true
      return next
    })
    const next = layersChanged ? { ...widget, config: { ...widget.config, layers } } : widget
    const authored = authoredKeys(widget).some((key) => {
      const value = widget.config.settings[key]
      return value !== old.config.settings[key] && value !== undefined && value !== ''
    })
    return old.origin || authored ? stampAgent(next, origin) : withoutMark(next)
  })
}

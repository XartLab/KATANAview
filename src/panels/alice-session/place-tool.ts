// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import type { ActionResult } from '../kit/types'

/**
 * 回复里的工具卡「放到工作区」的去处（#182）：对话面板接到控制器的 placePanel 上，在自己旁边开一个分析组件面板、
 * 定义存进它的设置。卡片画在 assistant-ui 的消息里，拿不到面板的 ctx，经这个 context 传下去；没接上（null）就不给按钮。
 */
export const PlaceToolContext = createContext<{
  /** 打开（#2404）：呈现出来看（有呈现区在那一格里替换，没有就开浮窗），不进工作区布局。 */
  open: (definition: string) => ActionResult
  /** 钉住（原「放到工作区」）：直接成为对话旁边的一个普通分析面板。 */
  place: (definition: string) => ActionResult
  /**
   * 放到白板（#2402、#2404）：放进当前呈现中的白板，没有就放进这段对话最近用过的白板，再没有就新建一块；放进去的白板随即呈现出来。
   */
  pin: (definition: string, title?: string) => ActionResult
  /** 对话面板所在的工作区：「已放到工作区」只看这一个。 */
  workspaceId: string
} | null>(null)

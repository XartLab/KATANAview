// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import type { ActionResult } from '../kit/types'

/**
 * 回复里的工具卡「放到工作区」的去处（#182）：对话面板接到控制器的 placePanel 上，在自己旁边开一个分析组件面板、
 * 定义存进它的设置。卡片画在 assistant-ui 的消息里，拿不到面板的 ctx，经这个 context 传下去；没接上（null）就不给按钮。
 */
export const PlaceToolContext = createContext<{
  place: (definition: string) => ActionResult
  /** 放到白板（#2402）：工作区里第一个研究白板上追加一个卡片节点；没有白板就在对话旁边开一个。 */
  pin: (definition: string, title?: string) => ActionResult
  /** 对话面板所在的工作区：「已放到工作区」只看这一个。 */
  workspaceId: string
} | null>(null)

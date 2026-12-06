// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'

/**
 * 当前画的是哪一个会话（`wsId/sessionId`）：对话里的稿件卡用它拼「来源」（#2770）。消息编号是会话里的序号（chat-items.ts 的 m0、m1…），
 * 换一个会话会重来，只用消息编号拼来源，第二个会话里的稿会撞上第一个会话里同一位置的稿，被当成「已放进」、放不进去。
 */
export const conversationContext = createContext('')

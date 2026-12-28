// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'

// 当前对话的键（工作区 / 会话编号，AliceSessionBody 给的 conversation；没有会话是空串），由 ChatThread 放进来。
// 消息编号只在一个会话里唯一（chat-items.ts 的 m0、m1…），对话卡拿它跟会话的键一起当来源，才不会跟别的会话里同一位置的回复撞上（#3014）。
export const ConversationContext = createContext('')

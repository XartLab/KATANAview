// SPDX-License-Identifier: AGPL-3.0-only
import type { Locale } from './locale'

// 「Agent 回复语言」（#1506，规格 #1460 实现决定 7）：跟随界面（默认）/ 中文 / English。
// 它是交给 Agent 的上下文（window.katana 的 replyLanguage），Agent 据此决定用哪种语言回复；界面本身不受它影响。

export const AGENT_REPLY_LANGUAGES = ['follow', 'zh-CN', 'en'] as const
export type AgentReplyLanguage = (typeof AGENT_REPLY_LANGUAGES)[number]
export const DEFAULT_AGENT_REPLY_LANGUAGE: AgentReplyLanguage = 'follow'

/** 存档里读出来的值 → 偏好；认不得的回默认。 */
export const decodeAgentReplyLanguage = (value: unknown): AgentReplyLanguage =>
  AGENT_REPLY_LANGUAGES.find((item) => item === value) ?? DEFAULT_AGENT_REPLY_LANGUAGE

/** 实际用哪种语言：跟随界面时取当前界面语言（含用户加的语言），否则就是选的那种。 */
export const resolveAgentReplyLanguage = (pref: AgentReplyLanguage, uiLocale: Locale): Locale =>
  pref === 'follow' ? uiLocale : pref

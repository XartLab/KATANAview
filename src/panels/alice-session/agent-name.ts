// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { AgentId } from '../../connections/agent/agents'
import type { Text } from '../../i18n/text'

/** 对话里连着的 Agent 叫什么（会话面板的标题、稿件卡记「谁写的」，#1802）。 */
export const AGENT_NAMES: Record<AgentId, Text> = {
  openalice: 'OpenAlice',
  sim: msg`模拟 Agent`,
  builtin: msg`自带助手`,
  mcp: msg`MCP 对话`,
}

// SPDX-License-Identifier: AGPL-3.0-only
import { createAliceClient, DEFAULT_ALICE_URL, normalizeAliceUrl, type AliceClient } from './alice'
import { createSimAlice, withSimQuestions } from './alice-sim'

// Agent 连接（#181）：对话里的 Agent 接 OpenAlice（决策记录 0011 的方向）。跟账户走，存在个人偏好里（同决策记录 0010），
// 同一时间只连一个。开发服务器里多一个模拟 Agent（alice-sim.ts），打包出来的构建里没有（决策记录 0009）。

export type AgentId = 'openalice' | 'sim'

/** 连着哪一个 Agent，和 OpenAlice 的地址（断开时也记着，下次不用再填）。 */
export type AgentPref = { connected: AgentId | null; url: string }

export const DEFAULT_AGENT: AgentPref = { connected: null, url: DEFAULT_ALICE_URL }

/** 模拟 Agent 有没有：只有开发服务器里有，打包出来的构建里这个常量是 false，模拟 Agent 的代码整块被摇掉。 */
export const SIM_AGENT_AVAILABLE = import.meta.env.DEV

export function decodeAgentPref(value: unknown): AgentPref {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const url = typeof record.url === 'string' ? (normalizeAliceUrl(record.url) ?? DEFAULT_ALICE_URL) : DEFAULT_ALICE_URL
  const connected =
    record.connected === 'openalice' || (record.connected === 'sim' && SIM_AGENT_AVAILABLE) ? record.connected : null
  return { connected, url }
}

let sim: AliceClient | null = null
const clients = new Map<string, AliceClient>()

/** 连着的 Agent 的客户端；没连是 null。同一个地址总是同一个对象（面板拿它做依赖）。 */
export function agentClient(pref: AgentPref): AliceClient | null {
  if (pref.connected === 'sim') return SIM_AGENT_AVAILABLE ? (sim ??= withSimQuestions(createSimAlice())) : null
  if (pref.connected !== 'openalice') return null
  let client = clients.get(pref.url)
  if (!client) {
    client = createAliceClient(pref.url)
    clients.set(pref.url, client)
  }
  return client
}

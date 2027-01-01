// SPDX-License-Identifier: AGPL-3.0-only
import { createAliceClient, DEFAULT_ALICE_URL, normalizeAliceUrl, type AliceClient } from './alice'
import { createSimAlice, withSimQuestions } from './alice-sim'
import { createBuiltinChat } from './builtin-chat'
import type { ChatBackend } from './chat-backend'
import { createMcpChat, mcpBackendId, type McpRecipient } from './mcp-chat'

// Agent 连接（#181）：对话里的 Agent 接 OpenAlice（决策记录 0011 的方向）。跟账户走，存在个人偏好里（同决策记录 0010），
// 同一时间只连一个。开发服务器里多一个模拟 Agent（alice-sim.ts），打包出来的构建里没有（决策记录 0009）。

export type AgentId = 'openalice' | 'sim' | 'builtin' | 'mcp'

/** 连着哪一个 Agent，和 OpenAlice 的地址（断开时也记着，下次不用再填）；credential 是自带助手用本机服务里的哪条模型凭据（null：用服务环境变量那条，#1915）；
 * mcp 是 MCP 对话的收件人（令牌名 + 发放时刻），只在连着 mcp 时记着——界面上在「MCP 令牌」行里选（明文令牌永不经过这里）。 */
export type AgentPref = { connected: AgentId | null; url: string; credential: string | null; mcp?: McpRecipient }

export const DEFAULT_AGENT: AgentPref = { connected: null, url: DEFAULT_ALICE_URL, credential: null }

/** 模拟 Agent 有没有：只有开发服务器里有，打包出来的构建里这个常量是 false，模拟 Agent 的代码整块被摇掉。 */
export const SIM_AGENT_AVAILABLE = import.meta.env.DEV

export function decodeAgentPref(value: unknown): AgentPref {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const url = typeof record.url === 'string' ? (normalizeAliceUrl(record.url) ?? DEFAULT_ALICE_URL) : DEFAULT_ALICE_URL
  const connected =
    record.connected === 'openalice' ||
    record.connected === 'builtin' ||
    record.connected === 'mcp' ||
    (record.connected === 'sim' && SIM_AGENT_AVAILABLE)
      ? record.connected
      : null
  const credential = typeof record.credential === 'string' && record.credential !== '' ? record.credential : null
  // MCP 收件人：只在连着 mcp 时才认（选了别的后端就不再记着，免得下次切回来串到旧收件人）；缺名或时刻不像发放时刻（>0 的数）当没连。
  const raw: Record<string, unknown> | null =
    typeof record.mcp === 'object' && record.mcp !== null ? (record.mcp as Record<string, unknown>) : null
  const mcp =
    connected === 'mcp' &&
    raw &&
    typeof raw.name === 'string' &&
    raw.name !== '' &&
    typeof raw.createdAt === 'number' &&
    raw.createdAt > 0
      ? { name: raw.name, createdAt: raw.createdAt }
      : undefined
  if (connected === 'mcp' && !mcp) return { connected: null, url, credential }
  return { connected, url, credential, ...(mcp ? { mcp } : {}) }
}

let sim: AliceClient | null = null
let builtin: ChatBackend | null = null
/** 每个后端只认创建它时的收件版本，不能随另一个窗口的选择变化。 */
const mcpClients = new Map<string, ChatBackend>()
/** 自带助手现在选的模型凭据：后端是个单例，开新对话时读这个。 */
let builtinCredential: string | null = null
const clients = new Map<string, AliceClient>()

/** 连着的 Agent 的对话后端；没连是 null。同一个地址总是同一个对象（面板拿它做依赖）。 */
export function agentClient(pref: AgentPref): ChatBackend | AliceClient | null {
  if (pref.connected === 'mcp') {
    if (!pref.mcp) return null
    const id = mcpBackendId(pref.mcp)
    let client = mcpClients.get(id)
    if (!client) {
      client = createMcpChat(pref.mcp)
      mcpClients.set(id, client)
    }
    return client
  }
  if (pref.connected === 'builtin') {
    builtinCredential = pref.credential
    return (builtin ??= createBuiltinChat(undefined, undefined, () => builtinCredential))
  }
  if (pref.connected === 'sim') return SIM_AGENT_AVAILABLE ? (sim ??= withSimQuestions(createSimAlice())) : null
  if (pref.connected !== 'openalice') return null
  let client = clients.get(pref.url)
  if (!client) {
    client = createAliceClient(pref.url)
    clients.set(pref.url, client)
  }
  return client
}

/** 有自己收件箱的后端（OpenAlice 与模拟）：KATANA 的收件箱把它的报告镜像进来（inbox-alice.ts）；自带后端没有，它的产出走第五刀的无人值守运行。 */
export const hasInbox = (client: ChatBackend): client is AliceClient => 'inbox' in client

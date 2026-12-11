// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../i18n/i18n'
import { isMessage } from '@katanaview/market/wire/message'
import { translateText } from '../i18n/translate-message'
import { log } from '../logging/log'
import { AI_USAGE_PAGE, denialParts, isDenial } from './billing'
import { ChatMissing, type ChatBackend, type ChatMessage, type ChatSession, type ChatSnapshot } from './chat-backend'
import { localService, type ServiceEndpoint } from './local-service'

// 「自带」对话后端（#1915 第二刀，决策记录 0038 修订）：模型跑在本机服务里（packages/service/src/chat/），页面只经 HTTP 与 SSE 跟它说话。
// API key 只在本机服务里（环境变量，或 #1915 的模型凭据库，见 builtin-credentials.ts）：页面拿不到，没有读它的接口，也不存它；页面发出去的只有服务的 token 与选了哪条凭据的 slug（跟别的服务接口一样）。
// 接口形状见 packages/service/src/chat/route.ts 的文件头（服务的包不进前端依赖图，响应的形状在这里自己校验）。
// 工具：平台函数（读一直有；写按这个 Agent 的权限列，经 guard 试穿或进待确认，第三刀）。服务把模型要调的工具放在快照的 pendingTools 里，这里经 BuiltinToolHost（agent/builtin-tools.ts 装上）
// 过 0018 的 guard 执行，再把结果交回服务；没装工具宿主（没有 window.katana 的页面）就不交工具，模型只能文字回答。

/** 一个工具的声明：名字、说明、参数的 JSON Schema。 */
export type BuiltinToolSpec = { name: string; description: string; inputSchema: Record<string, unknown> }

/** 谁在调工具（授权键 <kind>:<name>，决策记录 0018）：自带助手是 builtin:<供应商>/<模型>，经 MCP 来的命令行 Agent 是 cli:<令牌名>。 */
export type ToolCaller = { kind: 'builtin' | 'cli'; name: string }

/** 工具宿主：agent/ 装上，connections/ 不引 agent/（依赖方向）。run 不抛：被拒与出错都回 isError 的文字。 */
export type BuiltinToolHost = {
  /** agent 是 <供应商>/<模型>（服务报的）：写工具只列这个 Agent 被允许的；不给就只有读。 */
  specs(agent?: string): readonly BuiltinToolSpec[]
  /** 全部读写工具的说明，不按权限过滤：MCP 的工具表在会话开始时就要给，那时还不知道权限（决策记录 0060 第 2 节）。 */
  allSpecs(): readonly BuiltinToolSpec[]
  /** unattended：无人值守的运行：写一律先问（agent/gate.ts）。 */
  run(
    caller: ToolCaller,
    tool: string,
    args: unknown[],
    options?: { unattended?: boolean },
  ): Promise<{ text: string; isError: boolean }>
}

let toolHost: BuiltinToolHost | null = null
export const getBuiltinToolHost = (): BuiltinToolHost | null => toolHost
export const setBuiltinToolHost = (host: BuiltinToolHost | null) => {
  toolHost = host
}

/** 会话里的工作区 id 固定写这个：自带后端没有工作区的概念，ChatSession 要两个字段。 */
const WS_ID = 'builtin'

type PendingTool = { id: string; name: string; arguments: unknown }
type WireMessage = ChatMessage | { role: 'notice'; text: string; code?: string; billing?: unknown; timestamp?: number }

/** 服务的 notice 只带代码（服务不写界面文字）：按代码写成当前语言；认不出的代码原样给文字。 */
function noticeOf(message: Extract<WireMessage, { role: 'notice' }>): {
  text: string
  link?: { label: string; page: string }
} {
  if ('code' in message && message.code === 'aborted') return { text: t`这一轮被你停下了。` }
  // 计量拒了这一次调用（#2820）：写明哪个预算、差多少，或模型没定价；末尾那句能点，直接打开「设置 › AI 用量」。
  if ('code' in message && message.code === 'billing' && isDenial(message.billing)) {
    const { text, link } = denialParts(message.billing)
    return { text, link: { label: link, page: AI_USAGE_PAGE } }
  }
  return { text: message.text }
}
type WireSnapshot = Omit<ChatSnapshot, 'messages'> & { messages: readonly WireMessage[]; pendingTools?: PendingTool[] }

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** 页面这头不再有人读快照（面板关了）就把流断掉：起步值（待定，没有实测），面板闲时每 1.5 秒读一次。 */
const STREAM_IDLE_MS = 15_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 服务的消息描述符翻成界面语言；字符串原样；别的形状没有。 */
const said = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : isMessage(value) ? translateText(value) : undefined

/** 应用共用的本机服务监视器只在有人订阅时才检查：自带助手第一次要用时订阅它（一直开着），最多等 WAIT_ENDPOINT_MS 等它连上。
 * 起步值（待定，没有实测）：服务在本机，健康检查一两个来回就好。 */
const WAIT_ENDPOINT_MS = 5000
let watching = false
export async function sharedEndpoint(): Promise<ServiceEndpoint | null> {
  if (!watching) {
    watching = true
    localService.subscribe(() => {})
  }
  const deadline = Date.now() + WAIT_ENDPOINT_MS
  for (let at = localService.endpoint(); ; at = localService.endpoint()) {
    if (at || Date.now() >= deadline) return at
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

export function createBuiltinChat(
  endpoint: () => ServiceEndpoint | null | Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
  /** 选的模型凭据（本机服务里的 slug）；null 是服务环境变量那条。 */
  credential: () => string | null = () => null,
): ChatBackend {
  const statusPath = () => {
    const slug = credential()
    return slug ? `/chat/status?credential=${encodeURIComponent(slug)}` : '/chat/status'
  }
  const snapshots = new Map<string, ChatSnapshot>()
  const handled = new Set<string>()
  const streams = new Map<string, AbortController>()
  const lastRead = new Map<string, number>()
  const missing = new Set<string>()

  const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const at = await endpoint()
    if (!at) throw new Error(t`没有连上本机服务：自带助手跑在本机服务里`)
    return fetchImpl(`${at.url}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${at.token}`,
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
    })
  }

  const failure = async (res: Response, what: string): Promise<Error> => {
    const data: unknown = await res.json().catch(() => null)
    const reason = isRecord(data) ? said(data.reason) : undefined
    return new Error(reason ?? `${what}：HTTP ${res.status}`)
  }

  const runTool = async (id: string, tool: PendingTool, agent: string) => {
    // 同一个调用只执行一次：快照一帧接一帧地来，它在 pendingTools 里会留到结果交回去。
    if (handled.has(tool.id)) return
    handled.add(tool.id)
    const args = isRecord(tool.arguments) && Array.isArray(tool.arguments.args) ? tool.arguments.args : []
    const result = toolHost
      ? await toolHost.run({ kind: 'builtin', name: agent }, tool.name, args)
      : { text: 'no tools are available in this page', isError: true }
    try {
      const res = await request(`/chat/sessions/${encodeURIComponent(id)}/tool-result`, {
        method: 'POST',
        body: JSON.stringify({ callId: tool.id, text: result.text, isError: result.isError }),
      })
      if (!res.ok) log.warn('connections.agent', `自带助手的工具结果没交回去：HTTP ${res.status}`)
    } catch (error) {
      log.warn(
        'connections.agent',
        `自带助手的工具结果没交回去：${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  /** 收下一个快照：只收 revision 不更旧的；转成面板认的形状；等页面执行的工具开始执行。 */
  const ingest = (id: string, wire: WireSnapshot): ChatSnapshot => {
    const { pendingTools = [], messages, ...rest } = wire
    const snapshot: ChatSnapshot = {
      ...rest,
      messages: messages.map((message) =>
        message.role === 'notice' && 'code' in message
          ? {
              role: 'notice',
              ...noticeOf(message),
              ...(message.timestamp ? { timestamp: message.timestamp } : {}),
            }
          : (message as ChatMessage),
      ),
    }
    const known = snapshots.get(id)
    if (known && known.revision > snapshot.revision) return known
    snapshots.set(id, snapshot)
    for (const tool of pendingTools) void runTool(id, tool, wire.agent)
    return snapshot
  }

  /** 开着服务那头的 SSE 流，把快照收进来；断了、停了就删掉记号，下一次读再开。 */
  const follow = (id: string) => {
    if (streams.has(id)) return
    const controller = new AbortController()
    streams.set(id, controller)
    // 面板不读了（关了、换了会话）就断流：闲时服务不发帧，光靠收帧时检查断不掉。
    const watchdog = setInterval(() => {
      if (Date.now() - (lastRead.get(id) ?? 0) > STREAM_IDLE_MS) controller.abort()
    }, STREAM_IDLE_MS)
    void (async () => {
      try {
        const res = await request(`/chat/sessions/${encodeURIComponent(id)}/events`, { signal: controller.signal })
        if (res.status === 404) {
          missing.add(id)
          return
        }
        if (!res.ok || !res.body) return
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) return
          buffer += value
          for (let cut = buffer.indexOf('\n\n'); cut >= 0; cut = buffer.indexOf('\n\n')) {
            const frame = buffer.slice(0, cut)
            buffer = buffer.slice(cut + 2)
            const data = frame.split('\n').find((line) => line.startsWith('data: '))
            if (data) ingest(id, JSON.parse(data.slice(6)) as WireSnapshot)
          }
        }
      } catch {
        // 断了（服务重启、网络）：下一次读重新开；会话没了读到 404 就是 ChatMissing。
      } finally {
        clearInterval(watchdog)
        controller.abort()
        streams.delete(id)
      }
    })()
  }

  const currentAgent = async (): Promise<string | undefined> => {
    try {
      const res = await request(statusPath())
      const data: unknown = res.ok ? await res.json() : null
      return isRecord(data) && data.available === true && typeof data.provider === 'string'
        ? `${data.provider}/${String(data.model)}`
        : undefined
    } catch {
      return undefined
    }
  }

  const mutate = async (session: ChatSession, tail: string, body?: unknown): Promise<ChatSnapshot> => {
    const res = await request(`/chat/sessions/${encodeURIComponent(session.sessionId)}${tail}`, {
      method: 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (res.status === 404) throw new ChatMissing(t`自带助手里没有这个会话了`)
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
    if (!res.ok) throw await failure(res, '自带助手')
    const data: unknown = await res.json()
    if (!isRecord(data) || !isRecord(data.snapshot)) throw new Error('no snapshot in the reply')
    return ingest(session.sessionId, data.snapshot as unknown as WireSnapshot)
  }

  const fetchSnapshot = async (session: ChatSession): Promise<ChatSnapshot> => {
    const res = await request(`/chat/sessions/${encodeURIComponent(session.sessionId)}`)
    if (res.status === 404) throw new ChatMissing(t`自带助手里没有这个会话了`)
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
    if (!res.ok) throw await failure(res, '读会话')
    const data: unknown = await res.json()
    if (!isRecord(data) || !isRecord(data.snapshot)) throw new Error('no snapshot in the reply')
    return ingest(session.sessionId, data.snapshot as unknown as WireSnapshot)
  }

  return {
    kind: 'builtin',
    id: 'builtin',
    async probe(signal) {
      try {
        const res = await request(statusPath(), { signal })
        if (!res.ok) return { ok: false, message: `HTTP ${res.status}` }
        const data: unknown = await res.json()
        if (isRecord(data) && data.available === true && typeof data.provider === 'string')
          return { ok: true, version: `${data.provider}/${String(data.model)}` }
        return { ok: false, message: (isRecord(data) ? said(data.reason) : undefined) ?? t`服务没有配模型` }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    },
    async start(prompt) {
      // 写工具按这个 Agent 的权限列：先问服务现在是哪个供应商 / 模型（身份 builtin:<供应商>/<模型>）。
      const agent = await currentAgent()
      const res = await request('/chat/sessions', {
        method: 'POST',
        body: JSON.stringify({ prompt, tools: toolHost?.specs(agent) ?? [], credential: credential() }),
      })
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (!res.ok) throw await failure(res, '新对话')
      const data: unknown = await res.json()
      if (!isRecord(data) || typeof data.id !== 'string' || !isRecord(data.snapshot))
        throw new Error('no session in the reply')
      ingest(data.id, data.snapshot as unknown as WireSnapshot)
      lastRead.set(data.id, Date.now())
      follow(data.id)
      return { wsId: WS_ID, sessionId: data.id }
    },
    async read(session, revision) {
      const id = session.sessionId
      lastRead.set(id, Date.now())
      if (missing.has(id)) throw new ChatMissing(t`自带助手里没有这个会话了`)
      follow(id)
      // 页面刷新后第一次读：流还没来，先取一次快照。
      const known = snapshots.get(id) ?? (await fetchSnapshot(session))
      return known.revision === revision ? null : known
    },
    open: fetchSnapshot,
    prompt: (session, message) => mutate(session, '/prompt', { message }),
    abort: (session) => mutate(session, '/abort'),
    respond: () => Promise.reject(new Error('自带助手这一版没有要人回答的请求')),
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { isMessage } from '@katanaview/market/wire/message'
import { translateText } from '../../i18n/translate-message'
import { log } from '../../logging/log'
import {
  ChatGone,
  ChatMissing,
  type ChatBackend,
  type ChatDirectory,
  type ChatMessage,
  type ChatPhase,
  type ChatSession,
  type ChatSessionSummary,
  type ChatSnapshot,
} from './chat-backend'
import { localService, type ServiceEndpoint } from '../service/local-service'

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

type PendingTool = { id: string; name: string; arguments: unknown; claimed?: boolean }
type WireMessage = ChatMessage | { role: 'notice'; text: string; code?: string; timestamp?: number }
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

const PHASES: readonly ChatPhase[] = [
  'starting',
  'idle',
  'working',
  'awaiting-input',
  'compacting',
  'retrying',
  'stopped',
  'failed',
]

/** 列表的一行：id、标题、时间、条数缺一个就不认（不编），阶段不认识的当 idle。 */
export function parseSummary(value: unknown): ChatSessionSummary | null {
  if (!isRecord(value)) return null
  const { id, title, createdAt, updatedAt, messages } = value
  if (typeof id !== 'string' || id === '' || typeof title !== 'string') return null
  if (typeof createdAt !== 'number' || typeof updatedAt !== 'number' || typeof messages !== 'number') return null
  return {
    session: { wsId: WS_ID, sessionId: id },
    title,
    titled: value.titled === true,
    createdAt,
    updatedAt,
    messages,
    phase: PHASES.includes(value.phase as ChatPhase) ? (value.phase as ChatPhase) : 'idle',
    agent: typeof value.agent === 'string' ? value.agent : '',
    match: typeof value.match === 'string' && value.match !== '' ? value.match : null,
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
  /** 这个页面的标识（认领工具调用用，#3023 评审 P1）：两台设备开着同一个会话时，向服务先认领成功的那个才执行。 */
  const owner = crypto.randomUUID()
  /** 这个页面认领了（或正在认领）的调用；taken 是别的页面先认领了的。 */
  const mine = new Set<string>()
  const taken = new Set<string>()
  const streams = new Map<string, AbortController>()
  const lastRead = new Map<string, number>()
  const missing = new Set<string>()
  /** 流断了（服务重启、连不上）的会话：下一次读不信缓存的快照，重新取一次，取不到就把原因报给面板（不悄悄停在旧的上）。 */
  const broken = new Set<string>()
  /** 流断时缓存里收过的最大 revision：取到新快照前一直留着，用来认出服务重启（revision 从头数）。 */
  const seenBeforeBreak = new Map<string, number>()

  const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const at = await endpoint()
    if (!at) throw new Error(t`没有连上本机服务：自带助手跑在本机服务里`)
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch (cause) {
      // 自己断的（看门狗、换会话）原样抛；别的是连不上（服务停了、网络断了）：说人话，浏览器的原话放在括号里。
      if (init.signal?.aborted) throw cause
      throw new Error(t`连不上本机服务（${cause instanceof Error ? cause.message : String(cause)}）`, { cause })
    }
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
    // 先向服务认领（原子的，先到先得）：别的页面（另一个浏览器、另一台设备）先认领了就不执行，快照里标「在另一处执行」。
    mine.add(tool.id)
    try {
      const res = await request(`/chat/sessions/${encodeURIComponent(id)}/claim`, {
        method: 'POST',
        body: JSON.stringify({ callId: tool.id, owner }),
      })
      if (res.status === 409) {
        mine.delete(tool.id)
        taken.add(tool.id)
        const known = snapshots.get(id)
        if (known) snapshots.set(id, { ...known, elsewhere: (known.elsewhere ?? 0) + 1 })
        return
      }
      // 调用已经不在了（别处交回了结果、被停下）：不执行。
      if (!res.ok) {
        mine.delete(tool.id)
        return
      }
    } catch (error) {
      // 没认领上（连不上）：下一帧再试。
      mine.delete(tool.id)
      handled.delete(tool.id)
      log.warn(
        'connections.agent',
        `自带助手的工具调用没认领上：${error instanceof Error ? error.message : String(error)}`,
      )
      return
    }
    const args = isRecord(tool.arguments) && Array.isArray(tool.arguments.args) ? tool.arguments.args : []
    const result = toolHost
      ? await toolHost.run({ kind: 'builtin', name: agent }, tool.name, args)
      : { text: 'no tools are available in this page', isError: true }
    try {
      const res = await request(`/chat/sessions/${encodeURIComponent(id)}/tool-result`, {
        method: 'POST',
        body: JSON.stringify({ callId: tool.id, owner, text: result.text, isError: result.isError }),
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
    // 在别处执行的调用：别的页面认领了的，或这里认领时被拒的。
    const elsewhere = pendingTools.filter((tool) => taken.has(tool.id) || (tool.claimed && !mine.has(tool.id))).length
    const snapshot: ChatSnapshot = {
      ...rest,
      ...(elsewhere > 0 ? { elsewhere } : {}),
      messages: messages.map((message) => {
        const code = message.role === 'notice' && 'code' in message ? message.code : undefined
        const text =
          code === 'aborted'
            ? t`这一轮被你停下了。`
            : code === 'interrupted'
              ? t`本机服务在写这一轮时停了，这一轮没写完。再发一句接着聊。`
              : null
        return text === null
          ? (message as ChatMessage)
          : { role: 'notice', text, ...(message.timestamp ? { timestamp: message.timestamp } : {}) }
      }),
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
        if (!res.ok || !res.body) {
          broken.add(id)
          return
        }
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = ''
        for (;;) {
          const { done, value } = await reader.read()
          if (done) {
            // 服务那头收了流（会话被删、服务要停）：下一次读重新取，删了就是 404。
            broken.add(id)
            return
          }
          buffer += value
          for (let cut = buffer.indexOf('\n\n'); cut >= 0; cut = buffer.indexOf('\n\n')) {
            const frame = buffer.slice(0, cut)
            buffer = buffer.slice(cut + 2)
            const data = frame.split('\n').find((line) => line.startsWith('data: '))
            if (data) ingest(id, JSON.parse(data.slice(6)) as WireSnapshot)
          }
        }
      } catch {
        // 断了（服务重启、网络）：下一次读重新开；会话没了读到 404 就是 ChatMissing。页面自己断的（看门狗、删除）不算。
        if (!controller.signal.aborted) broken.add(id)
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

  // 会话目录（#3022）：GET /chat/sessions[?q=]、POST /chat/sessions/<id>/title、DELETE /chat/sessions/<id>（packages/service/src/chat/route.ts）。
  const directory: ChatDirectory = {
    async list(query, signal) {
      const res = await request(
        `/chat/sessions${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`,
        signal ? { signal } : {},
      )
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (!res.ok) throw await failure(res, '读会话列表')
      const data: unknown = await res.json()
      if (!isRecord(data) || !Array.isArray(data.sessions)) throw new Error('no sessions in the reply')
      return data.sessions.flatMap((row) => parseSummary(row) ?? [])
    },
    async rename(session, title) {
      const res = await request(`/chat/sessions/${encodeURIComponent(session.sessionId)}/title`, {
        method: 'POST',
        body: JSON.stringify({ title }),
      })
      if (res.status === 404) throw new ChatMissing(t`自带助手里没有这个会话了`)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (!res.ok) throw await failure(res, '改名')
    },
    async remove(session) {
      const id = session.sessionId
      const res = await request(`/chat/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' })
      // 已经没了也算删掉了（另一处先删的）。
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (!res.ok && res.status !== 404) throw await failure(res, '删除会话')
      streams.get(id)?.abort()
      snapshots.delete(id)
      missing.add(id)
    },
  }

  return {
    kind: 'builtin',
    id: 'builtin',
    directory,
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
      // 流断过：缓存的快照可能是旧的，重新取（服务连不上就在这里抛，面板写原因）。
      // 服务重启过的会话从落盘读回，revision 从头数：比面板收过的小，按 ChatGone 交给面板重开（旧的作废再收），不然面板只收更新的会一直停在旧的上。
      // 收过的 revision 记在 seenBeforeBreak 里，跨着重取失败留着（#3023 评审）：服务还没起来时重取失败，下一次（服务回来、revision 从 0 数）照样比得出来。
      if (broken.delete(id)) {
        const cached = snapshots.get(id)?.revision
        if (cached !== undefined) seenBeforeBreak.set(id, Math.max(cached, seenBeforeBreak.get(id) ?? cached))
        snapshots.delete(id)
        follow(id)
        let fresh: ChatSnapshot
        try {
          fresh = await fetchSnapshot(session)
        } catch (cause) {
          // 还没取到新的：下一次读接着按「流断过」走，不落到缓存那条路上去。
          broken.add(id)
          throw cause
        }
        const seen = seenBeforeBreak.get(id)
        seenBeforeBreak.delete(id)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 的文字不翻（面板接住后重开，不显示）
        if (seen !== undefined && fresh.revision < seen) throw new ChatGone('本机服务重启过')
        return fresh.revision === revision ? null : fresh
      }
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

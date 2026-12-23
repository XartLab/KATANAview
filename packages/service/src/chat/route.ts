// SPDX-License-Identifier: AGPL-3.0-only
// 自带对话的 HTTP 接口（#1915 第二刀），只给 ui 角色（agent 角色一律 403：对话是界面的事，不是外部 Agent 的入口）：
//   GET  /chat/status[?credential=<slug>]  {available: true, provider, model} 或 {available: false, reason}（reason 是消息描述符，页面翻成界面语言）；不给 credential 是环境变量那条
//   POST /chat/sessions                    {prompt, tools: [{name, description, inputSchema}], credential?} → {id, snapshot}；没配模型 503；会话用哪条凭据在新建时定下
//   GET  /chat/presets                     {presets: [{id, label, wires, key, models}]}（供应商预设，没有任何 key）
//   GET  /chat/credentials                 {vault, credentials: [...], env}：模型凭据库（#1915）。**不含 key，只有末四位**；env 是环境变量那条（没配是 null）
//   PUT  /chat/credentials/<slug>          {preset, label?, model, wire, endpoint?, apiKey?}：存 / 改（apiKey 不给就沿用已存的）。回 {credential, ...列表} 或 400 {error: 'invalid', field}、409 保险箱不可用
//   DELETE /chat/credentials/<slug>        删，回列表
//   GET  /chat/sessions[?q=<关键字>]        {sessions: [{id, title, titled, createdAt, updatedAt, messages, phase, agent, match}]}：会话历史（#3022），最后更新的在前；q 搜标题与内容，match 是内容里命中的一段
//   GET  /chat/sessions/<id>               {snapshot}；?revision=N 且没变回 {unchanged: true}；没有这个会话 404
//   DELETE /chat/sessions/<id>             → {ok: true}：删掉（正在写就先停下），落盘的也删，订着 events 的流随之断开；没有这个会话 404
//   GET  /chat/sessions/<id>/events        SSE：先发一个当前快照，之后每次变化发一个（data: 快照 JSON）；页面用 fetch 读流（要带 Authorization，EventSource 带不了）
//                                          每帧是整份快照（不是增量），带 revision：刷新页面或在另一处打开时，第一帧就是写到哪的全貌，之后接着收，不重复、不丢
//   POST /chat/sessions/<id>/prompt        {message} → {snapshot}
//   POST /chat/sessions/<id>/abort         → {snapshot}
//   POST /chat/sessions/<id>/title         {title} → {session: 列表的一行}：改名（#3022），空白是改回用第一句话；没有这个会话 404。用 POST 不用 PATCH：服务的 CORS 只放 GET / POST / PUT / DELETE
//   POST /chat/sessions/<id>/claim         {callId, owner} → {claimed: true}：页面执行工具前先认领（#3023），先到先得；别的页面已认领 409 {error: 'taken'}；没有这个等待中的调用 404
//   POST /chat/sessions/<id>/tool-result   {callId, text, isError, owner?} → {snapshot}；没有这个等待中的调用 404；owner 不是认领者 409
// 过的关同别的接口：Host、Origin、Bearer token（access.ts）。API key 不经过这里：没有任何响应里带它。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Message } from '@katanaview/market/wire/message'
import type { Role } from '@katanaview/market/wire/trading'
import { BodyError, readJson } from '../credential-admin.ts'
import { VaultError } from '../secrets/vault.ts'
import { chatModelFromCredential, type ChatModelChoice } from './config.ts'
import { CREDENTIAL_SLUG, parseCredential, type CredentialStore } from './credentials.ts'
import { createChatEngine, type ChatEngine, type ChatSnapshot, type ChatToolSpec } from './engine.ts'
import type { ChatStore } from './session-store.ts'
import { PRESETS } from './presets.ts'

export const CHAT_PATH = '/chat'

/** 请求体的上限：起步值（待定，没有实测），够一次工具结果（读账本、读自选）装进去。 */
export const MAX_CHAT_BODY = 1024 * 1024
/** 一条凭据的请求体上限：几个短字段加一把 key，起步值（待定）。 */
const MAX_CREDENTIAL_BODY = 16 * 1024
/** 改名的请求体上限：标题最多 80 字（engine.ts 的 MAX_TITLE），UTF-8 一字最多 4 字节，加 JSON 外壳，4 KB 够；起步值（待定）。 */
const MAX_TITLE_BODY = 4096
/** 工具的个数、名字与说明的长度上限：起步值（待定）。 */
const MAX_TOOLS = 64
const MAX_TEXT = 4096
const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/

export type ChatStatus = { available: true; provider: string; model: string } | { available: false; reason: Message }

export type ChatService = {
  /** credential 不给（或 null）是环境变量那条。 */
  status(credential?: string | null): ChatStatus
  resolve(credential?: string | null): ChatModelChoice
  engine: ChatEngine
  credentials: CredentialStore | null
}

export type ChatServiceOptions = {
  now?: () => number
  /** 模型凭据库（保险箱里）；没有就只认环境变量。 */
  credentials?: CredentialStore
  /** 只给测试注入：凭据换成的适配器用它发请求。 */
  fetch?: typeof fetch
  /** 会话落盘（#3022）；不给就只在内存里，服务重启就没了。 */
  store?: ChatStore
}

/** env：环境变量那一条（#1959）；它永远是后备凭据：页面没选凭据就用它。 */
export function createChatService(env: ChatModelChoice, options: ChatServiceOptions = {}): ChatService {
  const credentials = options.credentials ?? null
  const resolve = (credential?: string | null): ChatModelChoice => {
    // 错误文字里抹掉所有存着的 key，不止当前这一条（第三方库吐出来的东西可能沾到别的）。
    const secrets = credentials?.keys() ?? []
    if (!credential)
      return env.ok ? { ok: true, model: { ...env.model, secrets: [...(env.model.secrets ?? []), ...secrets] } } : env
    const loaded = credentials?.load(credential) ?? { state: 'none' as const }
    if (loaded.state === 'none')
      return {
        ok: false,
        reason: /*i18n*/ {
          id: 'service.chat.noCredential',
          message: '选的模型凭据不在了：到「连接 → Agent」里重新选一条',
        },
      }
    if (loaded.state === 'unreadable')
      return {
        ok: false,
        reason: /*i18n*/ {
          id: 'service.chat.credentialUnreadable',
          message: '选的模型凭据读不出来（主密钥换了或格式不对）：重新填一次',
        },
      }
    return {
      ok: true,
      model: chatModelFromCredential(loaded.record, { secrets, ...(options.fetch ? { fetch: options.fetch } : {}) }),
    }
  }
  return {
    status(credential) {
      const choice = resolve(credential)
      return choice.ok
        ? { available: true, provider: choice.model.provider, model: choice.model.model }
        : { available: false, reason: choice.reason }
    },
    resolve,
    engine: createChatEngine({
      ...(options.now ? { now: options.now } : {}),
      ...(options.store ? { store: options.store } : {}),
      // 重启后读回的会话接着聊：按建会话时选的凭据重新取模型，取不到是 null（引擎写明这个会话的模型不在了）。
      resolve: (credential) => {
        const choice = resolve(credential)
        return choice.ok ? choice.model : null
      },
    }),
    credentials,
  }
}

type Reply = (status: number, body: unknown) => true

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function parseTools(value: unknown): ChatToolSpec[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_TOOLS) return null
  const tools: ChatToolSpec[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.name !== 'string' || !TOOL_NAME.test(item.name)) return null
    if (typeof item.description !== 'string' || item.description.length > MAX_TEXT) return null
    if (!isRecord(item.inputSchema)) return null
    tools.push({ name: item.name, description: item.description, inputSchema: item.inputSchema })
  }
  return tools
}

/** 不是这一族的路径返回 false（交给别的路由）；是就自己把响应写完。 */
export async function routeChat(
  service: ChatService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: Role,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== CHAT_PATH && !pathname.startsWith(`${CHAT_PATH}/`)) return false
  const reply: Reply = (status, body) => {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...cors,
    })
    response.end(JSON.stringify(body))
    return true
  }
  if (role !== 'ui') return reply(403, { error: 'forbidden' })
  if (!service) return reply(404, { error: 'not_found' })
  const method = request.method
  try {
    if (pathname === `${CHAT_PATH}/status`) {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      return reply(200, service.status(new URL(request.url ?? '/', 'http://x').searchParams.get('credential')))
    }
    if (pathname === `${CHAT_PATH}/presets`) {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      return reply(200, { presets: PRESETS })
    }
    if (pathname === `${CHAT_PATH}/credentials` || pathname.startsWith(`${CHAT_PATH}/credentials/`)) {
      const store = service.credentials
      if (!store) return reply(404, { error: 'not_found' })
      const view = () => {
        const env = service.resolve(null)
        return {
          vault: store.status().state,
          credentials: store.list(),
          env: env.ok ? { provider: env.model.provider, model: env.model.model } : null,
        }
      }
      if (pathname === `${CHAT_PATH}/credentials`)
        return method === 'GET' ? reply(200, view()) : reply(405, { error: 'method_not_allowed' })
      const slug = decodeURIComponent(pathname.slice(`${CHAT_PATH}/credentials/`.length))
      if (!CREDENTIAL_SLUG.test(slug)) return reply(400, { error: 'invalid', field: 'slug' })
      if (method === 'DELETE') {
        try {
          store.remove(slug)
        } catch (error) {
          if (error instanceof VaultError) return reply(409, { error: 'vault_unavailable' })
          throw error
        }
        return reply(200, view())
      }
      if (method !== 'PUT') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_CREDENTIAL_BODY)
      const before = store.load(slug)
      const parsed = parseCredential(body, before.state === 'ok' ? before.record : null)
      if (!parsed.ok) return reply(400, { error: 'invalid', field: parsed.field })
      try {
        store.save(slug, parsed.record)
      } catch (error) {
        if (error instanceof VaultError) return reply(409, { error: 'vault_unavailable' })
        throw error
      }
      return reply(200, { credential: store.list().find((row) => row.slug === slug), ...view() })
    }
    const engine = service.engine
    if (pathname === `${CHAT_PATH}/sessions`) {
      if (method === 'GET')
        return reply(200, {
          sessions: engine.list(new URL(request.url ?? '/', 'http://x').searchParams.get('q') ?? ''),
        })
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_CHAT_BODY)
      const tools = isRecord(body) ? parseTools(body.tools) : null
      if (!isRecord(body) || typeof body.prompt !== 'string' || body.prompt === '' || !tools)
        return reply(400, { error: 'invalid' })
      const credential = typeof body.credential === 'string' && body.credential !== '' ? body.credential : null
      const choice = service.resolve(credential)
      if (!choice.ok) return reply(503, { error: 'unavailable', reason: choice.reason })
      return reply(200, engine.create(body.prompt, tools, choice.model, credential))
    }
    const matched = /^\/chat\/sessions\/([^/]+)(?:\/(events|prompt|abort|tool-result|title|claim))?$/.exec(pathname)
    if (!matched) return reply(404, { error: 'not_found' })
    const id = decodeURIComponent(matched[1]!)
    const action = matched[2]
    const found = (snapshot: ChatSnapshot | null) =>
      snapshot ? reply(200, { snapshot }) : reply(404, { error: 'not_found' })

    if (action === undefined && method === 'DELETE')
      return engine.remove(id) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
    if (action === undefined) {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const snapshot = engine.snapshot(id)
      // 没带 revision 就一定回快照：Number(null) 是 0，重启后读回的会话 revision 正是 0，不能当成「没变」（#3022 实测撞到）。
      const asked = new URL(request.url ?? '/', 'http://x').searchParams.get('revision')
      const revision = asked === null || asked === '' ? Number.NaN : Number(asked)
      if (snapshot && Number.isFinite(revision) && snapshot.revision === revision)
        return reply(200, { unchanged: true })
      return found(snapshot)
    }
    if (action === 'events') {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const write = (snapshot: ChatSnapshot) => response.write(`data: ${JSON.stringify(snapshot)}\n\n`)
      // 会话被删：流断开，页面下一次读到 404（会话没了）。
      const stop = engine.watch(id, write, () => response.end())
      const first = engine.snapshot(id)
      if (!stop || !first) return reply(404, { error: 'not_found' })
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        ...cors,
      })
      write(first)
      response.on('close', stop)
      return true
    }
    if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    if (action === 'abort') return found(engine.abort(id))
    if (action === 'title') {
      const body = await readJson(request, MAX_TITLE_BODY)
      if (!isRecord(body) || typeof body.title !== 'string') return reply(400, { error: 'invalid' })
      const session = engine.rename(id, body.title)
      return session ? reply(200, { session }) : reply(404, { error: 'not_found' })
    }
    const body = await readJson(request, MAX_CHAT_BODY)
    if (!isRecord(body)) return reply(400, { error: 'invalid' })
    if (action === 'prompt') {
      if (typeof body.message !== 'string' || body.message === '') return reply(400, { error: 'invalid' })
      return found(engine.prompt(id, body.message))
    }
    // 认领与交回的 owner 是页面自己生成的随机标识，只用来分辨是不是同一个页面，长度有上限。
    const owner =
      typeof body.owner === 'string' && body.owner !== '' && body.owner.length <= 64 ? body.owner : undefined
    if (action === 'claim') {
      if (typeof body.callId !== 'string' || !owner) return reply(400, { error: 'invalid' })
      const claimed = engine.claim(id, body.callId, owner)
      if (claimed === null) return reply(404, { error: 'not_found' })
      return claimed === 'ok' ? reply(200, { claimed: true }) : reply(409, { error: 'taken' })
    }
    if (typeof body.callId !== 'string' || typeof body.text !== 'string' || typeof body.isError !== 'boolean')
      return reply(400, { error: 'invalid' })
    const done = engine.toolResult(id, body.callId, { text: body.text, isError: body.isError }, owner)
    if (done === 'taken') return reply(409, { error: 'taken' })
    return found(done)
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

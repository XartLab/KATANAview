// SPDX-License-Identifier: AGPL-3.0-only
// 自带对话的 HTTP 接口（#1915 第二刀），只给 ui 角色（agent 角色一律 403：对话是界面的事，不是外部 Agent 的入口）：
//   GET  /chat/status                      {available: true, provider, model} 或 {available: false, reason}（reason 是消息描述符，页面翻成界面语言）
//   POST /chat/sessions                    {prompt, tools: [{name, description, inputSchema}]} → {id, snapshot}；没配模型 503
//   GET  /chat/sessions/<id>               {snapshot}；?revision=N 且没变回 {unchanged: true}；没有这个会话 404
//   GET  /chat/sessions/<id>/events        SSE：先发一个当前快照，之后每次变化发一个（data: 快照 JSON）；页面用 fetch 读流（要带 Authorization，EventSource 带不了）
//   POST /chat/sessions/<id>/prompt        {message} → {snapshot}
//   POST /chat/sessions/<id>/abort         → {snapshot}
//   POST /chat/sessions/<id>/tool-result   {callId, text, isError} → {snapshot}；没有这个等待中的调用 404
// 过的关同别的接口：Host、Origin、Bearer token（access.ts）。API key 不经过这里：没有任何响应里带它。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Message, Role } from '@katanaview/market/wire'
import { BodyError, readJson } from '../credential-admin.ts'
import type { ChatModelChoice } from './config.ts'
import { createChatEngine, type ChatEngine, type ChatSnapshot, type ChatToolSpec } from './engine.ts'

export const CHAT_PATH = '/chat'

/** 请求体的上限：起步值（待定，没有实测），够一次工具结果（读账本、读自选）装进去。 */
export const MAX_CHAT_BODY = 1024 * 1024
/** 工具的个数、名字与说明的长度上限：起步值（待定）。 */
const MAX_TOOLS = 64
const MAX_TEXT = 4096
const TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/

export type ChatStatus = { available: true; provider: string; model: string } | { available: false; reason: Message }

export type ChatService = {
  status(): ChatStatus
  /** 没配模型是 null。 */
  engine: ChatEngine | null
}

export function createChatService(choice: ChatModelChoice, options: { now?: () => number } = {}): ChatService {
  if (!choice.ok) return { status: () => ({ available: false, reason: choice.reason }), engine: null }
  const { provider, model } = choice.model
  return {
    status: () => ({ available: true, provider, model }),
    engine: createChatEngine({ model: choice.model, ...(options.now ? { now: options.now } : {}) }),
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
      return reply(200, service.status())
    }
    const engine = service.engine
    const unavailable = () => {
      const status = service.status()
      return reply(503, { error: 'unavailable', ...(status.available ? {} : { reason: status.reason }) })
    }
    if (pathname === `${CHAT_PATH}/sessions`) {
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_CHAT_BODY)
      if (!engine) return unavailable()
      const tools = isRecord(body) ? parseTools(body.tools) : null
      if (!isRecord(body) || typeof body.prompt !== 'string' || body.prompt === '' || !tools)
        return reply(400, { error: 'invalid' })
      return reply(200, engine.create(body.prompt, tools))
    }
    const matched = /^\/chat\/sessions\/([^/]+)(?:\/(events|prompt|abort|tool-result))?$/.exec(pathname)
    if (!matched) return reply(404, { error: 'not_found' })
    const id = decodeURIComponent(matched[1]!)
    const action = matched[2]
    if (!engine) return unavailable()
    const found = (snapshot: ChatSnapshot | null) =>
      snapshot ? reply(200, { snapshot }) : reply(404, { error: 'not_found' })

    if (action === undefined) {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const snapshot = engine.snapshot(id)
      const revision = Number(new URL(request.url ?? '/', 'http://x').searchParams.get('revision'))
      if (snapshot && Number.isFinite(revision) && snapshot.revision === revision)
        return reply(200, { unchanged: true })
      return found(snapshot)
    }
    if (action === 'events') {
      if (method !== 'GET') return reply(405, { error: 'method_not_allowed' })
      const write = (snapshot: ChatSnapshot) => response.write(`data: ${JSON.stringify(snapshot)}\n\n`)
      const stop = engine.watch(id, write)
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
    const body = await readJson(request, MAX_CHAT_BODY)
    if (!isRecord(body)) return reply(400, { error: 'invalid' })
    if (action === 'prompt') {
      if (typeof body.message !== 'string' || body.message === '') return reply(400, { error: 'invalid' })
      return found(engine.prompt(id, body.message))
    }
    if (typeof body.callId !== 'string' || typeof body.text !== 'string' || typeof body.isError !== 'boolean')
      return reply(400, { error: 'invalid' })
    return found(engine.toolResult(id, body.callId, { text: body.text, isError: body.isError }))
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

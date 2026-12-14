// SPDX-License-Identifier: AGPL-3.0-only
// 收件箱的 HTTP 接口（#1915 第四刀），只给 ui 角色（agent 角色一律 403：收件箱是界面的事）：
//   GET  /inbox?limit=&before=&source=   {entries, hasMore, unreadCount, sources: [{source, count, unread}]}；新的在前，before 是一条的 id，取它之前（更旧）的
//   POST /inbox                          {source, title?, body, files?, origin?, key?, ts?, facts?} → {entry, created}；同 source 同 key 只收一次（created: false）
//   POST /inbox/<id>/read | /unread      标已读 / 未读，回 {ok: true}；没有这条 404
//   POST /inbox/read-all                 {source?} → {marked}
// 已读状态记在服务这一边，不写回任何来源（OpenAlice 的收件箱只读它的）。过的关同别的接口：Host、Origin、Bearer token（access.ts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { MAIN_PRINCIPAL, type Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import {
  createInboxStore,
  MAX_BODY,
  type InboxFacts,
  type InboxInput,
  type InboxOrigin,
  type InboxStore,
} from './store.ts'

export const INBOX_PATH = '/inbox'

/** 一次发布请求体的上限：正文上限加一点余量。 */
const MAX_REQUEST = MAX_BODY + 16 * 1024

export type InboxService = {
  /** 主范围的存数据目录里；测试车道等别的范围各一份内存库（互不干扰）。 */
  of(principal: Principal): InboxStore
}

export function createInboxService(options: { dataDir?: string; now?: () => number } = {}): InboxService {
  const stores = new Map<Principal, InboxStore>()
  return {
    of(principal) {
      let store = stores.get(principal)
      if (!store) {
        store = createInboxStore({
          ...(options.now ? { now: options.now } : {}),
          ...(principal === MAIN_PRINCIPAL && options.dataDir ? { dir: join(options.dataDir, 'inbox') } : {}),
        })
        stores.set(principal, store)
      }
      return store
    },
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

function parseOrigin(value: unknown): InboxOrigin | null | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value) || !['interactive', 'headless', 'manual'].includes(value.kind as string)) return null
  const sessionId = text(value.sessionId)
  const workspaceId = text(value.workspaceId)
  const runId = text(value.runId)
  return {
    kind: value.kind as InboxOrigin['kind'],
    ...(sessionId ? { sessionId } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(runId ? { runId } : {}),
  }
}

/** 字段的长度上限：事件码、品种引用、名字、要点都是短串；起步值（待定，没有实测），比 A 股最长的简称、带场所的品种引用宽得多。 */
const MAX_FACT_TEXT = 128

const shortText = (value: unknown): string | undefined => {
  const found = text(value)
  return found && found.length <= MAX_FACT_TEXT ? found : undefined
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** 结构化要点（#2847）：kind 与 subject 必须有；别的字段形状不对就整条拒（null），不猜。没给是 undefined。 */
export function parseFacts(value: unknown): InboxFacts | null | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) return null
  const kind = shortText(value.kind)
  const subject = shortText(value.subject)
  if (!kind || !subject) return null
  const optionalText = (field: unknown) => field === undefined || shortText(field) !== undefined
  const optionalNumber = (field: unknown) => field === undefined || finite(field)
  if (!optionalText(value.name) || !optionalText(value.detail)) return null
  if (!optionalNumber(value.price) || !optionalNumber(value.changePercent)) return null
  if (value.direction !== undefined && value.direction !== 'up' && value.direction !== 'down') return null
  return {
    kind,
    subject,
    ...(value.name === undefined ? {} : { name: value.name as string }),
    ...(value.price === undefined ? {} : { price: value.price as number }),
    ...(value.changePercent === undefined ? {} : { changePercent: value.changePercent as number }),
    ...(value.detail === undefined ? {} : { detail: value.detail as string }),
    ...(value.direction === undefined ? {} : { direction: value.direction as 'up' | 'down' }),
  }
}

export function parseInput(body: unknown): InboxInput | null {
  if (!isRecord(body)) return null
  const source = text(body.source)
  if (!source || source.length > 64 || typeof body.body !== 'string' || !body.body.trim()) return null
  if (body.body.length > MAX_BODY) return null
  const origin = parseOrigin(body.origin)
  if (origin === null) return null
  const facts = parseFacts(body.facts)
  if (facts === null) return null
  if (body.files !== undefined && !(Array.isArray(body.files) && body.files.every((file) => typeof file === 'string')))
    return null
  if (body.ts !== undefined && !(typeof body.ts === 'number' && Number.isFinite(body.ts))) return null
  const title = text(body.title)
  const key = text(body.key)
  return {
    source,
    body: body.body,
    ...(title ? { title } : {}),
    ...(origin ? { origin } : {}),
    ...(key ? { key } : {}),
    ...(body.files ? { files: body.files as string[] } : {}),
    ...(body.ts === undefined ? {} : { ts: body.ts as number }),
    ...(facts ? { facts } : {}),
  }
}

/** 不是这一族的路径返回 false（交给别的路由）；是就自己把响应写完。 */
export async function routeInbox(
  service: InboxService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: string,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== INBOX_PATH && !pathname.startsWith(`${INBOX_PATH}/`)) return false
  const reply = (status: number, body: unknown) => {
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
  const store = service.of(principal)
  const method = request.method
  try {
    if (pathname === INBOX_PATH) {
      if (method === 'GET') {
        const query = new URL(request.url ?? '/', 'http://x').searchParams
        const limit = query.get('limit')
        return reply(
          200,
          store.read({
            ...(limit !== null && Number.isFinite(Number(limit)) ? { limit: Number(limit) } : {}),
            ...(query.get('before') ? { before: query.get('before')! } : {}),
            ...(query.get('source') ? { source: query.get('source')! } : {}),
          }),
        )
      }
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const input = parseInput(await readJson(request, MAX_REQUEST))
      if (!input) return reply(400, { error: 'invalid' })
      return reply(200, store.publish(input))
    }
    if (pathname === `${INBOX_PATH}/read-all`) {
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, 1024)
      const source = isRecord(body) ? text(body.source) : undefined
      return reply(200, { marked: store.markAllRead(source) })
    }
    const match = /^\/inbox\/([^/]+)\/(read|unread)$/.exec(pathname)
    if (!match) return reply(404, { error: 'not_found' })
    if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
    const id = decodeURIComponent(match[1]!)
    const done = match[2] === 'read' ? store.markRead(id) : store.markUnread(id)
    return done ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}

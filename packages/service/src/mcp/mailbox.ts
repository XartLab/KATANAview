// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { BodyError, readJson } from '../credential-admin.ts'
import type { TokenStore } from './tokens.ts'

const message = z.string().refine((text) => text.trim() !== '')
const startBody = z.strictObject({ name: z.string(), createdAt: z.int(), message })
const promptBody = z.strictObject({ message })
const replyBody = z.strictObject({ sessionId: z.string(), message })
const renameBody = z.strictObject({ title: z.string() })
/** 与 /mcp 相同的 HTTP 请求体预算，包含 JSON 外壳。不限制会话条数、字符数或会话数。 */
export const MCP_BODY_BYTES = 1024 * 1024

type ChatNotice = { sessionId: string; messageId: string }
type Entry = { sessionId: string; role: 'user' | 'assistant'; message: string; sentAt: number }
type Owner = { name: string; createdAt: number }
type Subscriber = (change: ChatNotice) => boolean | Promise<boolean>
type DeliveryFailure = { ok: false; error: 'not_subscribed' | 'stream_disconnected' | 'notification_failed' }
type DeliveryResult = { ok: true } | DeliveryFailure
type StartResult = { ok: true; wsId: string; sessionId: string } | DeliveryFailure
export type Mailbox = {
  subscribe(name: string, listener: Subscriber): () => void

  dispose(): void
  /** 带 messageId：那一条和它之前的，共 limit 条；那条没写成就是空。 */
  read(name: string, sessionId?: string, limit?: number, messageId?: string): { messages: Entry[] }
  /** 那条消息的投递有了结果（写进了库或放弃了）才 resolve。 */
  settled(messageId: string): Promise<void>
  reply(name: string, input: unknown): boolean
  start(name: string, createdAt: number, text: string): Promise<StartResult>
  owner(sessionId: string): Owner | null
  prompt(name: string, sessionId: string, text: string): Promise<DeliveryResult>
  snapshot(
    name: string,
    sessionId: string,
    previous?: number,
  ): { unchanged: true } | { snapshot: { revision: number; messages: readonly object[] } }
  list(name: string, createdAt: number, query: string): readonly object[]
  rename(sessionId: string, title: string): void
  remove(sessionId: string): void
}

export function createMailbox({
  path = ':memory:',
  now = Date.now,
  tokens,
}: {
  path?: string
  now?: () => number
  tokens: TokenStore
}): Mailbox {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS threads (
      sessionId TEXT PRIMARY KEY, name TEXT NOT NULL, issued INTEGER NOT NULL, title TEXT
    );
    CREATE INDEX IF NOT EXISTS by_recipient ON threads(name, issued);
    CREATE TABLE IF NOT EXISTS messages (
      rowid INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      sessionId TEXT NOT NULL REFERENCES threads(sessionId) ON DELETE CASCADE,
      role TEXT NOT NULL, message TEXT NOT NULL, sentAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS by_thread ON messages(sessionId, rowid);
  `)
  const find = db.prepare('SELECT name, issued AS createdAt FROM threads WHERE sessionId = ?')
  const insert = db.prepare('INSERT INTO messages(id, sessionId, role, message, sentAt) VALUES (?, ?, ?, ?, ?)')
  const latest = db.prepare('SELECT MAX(rowid) AS revision FROM messages WHERE sessionId = ?')
  const history = db.prepare('SELECT role, message, sentAt FROM messages WHERE sessionId = ? ORDER BY rowid')
  const recentForRecipient =
    db.prepare(`SELECT sessionId, role, message, sentAt FROM messages JOIN threads USING(sessionId)
    WHERE name = ? AND issued = ? ORDER BY messages.rowid DESC LIMIT ?`)
  const recentForThread = db.prepare(`SELECT sessionId, role, message, sentAt FROM messages
    WHERE sessionId = ? ORDER BY rowid DESC LIMIT ?`)
  const upTo = db.prepare(`SELECT sessionId, role, message, sentAt FROM messages
    WHERE sessionId = ? AND rowid <= (SELECT rowid FROM messages WHERE sessionId = ? AND id = ?)
    ORDER BY rowid DESC LIMIT ?`)
  const subscribers = new Map<string, Set<Subscriber>>()
  const inFlight = new Map<string, Promise<void>>()
  // 通知早于写库发出：这段时间里来读这条消息的人在 settled 上等结果。
  const sending = async <T>(run: (messageId: string) => Promise<T>): Promise<T> => {
    const messageId = randomUUID()
    let done!: () => void
    inFlight.set(messageId, new Promise<void>((resolve) => (done = resolve)))
    try {
      return await run(messageId)
    } finally {
      inFlight.delete(messageId)
      done()
    }
  }
  // 通知只含对话与消息地址。先写通知流，再同步写库，失败的消息从未对读者可见；它的 id 也不会再给别的消息。
  const deliver = async (name: string, sessionId: string, messageId: string): Promise<DeliveryResult> => {
    const listeners = subscribers.get(name)
    if (!listeners?.size) return { ok: false, error: 'not_subscribed' }
    const change = { sessionId, messageId }
    const results = await Promise.allSettled(Array.from(listeners, async (listener) => listener(change)))
    // 有一个在线客户端收到就算送达：同一令牌留下的断开连接不挡别的客户端。
    if (results.some((result) => result.status === 'fulfilled' && result.value)) return { ok: true }
    const thrown = results.some((result) => result.status === 'rejected')
    return { ok: false, error: thrown ? 'notification_failed' : 'stream_disconnected' }
  }
  const owner = (sessionId: string) => {
    const row = find.get(sessionId) as Owner | undefined
    return row && tokens.version(row.name) === row.createdAt ? row : null
  }
  const append = (sessionId: string, role: Entry['role'], text: string, id: string = randomUUID()) =>
    insert.run(id, sessionId, role, text, now())
  return {
    subscribe(name: string, listener: Subscriber) {
      let set = subscribers.get(name)
      if (!set) {
        set = new Set()
        subscribers.set(name, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0) subscribers.delete(name)
      }
    },
    dispose() {
      if (!db.isOpen) return
      subscribers.clear()
      db.close()
    },
    settled: (messageId) => inFlight.get(messageId) ?? Promise.resolve(),
    read(name, sessionId, limit = 1, messageId) {
      if (sessionId !== undefined) {
        if (owner(sessionId)?.name !== name) return { messages: [] }
        const rows =
          messageId === undefined
            ? recentForThread.all(sessionId, limit)
            : upTo.all(sessionId, sessionId, messageId, limit)
        return { messages: rows.reverse() as Entry[] }
      }
      const version = tokens.version(name)
      if (version === null) return { messages: [] }
      return { messages: recentForRecipient.all(name, version, limit).reverse() as Entry[] }
    },
    reply(name: string, input: unknown) {
      const parsed = replyBody.safeParse(input)
      if (!parsed.success || owner(parsed.data.sessionId)?.name !== name) return false
      append(parsed.data.sessionId, 'assistant', parsed.data.message)
      return true
    },
    start(name: string, createdAt: number, text: string) {
      return sending<StartResult>(async (messageId) => {
        const sessionId = randomUUID()
        const outcome = await deliver(name, sessionId, messageId)
        if (!outcome.ok) return outcome
        if (!db.isOpen || tokens.version(name) !== createdAt) return { ok: false, error: 'notification_failed' }
        db.exec('BEGIN IMMEDIATE')
        try {
          db.prepare('INSERT INTO threads(sessionId, name, issued) VALUES (?, ?, ?)').run(sessionId, name, createdAt)
          append(sessionId, 'user', text, messageId)
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
        return { ok: true, wsId: name, sessionId }
      })
    },
    owner,
    prompt(name: string, sessionId: string, text: string) {
      return sending<DeliveryResult>(async (messageId) => {
        const outcome = await deliver(name, sessionId, messageId)
        if (!outcome.ok) return outcome
        if (!db.isOpen || owner(sessionId)?.name !== name) return { ok: false, error: 'notification_failed' }
        append(sessionId, 'user', text, messageId)
        return outcome
      })
    },
    snapshot(name: string, sessionId: string, previous?: number) {
      const { revision } = latest.get(sessionId) as { revision: number }
      if (previous === revision) return { unchanged: true }
      const entries = history.all(sessionId) as Pick<Entry, 'role' | 'message' | 'sentAt'>[]
      const messages = entries.map(({ role, message, sentAt }) => ({
        role,
        timestamp: sentAt,
        content: role === 'user' ? message : [{ type: 'text', text: message }],
      }))
      return {
        snapshot: {
          agent: `mcp:${name}`,
          phase: 'idle',
          messages,
          streamingMessage: null,
          requests: [],
          error: null,
          revision,
        },
      }
    },
    list(name: string, createdAt: number, query: string) {
      // 标题/命中片段只用于历史目录展示；正文按需另读，不把所有对话载入内存。
      const rows = db
        .prepare(`
        SELECT t.sessionId, t.title IS NOT NULL AS titled,
          COALESCE(t.title, (SELECT substr(message,1,100) FROM messages WHERE sessionId=t.sessionId ORDER BY rowid LIMIT 1)) AS title,
          min(m.sentAt) AS createdAt, max(m.sentAt) AS updatedAt, count(*) AS messages,
          CASE WHEN ? <> '' THEN min(CASE WHEN instr(lower(m.message),lower(?)) > 0 THEN
            substr(m.message, max(1,instr(lower(m.message),lower(?))-24),100) END) END AS match
        FROM threads t JOIN messages m USING(sessionId) WHERE t.name=? AND t.issued=?
        GROUP BY t.sessionId HAVING ?='' OR instr(lower(title),lower(?)) > 0 OR match IS NOT NULL
        ORDER BY max(m.rowid) DESC
      `)
        .all(query, query, query, name, createdAt, query, query)
      return rows.map(({ sessionId, titled, ...row }) => ({
        ...row,
        session: { wsId: name, sessionId },
        titled: Boolean(titled),
        phase: 'idle',
        agent: `mcp:${name}`,
      }))
    },
    rename(sessionId: string, title: string) {
      db.prepare('UPDATE threads SET title=? WHERE sessionId=?').run(title.trim() || null, sessionId)
    },
    remove(sessionId: string) {
      db.prepare('DELETE FROM threads WHERE sessionId=?').run(sessionId)
    },
  }
}

/** 只在 routeMcpAdmin 核过 ui 身份后调用。读取请求体后再核收件版本，避免换发期间投错信。 */
export async function handleMailbox(
  mailbox: Mailbox,
  tokens: TokenStore,
  method: string,
  pathname: string,
  url: URL,
  request: IncomingMessage,
  reply: (status: number, body: unknown) => void,
): Promise<boolean> {
  const match = /^\/mcp\/chat\/([^/]+)(?:\/(prompt|rename))?$/.exec(pathname)
  const send = (status: number, body: unknown) => {
    reply(status, body)
    return true
  }
  const missing = () => send(404, { error: 'not_found' })
  const invalid = () => send(400, { error: 'invalid' })
  const wrongMethod = () => send(405, { error: 'method_not_allowed' })
  if (pathname !== '/mcp/chat' && !match) return pathname.startsWith('/mcp/chat/') && missing()
  try {
    if (!match) {
      if (method === 'GET') {
        const name = url.searchParams.get('name')
        const version = url.searchParams.get('createdAt')
        if (!name || !version || tokens.version(name) !== Number(version)) return missing()
        return send(200, { sessions: mailbox.list(name, Number(version), url.searchParams.get('query')?.trim() ?? '') })
      }
      if (method !== 'POST') return wrongMethod()
      const parsed = startBody.safeParse(await readJson(request, MCP_BODY_BYTES))
      if (!parsed.success) return invalid()
      const { name, createdAt, message } = parsed.data
      if (tokens.version(name) !== createdAt) return missing()
      const started = await mailbox.start(name, createdAt, message)
      if (!started.ok) return send(503, { error: started.error })
      return send(200, { session: { wsId: started.wsId, sessionId: started.sessionId } })
    }
    const [, sessionId, action] = match
    const body = method === 'POST' && action ? await readJson(request, MCP_BODY_BYTES) : undefined
    const owner = mailbox.owner(sessionId)
    if (!owner) return missing()
    if (!action && method === 'GET') {
      const revision = url.searchParams.get('revision')
      if (revision !== null && !/^\d+$/.test(revision)) return invalid()
      return send(200, mailbox.snapshot(owner.name, sessionId, revision === null ? undefined : Number(revision)))
    }
    if (!action && method === 'DELETE') {
      mailbox.remove(sessionId)
      return send(200, { ok: true })
    }
    if (method !== 'POST' || !action) return wrongMethod()
    if (action === 'rename') {
      const parsed = renameBody.safeParse(body)
      if (!parsed.success) return invalid()
      mailbox.rename(sessionId, parsed.data.title)
      return send(200, { ok: true })
    }
    const parsed = promptBody.safeParse(body)
    if (!parsed.success) return invalid()
    const prompted = await mailbox.prompt(owner.name, sessionId, parsed.data.message)
    if (!prompted.ok) return send(503, { error: prompted.error })
    return send(200, mailbox.snapshot(owner.name, sessionId))
  } catch (error) {
    if (error instanceof BodyError) return send(error.reply.status, error.reply.body)
    throw error
  }
}

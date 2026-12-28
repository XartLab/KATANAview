// SPDX-License-Identifier: AGPL-3.0-only
// 自带对话的会话落盘（#3022，TSP H06「会话历史」）：服务重启、换浏览器、换设备、清了浏览器的本地存储，会话都还在服务这头。
// 思路参照 TSP（tick-stock-panel，MIT，读取提交 d552e7f）的 backend/app/custom/assistant/sessions.py：服务端存会话、坏文件当没有、不阻断启动。
// 跟它不一样的（按我们的架构重写，没拷代码）：
// - TSP 是整份会话表一个文件、前端防抖整块 PUT，两台设备同时写会互相覆盖；这里服务是唯一写入方（引擎），一个会话一个文件，
//   只在一轮的落点（建会话、一轮写完或停下、交回工具结果、改名）原子替换那一个文件，删除就删那一个。
// - 消息不截尾（TSP 每个会话最多 200 条）；会话数上限在引擎里（MAX_SESSIONS）。
// 文件：<dir>/<会话 id>.json；读写是同步的（数据量小，唯一写入方是引擎）。

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelMessage } from '@tanstack/ai'
import type { ChatMessage, ChatToolSpec } from './engine.ts'

/** 存下来的一个会话。phase 只记「这一轮写完没有」：working 说明落盘时还在写（服务在写的时候停了）。 */
export type StoredChat = {
  id: string
  /** 人改的标题；null 是没改过（列表用第一句话）。 */
  title: string | null
  createdAt: number
  updatedAt: number
  /** 建会话时选的模型凭据（slug）；null 是服务环境变量那条。重启后接着聊用它重新取模型。 */
  credential: string | null
  /** <供应商>/<模型>：重启后还没接着聊时，快照里照它写。 */
  agent: string
  tools: ChatToolSpec[]
  messages: ChatMessage[]
  history: ModelMessage[]
  phase: 'idle' | 'working' | 'failed'
  error: string | null
}

export type ChatStore = {
  load(): StoredChat[]
  save(chat: StoredChat): void
  remove(id: string): void
}

/** 会话 id 是引擎发的 UUID；文件名只认这种字符，坏名字的文件不读、不写。 */
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 只认结构对的：id、时间、消息与历史是数组；别的字段缺了给默认值。坏的返回 null（当没有，不抛）。 */
export function parseStoredChat(value: unknown): StoredChat | null {
  if (!isRecord(value)) return null
  const { id, createdAt, updatedAt, messages, history } = value
  if (typeof id !== 'string' || !SAFE_ID.test(id)) return null
  if (typeof createdAt !== 'number' || typeof updatedAt !== 'number') return null
  if (!Array.isArray(messages) || !Array.isArray(history)) return null
  const phase = value.phase === 'working' || value.phase === 'failed' ? value.phase : 'idle'
  return {
    id,
    title: typeof value.title === 'string' && value.title !== '' ? value.title : null,
    createdAt,
    updatedAt,
    credential: typeof value.credential === 'string' && value.credential !== '' ? value.credential : null,
    agent: typeof value.agent === 'string' ? value.agent : '',
    tools: Array.isArray(value.tools) ? (value.tools as ChatToolSpec[]) : [],
    messages: messages as ChatMessage[],
    history: history as ModelMessage[],
    phase,
    error: typeof value.error === 'string' ? value.error : null,
  }
}

export function createFileChatStore(dir: string): ChatStore {
  const fileOf = (id: string) => join(dir, `${id}.json`)
  return {
    load() {
      if (!existsSync(dir)) return []
      return readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .flatMap((name) => {
          try {
            const chat = parseStoredChat(JSON.parse(readFileSync(join(dir, name), 'utf8')))
            // 文件名与内容里的 id 不一致的不认（手改过或拷错了）。
            return chat && `${chat.id}.json` === name ? [chat] : []
          } catch {
            return []
          }
        })
    },
    save(chat) {
      if (!SAFE_ID.test(chat.id)) return
      mkdirSync(dir, { recursive: true })
      const tmp = `${fileOf(chat.id)}.tmp`
      writeFileSync(tmp, JSON.stringify(chat))
      renameSync(tmp, fileOf(chat.id))
    },
    remove(id) {
      if (SAFE_ID.test(id)) rmSync(fileOf(id), { force: true })
    },
  }
}

/** 只在内存里的（单测与没给数据目录时）：照样走存取的路径，测得到重启后读回。 */
export function createMemoryChatStore(): ChatStore & { files: Map<string, StoredChat> } {
  const files = new Map<string, StoredChat>()
  return {
    files,
    load: () => [...files.values()].map((chat) => structuredClone(chat)),
    save: (chat) => void files.set(chat.id, structuredClone(chat)),
    remove: (id) => void files.delete(id),
  }
}

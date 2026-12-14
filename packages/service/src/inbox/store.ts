// SPDX-License-Identifier: AGPL-3.0-only
// KATANA 自己的收件箱的存储（#1915 第四刀）。
// 出处：照 TraderAlice/OpenAlice master 89f6eed（2026-11-09 提交，AGPL-3.0，2026-11-14 读取）的 src/core/inbox-store.ts：
// 一条是发布时定稿的 Markdown，之后不改；已读状态单独存一份（entries.jsonl 只追加，read-state.json 原子替换）；按 before（某条的 id）往旧翻页；带未读数。
// 跟它不一样的：来源（source）取代工作区；出处 origin 由本机服务各来源盖章（不由 Agent 自报）；没有删除；
// 同一个 key 只收一次（镜像 OpenAlice 的收件箱时用，重复拉到不会重复进来）；读写是同步的（数据量小，没有并发写者）。

import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 出处：interactive 是有人看着的会话（能跳回去，sessionId 是那个会话），headless 是无人值守的运行（runId），manual 是手动放进来的。 */
export type InboxOrigin = {
  kind: 'interactive' | 'headless' | 'manual'
  sessionId?: string
  /** 会话所在的工作区（OpenAlice 的会话要用它定位）。 */
  workspaceId?: string
  runId?: string
}

/**
 * 条目的结构化要点（#2847）：给看板「监控通知」格认事件类型、联动品种、写要点数值；正文照旧是给人读的 Markdown，两者说的是同一件事。
 * kind 是来源自己的事件码（A 股异动用 cn.limit_up 这类，见 watch/cn-watch.ts；价格告警是 alert.price）；subject 是品种引用（600519.XSHG）或板块代码。
 * 不认识的 kind 界面不画，不影响收件箱。
 */
export type InboxFacts = {
  kind: string
  subject: string
  name?: string
  price?: number
  /** 涨跌幅（%）。 */
  changePercent?: number
  /** 一句话的要点（价格告警写条件，如「上穿 12.30」）。 */
  detail?: string
  /** 方向（价格告警按条件定）：给界面上色用，没有是中性。 */
  direction?: 'up' | 'down'
}

export type InboxInput = {
  /** 谁发的：openalice、service（本机服务的任务）、alerts（价格告警）……；界面按它筛选。 */
  source: string
  title?: string
  /** Markdown，发布时定稿。 */
  body: string
  /** 报告引用的文件（路径）。 */
  files?: readonly string[]
  origin?: InboxOrigin
  /** 去重用：同一个来源的同一个 key 只收一次（再来一次回已有的那条）。 */
  key?: string
  /** 条目的时间（毫秒）；不给就是现在。镜像别处的条目时给它原来的时间。 */
  ts?: number
  facts?: InboxFacts
}

export type InboxEntry = {
  id: string
  ts: number
  source: string
  title?: string
  body: string
  files: readonly string[]
  /** 读的时刻（毫秒）；null 是未读。 */
  readAt: number | null
  origin: InboxOrigin
  facts?: InboxFacts
}

export type InboxPage = {
  /** 新的在前。 */
  entries: readonly InboxEntry[]
  hasMore: boolean
  /** 所有来源的未读总数（不受筛选影响）。 */
  unreadCount: number
  /** 各来源的条数与未读数（不受筛选影响，界面的筛选条用）。 */
  sources: readonly { source: string; count: number; unread: number }[]
}

export type InboxStore = {
  publish(input: InboxInput): { entry: InboxEntry; created: boolean }
  read(options?: { limit?: number; before?: string; source?: string }): InboxPage
  /** 没有这条返回 false。 */
  markRead(id: string, readAt?: number): boolean
  markUnread(id: string): boolean
  /** 把（某个来源的）未读全标成已读，回标了几条。 */
  markAllRead(source?: string, readAt?: number): number
}

/** 一页最多取多少条的上限与默认值：起步值（待定，没有实测）；跟旧的 Agent 报告格子一次拉 50 条一致。 */
export const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200
/** 一条正文的字数上限：起步值（待定，没有实测），一份长报告装得下。 */
export const MAX_BODY = 200_000

export type InboxStoreOptions = {
  /** 存在这个目录下（entries.jsonl、read-state.json）；不给就只在内存里。 */
  dir?: string
  now?: () => number
  newId?: () => string
}

type Stored = InboxEntry & { key?: string }

export function createInboxStore(options: InboxStoreOptions = {}): InboxStore {
  const now = options.now ?? (() => Date.now())
  const newId = options.newId ?? randomUUID
  const entriesFile = options.dir && join(options.dir, 'entries.jsonl')
  const readFile = options.dir && join(options.dir, 'read-state.json')
  // 新的在前：先按 ts 降序，同一毫秒后放进来的在前。
  const list: Stored[] = []
  const byId = new Map<string, Stored>()
  const byKey = new Map<string, Stored>()

  const keyOf = (source: string, key: string) => `${source}\u0000${key}`
  const insert = (entry: Stored) => {
    let at = 0
    while (at < list.length && list[at]!.ts > entry.ts) at += 1
    list.splice(at, 0, entry)
    byId.set(entry.id, entry)
    if (entry.key !== undefined) byKey.set(keyOf(entry.source, entry.key), entry)
  }

  if (options.dir && entriesFile && readFile) {
    mkdirSync(options.dir, { recursive: true })
    const state: Record<string, number> = existsSync(readFile)
      ? ((JSON.parse(readFileSync(readFile, 'utf-8')) as { read?: Record<string, number> }).read ?? {})
      : {}
    if (existsSync(entriesFile)) {
      // 文件是追加的，按写入顺序读回来；坏行跳过（不让一行坏数据挡住整个收件箱）。
      const lines = readFileSync(entriesFile, 'utf-8').split('\n')
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const entry = JSON.parse(line) as Stored
          if (typeof entry.id === 'string' && !byId.has(entry.id))
            insert({ ...entry, readAt: state[entry.id] ?? entry.readAt ?? null })
        } catch {
          // 跳过
        }
      }
    }
  }

  const saveReadState = () => {
    if (!readFile) return
    const read: Record<string, number> = {}
    for (const entry of list) if (entry.readAt !== null) read[entry.id] = entry.readAt
    const tmp = `${readFile}.tmp`
    writeFileSync(tmp, `${JSON.stringify({ version: 1, read }, null, 2)}\n`, 'utf-8')
    renameSync(tmp, readFile)
  }

  const view = ({ key: _key, ...entry }: Stored): InboxEntry => entry

  return {
    publish(input) {
      if (!input.source) throw new Error('InboxStore.publish: source is required')
      if (typeof input.body !== 'string' || !input.body.trim() || input.body.length > MAX_BODY)
        throw new Error('InboxStore.publish: body must be non-empty and within the limit')
      if (input.key !== undefined) {
        const found = byKey.get(keyOf(input.source, input.key))
        if (found) return { entry: view(found), created: false }
      }
      const entry: Stored = {
        id: newId(),
        ts: input.ts ?? now(),
        source: input.source,
        ...(input.title ? { title: input.title } : {}),
        body: input.body,
        files: [...(input.files ?? [])],
        readAt: null,
        origin: input.origin ?? { kind: 'manual' },
        ...(input.facts ? { facts: input.facts } : {}),
        ...(input.key === undefined ? {} : { key: input.key }),
      }
      insert(entry)
      if (entriesFile) appendFileSync(entriesFile, `${JSON.stringify(entry)}\n`, 'utf-8')
      return { entry: view(entry), created: true }
    },
    read({ limit = DEFAULT_LIMIT, before, source }: { limit?: number; before?: string; source?: string } = {}) {
      const pool = source === undefined ? list : list.filter((entry) => entry.source === source)
      // before 那一条找不到：空的一页（照 OpenAlice）。
      const start = before === undefined ? 0 : pool.findIndex((entry) => entry.id === before) + 1
      const size = Math.min(Math.max(1, Math.floor(limit)), MAX_LIMIT)
      const bySource = new Map<string, { count: number; unread: number }>()
      for (const entry of list) {
        const row = bySource.get(entry.source) ?? { count: 0, unread: 0 }
        row.count += 1
        if (entry.readAt === null) row.unread += 1
        bySource.set(entry.source, row)
      }
      const page = before !== undefined && start === 0 ? [] : pool.slice(start, start + size)
      return {
        entries: page.map(view),
        hasMore: before !== undefined && start === 0 ? false : start + size < pool.length,
        unreadCount: list.filter((entry) => entry.readAt === null).length,
        sources: [...bySource]
          .map(([name, row]) => ({ source: name, ...row }))
          .sort((a, b) => a.source.localeCompare(b.source)),
      }
    },
    markRead(id, readAt = now()) {
      const entry = byId.get(id)
      if (!entry) return false
      if (entry.readAt === null) {
        entry.readAt = readAt
        saveReadState()
      }
      return true
    },
    markUnread(id) {
      const entry = byId.get(id)
      if (!entry) return false
      if (entry.readAt !== null) {
        entry.readAt = null
        saveReadState()
      }
      return true
    },
    markAllRead(source, readAt = now()) {
      let marked = 0
      for (const entry of list)
        if (entry.readAt === null && (source === undefined || entry.source === source)) {
          entry.readAt = readAt
          marked += 1
        }
      if (marked) saveReadState()
      return marked
    },
  }
}

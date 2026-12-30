// SPDX-License-Identifier: AGPL-3.0-only
import { inboxClient, SOURCE_ALERTS, type InboxEntry, type InboxPage } from './inbox'

// 断线与恢复在收件箱里各是一条，网络抖几下就把别的消息挤没了。这里把一次断线到恢复认成一件事：列表合成一行，
// 恢复了的自动已读。标题由本机服务写死中文（packages/service/src/alerts/router.ts 的 TITLES）。

// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 对照服务写死的标题，不是界面文案
const DOWN = '连接断线：'
// oxlint-disable-next-line katana-i18n/no-cjk-literal -- 对照服务写死的标题，不是界面文案
const UP = '连接恢复：'

const linkOf = (entry: InboxEntry): { subject: string; up: boolean } | null => {
  if (entry.source !== SOURCE_ALERTS || !entry.title) return null
  if (entry.title.startsWith(UP)) return { subject: entry.title.slice(UP.length), up: true }
  if (entry.title.startsWith(DOWN)) return { subject: entry.title.slice(DOWN.length), up: false }
  return null
}

/** 还没恢复的断线是哪个连接；别的消息是 null。 */
export const downSubject = (entry: InboxEntry): string | null => {
  const link = linkOf(entry)
  return link && !link.up ? link.subject : null
}

/** 一次断线：从什么时候到什么时候；from 是 null 表示断开那条已经翻不到了。 */
export type Outage = { from: number | null; to: number }
/** 列表里的一行：普通消息，或同一个连接已经恢复的几次断线（新的在前）。 */
export type InboxRow =
  | { kind: 'entry'; entry: InboxEntry }
  | { kind: 'outages'; entry: InboxEntry; subject: string; outages: readonly Outage[]; ids: readonly string[] }

type OutageRow = { kind: 'outages'; entry: InboxEntry; subject: string; outages: Outage[]; ids: string[] }

/**
 * entries 新的在前。同一个连接的断线、恢复合成一行，中间隔着别的消息就另起一行；还没恢复的断线照旧单独一条，不合并。
 */
export function foldOutages(entries: readonly InboxEntry[]): InboxRow[] {
  const rows: InboxRow[] = []
  // 还能往里并的行（中间没隔着别的消息）；恢复了、还没找到断开那条的，按连接记
  let near = new Map<string, OutageRow>()
  const pending = new Map<string, OutageRow>()
  for (const entry of entries) {
    const link = linkOf(entry)
    if (link?.up) {
      let row = near.get(link.subject)
      if (!row) {
        row = { kind: 'outages', entry, subject: link.subject, outages: [], ids: [] }
        near.set(link.subject, row)
        rows.push(row)
      }
      row.outages.push({ from: null, to: entry.ts })
      row.ids.push(entry.id)
      pending.set(link.subject, row)
      continue
    }
    const row = link ? pending.get(link.subject) : undefined
    if (row) {
      // 断得久会再提醒一次，同一次断线取最早那条
      row.outages.at(-1)!.from = entry.ts
      row.ids.push(entry.id)
      continue
    }
    rows.push({ kind: 'entry', entry })
    near = new Map()
  }
  return rows
}

/** 已经恢复、还没读的那些。 */
export function settledUnread(entries: readonly InboxEntry[]): string[] {
  const settled = new Set(foldOutages(entries).flatMap((row) => (row.kind === 'outages' ? row.ids : [])))
  return entries.filter((entry) => entry.readAt === null && settled.has(entry.id)).map((entry) => entry.id)
}

const asked = new Set<string>()
const pending = new Set<string>()
/**
 * 恢复了的断线自动已读：告诉本机服务（每条只发一次，没标成的下次再试），并当场从这一页的未读里去掉，
 * 不用等下一次拉。
 */
export function settleOutages(page: InboxPage): InboxPage {
  const settled = new Set(settledUnread(page.entries).filter((id) => !asked.has(id) || pending.has(id)))
  if (settled.size === 0) return page
  for (const id of settled) {
    if (asked.has(id)) continue
    asked.add(id)
    pending.add(id)
    const failed = () => void asked.delete(id)
    void inboxClient
      .markRead(id)
      .then((done) => {
        if (!done) failed()
      }, failed)
      .finally(() => pending.delete(id))
  }
  const readAt = Date.now()
  return {
    ...page,
    entries: page.entries.map((entry) => (settled.has(entry.id) ? { ...entry, readAt } : entry)),
    unreadCount: Math.max(0, page.unreadCount - settled.size),
    sources: page.sources.map((row) =>
      row.source === SOURCE_ALERTS ? { ...row, unread: Math.max(0, row.unread - settled.size) } : row,
    ),
  }
}

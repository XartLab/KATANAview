// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../access.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import type { BackfillReport } from '../warehouse/backfill.ts'
import { backfillInbox } from './backfill.ts'
import { createInboxService } from './route.ts'
import { createInboxStore } from './store.ts'

// 收件箱（#1915 第四刀）：存储（翻页、未读、已读、去重、落盘）、回补报告成条目、HTTP 接口。

const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kc-inbox-'))
  dirs.push(dir)
  return dir
}
const running: Service[] = []
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

let counter = 0
const memory = () => createInboxStore({ newId: () => `e${++counter}`, now: () => 1000 })

describe('存储', () => {
  it('新的在前；before 往旧翻页；hasMore 对；before 找不到是空页', () => {
    const store = memory()
    for (let at = 1; at <= 5; at += 1) store.publish({ source: 'service', body: `b${at}`, ts: at * 10 })
    const first = store.read({ limit: 2 })
    expect(first.entries.map((entry) => entry.body)).toEqual(['b5', 'b4'])
    expect(first.hasMore).toBe(true)
    const second = store.read({ limit: 2, before: first.entries[1]!.id })
    expect(second.entries.map((entry) => entry.body)).toEqual(['b3', 'b2'])
    const last = store.read({ limit: 2, before: second.entries[1]!.id })
    expect(last.entries.map((entry) => entry.body)).toEqual(['b1'])
    expect(last.hasMore).toBe(false)
    expect(store.read({ before: 'nope' })).toMatchObject({ entries: [], hasMore: false })
  })

  it('ts 乱序放进来也按时间排；同一毫秒后放的在前', () => {
    const store = memory()
    store.publish({ source: 'a', body: 'late', ts: 30 })
    store.publish({ source: 'a', body: 'early', ts: 10 })
    store.publish({ source: 'a', body: 'late2', ts: 30 })
    expect(store.read().entries.map((entry) => entry.body)).toEqual(['late2', 'late', 'early'])
  })

  it('未读数：发布是未读，标已读减一，标未读加回；按来源筛选，总数与分来源数不受筛选影响', () => {
    const store = memory()
    const a = store.publish({ source: 'alerts', body: 'a' }).entry
    store.publish({ source: 'service', body: 'b' })
    store.publish({ source: 'service', body: 'c' })
    expect(store.read().unreadCount).toBe(3)
    expect(store.markRead(a.id, 5)).toBe(true)
    const page = store.read({ source: 'service' })
    expect(page.entries).toHaveLength(2)
    expect(page.unreadCount).toBe(2)
    expect(page.sources).toEqual([
      { source: 'alerts', count: 1, unread: 0 },
      { source: 'service', count: 2, unread: 2 },
    ])
    expect(store.read().entries.find((entry) => entry.id === a.id)?.readAt).toBe(5)
    expect(store.markUnread(a.id)).toBe(true)
    expect(store.read().unreadCount).toBe(3)
    expect(store.markRead('nope')).toBe(false)
    expect(store.markAllRead('service')).toBe(2)
    expect(store.read().unreadCount).toBe(1)
  })

  it('同来源同 key 只收一次；不同来源同 key 各收', () => {
    const store = memory()
    const first = store.publish({ source: 'openalice', key: 'k1', body: 'x' })
    const again = store.publish({ source: 'openalice', key: 'k1', body: 'x' })
    expect(again.created).toBe(false)
    expect(again.entry.id).toBe(first.entry.id)
    expect(store.publish({ source: 'service', key: 'k1', body: 'x' }).created).toBe(true)
    expect(store.read().entries).toHaveLength(2)
  })

  it('空正文、没有来源拒收', () => {
    const store = memory()
    expect(() => store.publish({ source: 'a', body: '  ' })).toThrow()
    expect(() => store.publish({ source: '', body: 'x' })).toThrow()
  })

  it('落盘：重开还在，已读状态也在；键也还认（重开后重复镜像不重复进）', () => {
    const dir = tempDir()
    const one = createInboxStore({ dir })
    const kept = one.publish({ source: 'openalice', key: 'k', body: 'hello', title: 'T', ts: 1 }).entry
    one.publish({ source: 'service', body: 'other', ts: 2, facts: { kind: 'alert.price', subject: 'SIM1' } })
    one.markRead(kept.id, 99)
    const two = createInboxStore({ dir })
    const page = two.read()
    expect(page.entries.map((entry) => [entry.body, entry.readAt])).toEqual([
      ['other', null],
      ['hello', 99],
    ])
    expect(page.entries[1]).toMatchObject({ title: 'T', origin: { kind: 'manual' }, files: [] })
    expect(page.entries[0]?.facts).toEqual({ kind: 'alert.price', subject: 'SIM1' })
    expect(two.publish({ source: 'openalice', key: 'k', body: 'hello' }).created).toBe(false)
  })
})

describe('回补报告成条目', () => {
  const series = { schema: 'ohlcv-1m' as const, instrument: 'BTC-USDT' }
  const report = (patch: Partial<BackfillReport>): BackfillReport => ({ filled: [], empty: [], skipped: [], ...patch })

  it('补上了是完成，只有跳过的是失败；正文列出品种与原因', () => {
    const done = backfillInbox(report({ filled: [{ series, from: 0n, to: 1n, rows: 7 }] }), 42)
    expect(done).toMatchObject({ source: 'service', ts: 42, title: '仓库回补完成：补了 1 段（7 行）' })
    expect(done.body).toContain('BTC-USDT ohlcv-1m：7 行')
    const failed = backfillInbox(report({ skipped: [{ series, reason: 'limited' }] }), 42)
    expect(failed.title).toBe('仓库回补失败：跳过 1 个序列')
    expect(failed.body).toContain('limited')
  })
})

describe('HTTP 接口', () => {
  const ORIGIN = 'katana://app'
  const TOKEN = generateToken()
  async function start() {
    const inbox = createInboxService()
    const service = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: 't', inbox })
    running.push(service)
    const port = await service.listen()
    const call = async (path: string, method = 'GET', body?: unknown) => {
      const reply = await send({
        port,
        path,
        method,
        headers: {
          ...goodHeaders(port, ORIGIN, TOKEN),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: reply.status, json: reply.body ? (JSON.parse(reply.body) as Record<string, any>) : null }
    }
    return { call }
  }

  it('发布、列出、标已读、全部已读、翻页', async () => {
    const { call } = await start()
    const made = await call('/inbox', 'POST', { source: 'alerts', title: 'T', body: '# hi', key: 'k' })
    expect(made.status).toBe(200)
    expect(made.json).toMatchObject({ created: true, entry: { source: 'alerts', title: 'T', readAt: null } })
    expect((await call('/inbox', 'POST', { source: 'alerts', body: '# hi', key: 'k' })).json?.created).toBe(false)
    await call('/inbox', 'POST', { source: 'service', body: 'two' })
    const list = await call('/inbox?limit=1')
    expect(list.json).toMatchObject({ hasMore: true, unreadCount: 2, entries: [{ body: 'two' }] })
    const id = made.json!.entry.id as string
    expect((await call(`/inbox/${id}/read`, 'POST')).status).toBe(200)
    expect((await call('/inbox')).json?.unreadCount).toBe(1)
    expect((await call('/inbox/nope/read', 'POST')).status).toBe(404)
    expect((await call('/inbox/read-all', 'POST', {})).json).toEqual({ marked: 1 })
    expect((await call('/inbox?source=alerts')).json?.entries).toHaveLength(1)
  })

  it('结构化要点（#2847）：照收照回；形状不对整条拒', async () => {
    const { call } = await start()
    const facts = { kind: 'cn.limit_up', subject: '605990.XSHG', name: '模拟 A 股', price: 11, changePercent: 10 }
    const made = await call('/inbox', 'POST', { source: 'cn-watch', title: '涨停', body: 'x', facts })
    expect(made.json?.entry.facts).toEqual(facts)
    expect((await call('/inbox?source=cn-watch')).json?.entries[0].facts).toEqual(facts)
    expect((await call('/inbox', 'POST', { source: 'a', body: 'x' })).json?.entry.facts).toBeUndefined()
    for (const bad of [
      'x',
      { subject: '605990.XSHG' },
      { kind: 'cn.limit_up' },
      { kind: 'cn.limit_up', subject: 'S', price: 'high' },
      { kind: 'cn.limit_up', subject: 'S', changePercent: Number.NaN },
      { kind: 'cn.limit_up', subject: 'S', direction: 'left' },
      { kind: 'k'.repeat(200), subject: 'S' },
    ])
      expect((await call('/inbox', 'POST', { source: 'a', body: 'x', facts: bad })).status, JSON.stringify(bad)).toBe(
        400,
      )
  })

  it('坏请求 400；没有这一族路由的服务 404', async () => {
    const { call } = await start()
    expect((await call('/inbox', 'POST', { source: 'a', body: '' })).status).toBe(400)
    expect((await call('/inbox', 'POST', { source: 'a', body: 'x', origin: { kind: 'robot' } })).status).toBe(400)
    const bare = createService({ token: TOKEN, allowedOrigins: [ORIGIN], version: 't' })
    running.push(bare)
    const port = await bare.listen()
    const reply = await send({ port, path: '/inbox', headers: goodHeaders(port, ORIGIN, TOKEN) })
    expect(reply.status).toBe(404)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { AliceClient, AliceReport } from './alice'
import { createInboxClient, parseEntry, parsePage } from './inbox'
import { aliceInboxSource, aliceReportInput, reportTitle } from './inbox-alice'

// KATANA 收件箱的前端这一头（#1915 第四刀）：响应解析（缺字段不认，不编）、客户端打的请求、OpenAlice 报告怎么变成条目、镜像来源不重复发。

const ENDPOINT = { url: 'http://127.0.0.1:9', token: 'tok' }

describe('解析', () => {
  it('一条缺 id / source / ts / body 任何一个都不认；origin 缺了是 manual；files 只留字符串', () => {
    const good = { id: 'a', source: 'service', ts: 1, body: 'x' }
    expect(parseEntry(good)).toEqual({ ...good, files: [], readAt: null, origin: { kind: 'manual' } })
    for (const key of ['id', 'source', 'ts', 'body']) expect(parseEntry({ ...good, [key]: undefined })).toBeNull()
    expect(
      parseEntry({ ...good, files: ['a.md', 3], readAt: 5, origin: { kind: 'interactive', sessionId: 's' } }),
    ).toMatchObject({ files: ['a.md'], readAt: 5, origin: { kind: 'interactive', sessionId: 's' } })
  })

  it('结构化要点（#2847）：kind 与 subject 缺一个就当没有；坏的字段只丢那一项', () => {
    const good = { id: 'a', source: 'cn-watch', ts: 1, body: 'x' }
    const facts = { kind: 'cn.limit_up', subject: '605990.XSHG', name: 'N', price: 11, changePercent: 10 }
    expect(parseEntry({ ...good, facts })?.facts).toEqual(facts)
    expect(parseEntry({ ...good, facts: { kind: 'cn.limit_up' } })?.facts).toBeUndefined()
    expect(parseEntry({ ...good, facts: 'x' })).not.toHaveProperty('facts')
    expect(
      parseEntry({ ...good, facts: { kind: 'k', subject: 's', price: 'x', direction: 'left', detail: '上穿 1' } })
        ?.facts,
    ).toEqual({ kind: 'k', subject: 's', detail: '上穿 1' })
  })

  it('一页：没有未读总数就不认；坏的条目跳过', () => {
    expect(parsePage({ entries: [] })).toBeNull()
    const page = parsePage({
      entries: [{ id: 'a', source: 's', ts: 1, body: 'x' }, { id: 'b' }],
      hasMore: true,
      unreadCount: 2,
      sources: [{ source: 's', count: 1, unread: 1 }, { nope: 1 }],
    })
    expect(page?.entries.map((entry) => entry.id)).toEqual(['a'])
    expect(page).toMatchObject({ hasMore: true, unreadCount: 2, sources: [{ source: 's', count: 1, unread: 1 }] })
  })
})

describe('客户端', () => {
  it('请求带 token 与筛选；没连服务（endpoint 是 null）读是 null、发是 false', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ entries: [], hasMore: false, unreadCount: 0, sources: [] }))
    }
    const client = createInboxClient(async () => ENDPOINT, fetchImpl)
    await client.list({ limit: 5, before: 'x', source: 'alerts' })
    expect(calls[0]!.url).toBe('http://127.0.0.1:9/inbox?limit=5&before=x&source=alerts')
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(await client.markRead('a/b')).toBe(true)
    expect(calls[1]!.url).toBe('http://127.0.0.1:9/inbox/a%2Fb/read')
    expect(calls[1]!.init.method).toBe('POST')
    const offline = createInboxClient(async () => null, fetchImpl)
    expect(await offline.list()).toBeNull()
    expect(await offline.publish({ source: 's', body: 'x' })).toBe(false)
  })
})

const report = (patch: Partial<AliceReport> = {}): AliceReport => ({
  id: 'r1',
  ts: 100,
  workspaceId: 'ws',
  workspaceLabel: null,
  body: '## 复盘\n\n正文',
  origin: { kind: 'interactive', sessionId: 's1', runId: null },
  ...patch,
})

describe('OpenAlice 来源', () => {
  it('标题取第一行非空的字；交互会话的条目带会话与工作区，无人值守的带运行 id，认不得的出处是 manual', () => {
    expect(reportTitle('\n> ### 标题\n正文')).toBe('标题')
    expect(aliceReportInput(report())).toMatchObject({
      source: 'openalice',
      key: 'r1',
      ts: 100,
      title: '复盘',
      origin: { kind: 'interactive', sessionId: 's1', workspaceId: 'ws' },
    })
    expect(aliceReportInput(report({ origin: { kind: 'headless', sessionId: null, runId: 'run-9' } })).origin).toEqual({
      kind: 'headless',
      runId: 'run-9',
    })
    expect(aliceReportInput(report({ origin: null })).origin).toEqual({ kind: 'manual' })
  })

  it('镜像：同一份报告只发一次；没发成的下一轮再发；停了不再拉', async () => {
    vi.useFakeTimers()
    const calls: string[] = []
    const client = {
      inbox: async () => ({ reports: [report(), report({ id: 'r2' })], hasMore: false }),
    } as unknown as AliceClient
    let accept = false
    const publish = async (input: { key?: string }) => {
      calls.push(`${input.key}:${accept}`)
      return accept
    }
    const stop = aliceInboxSource(client).start(publish)
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toEqual(['r1:false', 'r2:false'])
    accept = true
    await vi.advanceTimersByTimeAsync(1500)
    expect(calls.slice(2)).toEqual(['r1:true', 'r2:true'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toHaveLength(4)
    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toHaveLength(4)
    vi.useRealTimers()
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
// 体检接口的客户端（#2787）：自己校验响应的形状，不认的字段当没有；重取一条带回结果或原因码，没连上是 offline。
import { describe, expect, it } from 'vite-plus/test'
import { createDataHealthClient, parseDataHealth } from './data-health'
import { parseDataStatus } from './data-status'

const endpoint = async () => ({ url: 'http://127.0.0.1:1', token: 't' })
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const body = {
  warehouse: 'ready',
  at: 1,
  today: '2026-10-16',
  series: 2,
  skipped: 1,
  profile: {
    coverage: { from: '2026-10-08', to: '2026-10-15' },
    tradingDays: 6,
    badRows: 1,
    snapshotRows: 0,
    haltedDays: 1,
    minuteGaps: 0,
  },
  groups: [
    {
      kind: 'bad-row',
      total: 1,
      truncated: false,
      issues: [
        {
          id: 'bad-row|ohlcv-1d|605990.XSHG|2026-10-09',
          kind: 'bad-row',
          schema: 'ohlcv-1d',
          instrument: '605990.XSHG',
          date: '2026-10-09',
          source: 'sim',
          hits: [{ check: 'high-below', undetermined: false }],
          row: { open: 1, high: 0.9, low: 0.8, close: 0.85, volume: 100 },
          extra: 'ignored',
        },
        { id: 'broken' },
      ],
    },
    { kind: 'unknown', total: 3, issues: [] },
  ],
}

describe('体检的客户端', () => {
  it('解析：不认的组与条目丢掉；没有仓库是 none', () => {
    const health = parseDataHealth(body)
    expect(health?.warehouse).toBe('ready')
    if (health?.warehouse !== 'ready') return
    expect(health.groups.map((g) => [g.kind, g.issues.length])).toEqual([['bad-row', 1]])
    expect(health.groups[0].issues[0]).not.toHaveProperty('extra')
    expect(parseDataHealth({ warehouse: 'none', at: 5 })).toEqual({ warehouse: 'none', at: 5 })
    expect(parseDataHealth({ warehouse: 'ready', at: 5 })).toBeNull()
    // 只读的原因：写入锁建不了；不认识的当没有
    const readOnly = { ...body, warehouse: 'read-only' }
    for (const lockProblem of ['no_hard_links', 'lock_failed'])
      expect(parseDataHealth({ ...readOnly, lockProblem })).toMatchObject({ lockProblem })
    expect(parseDataHealth({ ...readOnly, lockProblem: 'other' })).not.toHaveProperty('lockProblem')
    expect(parseDataStatus({ warehouse: 'read-only', lockProblem: 'no_hard_links', at: 5, datasets: [] })).toEqual({
      warehouse: 'read-only',
      lockProblem: 'no_hard_links',
      at: 5,
      datasets: [],
    })
  })

  it('get 带品种参数；refetch 回结果、原因码，连不上是 offline', async () => {
    const calls: string[] = []
    const client = createDataHealthClient(endpoint, async (input, init) => {
      calls.push(`${init?.method ?? 'GET'} ${input} ${typeof init?.body === 'string' ? init.body : ''}`)
      if (input.endsWith('/refetch')) return reply(409, { error: 'no_issue' })
      return reply(200, body)
    })
    expect((await client.get({ instrument: '605990.XSHG' }))?.warehouse).toBe('ready')
    expect(await client.refetch({ kind: 'bad-row', instrument: '605990.XSHG', date: '2026-10-09' })).toEqual({
      ok: false,
      error: 'no_issue',
    })
    expect(calls).toEqual([
      'GET http://127.0.0.1:1/data-status/health?instrument=605990.XSHG ',
      'POST http://127.0.0.1:1/data-status/health/refetch {"kind":"bad-row","instrument":"605990.XSHG","date":"2026-10-09"}',
    ])
    const fixed = createDataHealthClient(endpoint, async () => reply(200, { value: { result: 'fixed', rows: 1 } }))
    expect(await fixed.refetch({ kind: 'bad-row', instrument: 'X', date: '2026-10-09' })).toEqual({
      ok: true,
      value: { result: 'fixed', rows: 1 },
    })
    const offline = createDataHealthClient(async () => null)
    expect(await offline.refetch({ kind: 'bad-row', instrument: 'X', date: '2026-10-09' })).toEqual({
      ok: false,
      error: 'offline',
    })
  })
})

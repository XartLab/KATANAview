// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { hasNativeEngine } from '@katanaview/data-engine'
import { ashareAdapter } from './index.ts'
import { newsItems } from './key-news.ts'

const host = 'http://127.0.0.1:8787'
const board = 'cn-eastmoney-kuaixun'
const signal = new AbortController().signal
const received = Date.parse('2026-12-25T00:20:01Z')
const item = {
  board,
  source: 'eastmoney',
  uid: '600519',
  title: 'Headline',
  text: '【Headline】Body',
  source_at: '2026-12-25 08:13',
  created_at: '2026-12-25 08:15',
}

function open(fetch: typeof globalThis.fetch, now = () => received, url = host) {
  vi.stubEnv('KATANA_HOT_CRAWLER_URL', url)
  const adapter = ashareAdapter({ fetch, now })
  const source = adapter.open({ now, every: () => () => {} })
  return { specs: adapter.info().datasets!, read: (id = 'cn.news') => source.query!(id, {}, signal) }
}

afterEach(() => vi.unstubAllEnvs())

describe('hot-crawler 东财快讯（#3164）', () => {
  it('只读本机快讯，按编号去重、发布时间倒排，缓存保留实际读取的时刻', async () => {
    let now = received - 1
    const fetch = vi.fn(async () => {
      now += 1
      return Response.json({
        rows: [
          item,
          { ...item, uid: '2', source_at: null, title: 'New', text: '' },
          { ...item, source_at: '2026-12-25 08:12' },
        ],
      })
    })
    const { specs, read } = open(fetch, () => now)
    expect(specs.find((spec) => spec.id === 'cn.news')?.origin.provider).toBe('hot-crawler')
    expect(specs.find((spec) => spec.id === 'cn.keyNews')?.origin.provider).toBe('hot-crawler+cninfo')
    const table = await read()
    expect(fetch).toHaveBeenCalledWith(
      `${host}/api/rows?board=${board}&limit=50`,
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        signal: expect.any(AbortSignal),
      }),
    )
    expect(table).toMatchObject({
      source: { provider: 'hot-crawler', fallback: false },
      asOf: Date.parse('2026-12-25T00:15:00Z'),
      availableAt: received,
      rows: [
        { id: '2', title: 'New' },
        {
          id: '600519',
          time: Date.parse('2026-12-25T00:13:00Z'),
          title: 'Headline',
          summary: 'Body',
          important: null,
          symbols: null,
        },
      ],
    })
    expect(newsItems(table.rows, 'news:hot-crawler')[1]).toMatchObject({ flagged: false, symbols: [] })
    now += 1000
    expect(await read()).toBe(table)
    expect(fetch).toHaveBeenCalledTimes(1)
    now += 60_000
    expect((await read()).availableAt).toBe(now)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('东财未给编号时按爬虫记录键去重，不把记录键当股票', async () => {
    const row = { ...item, uid: '', code: 'ee7febfe45b1' }
    const { read } = open(async () => Response.json({ rows: [row, row] }))
    expect((await read()).rows).toMatchObject([{ id: 'hot-crawler:ee7febfe45b1', symbols: null }])
  })

  it.skipIf(!hasNativeEngine())('重点资讯使用同一批快讯，公告失联时仍显示真实来源', async () => {
    const { read } = open(async (input) => {
      if (typeof input === 'string' && input.startsWith(host)) return Response.json({ rows: [item] })
      return new Response(null, { status: 503 })
    })
    const table = await read('cn.keyNews')
    expect(table.source).toMatchObject({
      provider: 'hot-crawler',
      incomplete: expect.stringContaining('Announcements'),
    })
    expect(table.rows).toMatchObject([{ title: item.title, sources: 'news:hot-crawler', symbols: '' }])
  })

  it('失联与无数据都报原因，不切源，恢复后能再取', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ rows: [] }))
      .mockResolvedValueOnce(Response.json({ rows: [item] }))
    const { read } = open(fetch)
    await expect(read()).rejects.toMatchObject({
      code: 'source_error',
      message: expect.stringContaining('hot-crawler'),
    })
    await expect(read()).rejects.toThrow(/hot-crawler.*快讯/)
    expect((await read()).rows).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it.each([{ board: 'other' }, { source: 'other' }, { uid: '' }, { source_at: '2026-02-30 12:00' }])(
    '拒绝来源或格式不符的行 %o',
    async (patch) => {
      const { read } = open(async () => Response.json({ rows: [{ ...item, ...patch }] }))
      await expect(read()).rejects.toMatchObject({ code: 'source_error' })
    },
  )

  it.each(['http://127.0.0.1.example.com', 'http://127.0.0.1@remote.invalid', 'file:///etc', 'invalid'])(
    '拒绝地址 %s',
    async (url) => {
      const fetch = vi.fn()
      const { read } = open(fetch, undefined, url)
      await expect(read()).rejects.toThrow('KATANA_HOT_CRAWLER_URL')
      expect(fetch).not.toHaveBeenCalled()
    },
  )
})

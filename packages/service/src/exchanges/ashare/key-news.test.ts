// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯的金样例（key-news.vectors.json，手算）：归并与分层在 Rust，这里经 napi 对一遍；再测两路缺一路时的表。
import { readFileSync } from 'node:fs'
import { ashareKeyNews, hasNativeEngine, type AshareNewsItem } from '@katanaview/data-engine'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import { keyNewsTable } from './key-news.ts'

const vectors = JSON.parse(readFileSync(new URL('./key-news.vectors.json', import.meta.url), 'utf8')) as {
  items: AshareNewsItem[]
  events: { id: string; count: number; sources: string[]; reasons: string[]; keywords: string[]; firstTime: number }[]
  pairs: { a: string; b: string; same: boolean }[]
}

const item = (id: string, title: string, time: number): AshareNewsItem => ({
  id,
  time,
  title,
  summary: '',
  flagged: false,
  symbols: [],
  source: 'a',
})

const table = (provider: string, rows: DatasetTable['rows'], at: number): DatasetTable => ({
  dataset: 'x',
  asOf: at,
  availableAt: at,
  source: { provider, fallback: false },
  rows,
})

describe.skipIf(!hasNativeEngine())('重点资讯：归并与分层（Rust）', () => {
  it('对上金样例', () => {
    const events = ashareKeyNews(vectors.items)
    expect(
      events.map(({ id, count, sources, reasons, keywords, firstTime }) => ({
        id,
        count,
        sources,
        reasons,
        keywords,
        firstTime,
      })),
    ).toEqual(vectors.events)
    expect(events.find((event) => event.id === 'n5')?.symbols).toEqual(['605990.XSHG'])
  })

  it.each(vectors.pairs)('同一事件？$a / $b → $same', ({ a, b, same }) => {
    expect(ashareKeyNews([item('x', a, 2), item('y', b, 1)])).toHaveLength(same ? 1 : 2)
  })

  it('两路合成一张表；公告带的公司名按品种对上', () => {
    const news = table(
      'eastmoney',
      [{ id: 'k1', time: 300, title: '证监会发布新规', summary: '', important: true, symbols: '' }],
      310,
    )
    const announcements = table(
      'cninfo',
      [
        { id: 'g1', time: 200, symbol: '600000.XSHG', name: '浦发银行', title: '关于召开股东大会的通知' },
        { id: 'g2', time: 100, symbol: '900901', name: '某B股', title: '年度报告' },
      ],
      320,
    )
    const result = keyNewsTable([{ provider: 'eastmoney', result: { status: 'fulfilled', value: news } }], {
      status: 'fulfilled',
      value: announcements,
    })
    expect(result.source).toEqual({ provider: 'eastmoney+cninfo', fallback: false })
    expect(result.availableAt).toBe(320)
    expect(result.rows).toEqual([
      expect.objectContaining({
        id: 'k1',
        sources: 'news:eastmoney',
        reasons: 'flagged,regulation',
        keywords: '证监会',
      }),
      expect.objectContaining({ id: 'g1', symbols: '600000.XSHG', names: '浦发银行', sources: 'announcements:cninfo' }),
      expect.objectContaining({ id: 'g2', symbols: '', names: '' }),
    ])
  })

  it('缺一路照样给另一路并写明；两路都缺报快讯的错', () => {
    const news = table(
      'eastmoney',
      [{ id: 'k1', time: 300, title: '快讯', summary: '', important: false, symbols: '' }],
      310,
    )
    const failed = { status: 'rejected' as const, reason: new Error('timeout') }
    const partial = keyNewsTable([{ provider: 'eastmoney', result: { status: 'fulfilled', value: news } }], failed)
    expect(partial.rows).toHaveLength(1)
    expect(partial.source.incomplete).toBe('Announcements unavailable: timeout')
    expect(() =>
      keyNewsTable([{ provider: 'cls', result: { status: 'rejected', reason: new Error('down') } }], failed),
    ).toThrow('down')
  })
})

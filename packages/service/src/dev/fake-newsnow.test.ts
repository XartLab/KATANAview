// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { LIBRARY_DAYS, deriveEntry, loadNewsTape } from './fake-newsnow.ts'

// 假新闻服务从录下的那一条精确推出来的两种请求（PR #2433，j13）：推得出的回那一段，推不出的照旧 undefined（回 500），不编。
const entries = loadNewsTape('before').entries
const SYMBOL = { market: 'cn', symbol: '605990.XSHG' }

describe('news.days 的区间落在录下的区间里面', () => {
  it('截出那一段：只剩区间里的日子，区间写请求的', () => {
    const entry = deriveEntry(entries, 'GET', '/api/feed/days', {
      ...SYMBOL,
      tradeDateFrom: '2026-11-24',
      tradeDateTo: '2026-11-25',
    })
    const response = entry?.response as { tradeDateFrom: string; tradeDateTo: string; days: { tradeDate: string }[] }
    expect(response.tradeDateFrom).toBe('2026-11-24')
    expect(response.tradeDateTo).toBe('2026-11-25')
    expect(response.days.map((day) => day.tradeDate)).toEqual(['2026-11-24', '2026-11-25'])
  })
  it('比录下的区间宽（K 线从两年前载入）：库里外面那些日子没有条目，回录下的这些天，区间写请求的', () => {
    const entry = deriveEntry(
      entries,
      'GET',
      '/api/feed/days',
      { ...SYMBOL, tradeDateFrom: '2024-11-07', tradeDateTo: '2026-11-27' },
      800,
    )
    const response = entry?.response as { tradeDateFrom: string; days: { tradeDate: string }[] }
    expect(response.tradeDateFrom).toBe('2024-11-07')
    expect(response.days.map((day) => day.tradeDate)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'])
  })
  it('跨度超过服务的上限、别的参数对不上：推不出来', () => {
    expect(
      deriveEntry(
        entries,
        'GET',
        '/api/feed/days',
        { ...SYMBOL, tradeDateFrom: '2024-01-01', tradeDateTo: '2026-11-27' },
        800,
      ),
    ).toBeUndefined()
    expect(
      deriveEntry(entries, 'GET', '/api/feed/days', {
        ...SYMBOL,
        direction: 'positive',
        tradeDateFrom: '2026-11-24',
        tradeDateTo: '2026-11-25',
      }),
    ).toBeUndefined()
  })
  it('录制库里库外：golden.mjs 写的每个时刻、本地 RSS 的每条都在 LIBRARY_DAYS 里（往前加样本要先改它）', () => {
    const root = join(import.meta.dirname, '..', '..', '..', '..')
    const golden = readFileSync(join(root, 'scripts', 'news-fixtures', 'golden.mjs'), 'utf8')
    const dates = [...golden.matchAll(/bj\('(\d{4}-\d{2}-\d{2})'/g)].map((match) => match[1])
    // 填充条目用的是 11-27（golden.mjs 的 fillerItems 写死这一天）。
    expect(golden).toContain("bj('2026-11-27', `${hh}:${mm}`)")
    const rss = readFileSync(join(root, 'e2e', 'fixtures', 'news', 'katana-e2e.rss'), 'utf8')
    const pub = [...rss.matchAll(/<pubDate>([^<]+)</g)].map((match) =>
      new Date(Date.parse(match[1]) + 8 * 3_600_000).toISOString().slice(0, 10),
    )
    expect(dates.length).toBeGreaterThan(0)
    expect(pub.length).toBeGreaterThan(0)
    for (const date of [...dates, ...pub]) {
      expect(date >= LIBRARY_DAYS.from && date <= LIBRARY_DAYS.to, date).toBe(true)
    }
  })
})

describe('/api/feed 带 source', () => {
  it('同一组参数录下的那一页没截断：按 sourceId 挑出来', () => {
    const entry = deriveEntry(entries, 'GET', '/api/feed', { category: 'finance,财经', limit: '200', source: 'jin10' })
    expect(entry).toBeDefined()
    const items = (entry!.response as { items: { sourceId: string }[] }).items
    expect(items.length).toBeGreaterThan(0)
    expect(items.every((item) => item.sourceId === 'jin10')).toBe(true)
  })
  it('录下的那一页被 limit 截断了：推不出来（不知道后面还有谁）', () => {
    expect(
      deriveEntry(entries, 'GET', '/api/feed', { limit: '5', symbol: '605990.XSHG', source: 'jin10' }),
    ).toBeUndefined()
  })
})

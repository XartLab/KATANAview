// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { deriveEntry, loadNewsTape } from './fake-newsnow.ts'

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
  it('超出录下的区间、别的参数对不上：推不出来', () => {
    expect(
      deriveEntry(entries, 'GET', '/api/feed/days', {
        ...SYMBOL,
        tradeDateFrom: '2026-05-01',
        tradeDateTo: '2026-11-27',
      }),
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

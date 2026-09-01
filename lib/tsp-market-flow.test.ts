import { afterEach, describe, expect, it } from 'vitest'
import {
  parseTspConceptRecords,
  readTspConcepts,
  resetTspConceptCache,
  TSP_CONCEPTS_CACHE_TTL_MS,
  TSP_CONCEPTS_SOURCE,
} from './tsp-market-flow'

const validPayload = [
  { symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒', '消费', '白酒'] },
  { symbol: '000001.SZ', name: '平安银行', concepts: ['银行'] },
]

afterEach(() => resetTspConceptCache())

describe('TSP ths-concepts contract', () => {
  it('keeps valid records and normalizes duplicate concept labels', () => {
    expect(parseTspConceptRecords(validPayload)).toEqual({
      records: [
        { symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒', '消费'] },
        { symbol: '000001.SZ', name: '平安银行', concepts: ['银行'] },
      ],
      dropped: 0,
    })
  })

  it('normalizes TSP Shanghai symbols to the project market suffix', () => {
    expect(parseTspConceptRecords([{ symbol: '600519.SH', name: '贵州茅台', concepts: ['白酒'] }])).toEqual({
      records: [{ symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒'] }],
      dropped: 0,
    })
  })

  it('drops malformed records while retaining valid records', () => {
    const result = parseTspConceptRecords([
      ...validPayload,
      { symbol: '600000', name: '缺少交易所', concepts: ['银行'] },
      { symbol: '601318.SS', name: '空概念', concepts: [] },
      { symbol: 'not-a-symbol', name: '非法代码', concepts: ['测试'] },
      { symbol: '601398.SS', name: '混合概念类型', concepts: ['银行', 42] },
    ])
    expect(result.records).toHaveLength(2)
    expect(result.dropped).toBe(4)
  })

  it('preserves an empty upstream response as empty TSP state', async () => {
    const result = await readTspConcepts(async () => new Response('[]', { status: 200 }), () => 1000)
    expect(result).toMatchObject({ records: [], status: 'empty', fetchedAt: 1000, source: TSP_CONCEPTS_SOURCE })
  })

  it('returns an explanatory error without caching network failures', async () => {
    let calls = 0
    const fetcher = async () => {
      calls += 1
      throw new Error('socket details must not become client data')
    }
    const first = await readTspConcepts(fetcher, () => 1000)
    const second = await readTspConcepts(fetcher, () => 1001)
    expect(first).toMatchObject({ records: [], status: 'error', fetchedAt: null })
    expect(first.error).toContain('socket details')
    expect(second.status).toBe('error')
    expect(calls).toBe(2)
  })

  it('reuses successful responses only within the finite cache window', async () => {
    let calls = 0
    const fetcher = async () => {
      calls += 1
      return new Response(JSON.stringify(validPayload), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    const first = await readTspConcepts(fetcher, () => 1000)
    const cached = await readTspConcepts(fetcher, () => 1000 + TSP_CONCEPTS_CACHE_TTL_MS - 1)
    const refreshed = await readTspConcepts(fetcher, () => 1000 + TSP_CONCEPTS_CACHE_TTL_MS)
    expect(cached.fetchedAt).toBe(first.fetchedAt)
    expect(refreshed.fetchedAt).toBe(1000 + TSP_CONCEPTS_CACHE_TTL_MS)
    expect(calls).toBe(2)
  })
})

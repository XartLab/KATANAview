import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'
import { readTspConcepts } from '@/lib/tsp-market-flow'

vi.mock('@/lib/tsp-market-flow', () => ({
  readTspConcepts: vi.fn(),
}))

const readMock = vi.mocked(readTspConcepts)

beforeEach(() => {
  readMock.mockReset()
})

describe('GET /api/tsp/concepts', () => {
  it('returns the validated TSP envelope without caching it', async () => {
    readMock.mockResolvedValue({
      records: [{ symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒'] }],
      fetchedAt: 1_700_000_000_000,
      source: 'TSP ths-concepts · 低频研究数据',
      status: 'ok',
      dropped: 0,
    })

    const response = await GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ status: 'ok', records: [{ symbol: '600519.SS' }] })
  })

  it('maps upstream errors to a generic 502 response', async () => {
    readMock.mockResolvedValue({
      records: [],
      fetchedAt: null,
      source: 'TSP ths-concepts · 低频研究数据',
      status: 'error',
      dropped: 0,
      error: 'socket details must not become client data',
    })

    const response = await GET()
    const body = await response.json()
    expect(response.status).toBe(502)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body.error).toBe('TSP 概念成分数据暂不可用，请稍后重试')
    expect(JSON.stringify(body)).not.toContain('socket details')
  })
})

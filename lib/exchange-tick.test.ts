// exchange-tick.test.ts —— CERE-328：交易所 tick 客户端缓存 / 解析 / 设置折算，以及 /api/exchange-info 的 exchangeInfo 抽取。
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearExchangeTickCache, fetchExchangeTick, parseExchangeTickPayload, resolveFootprintTick } from './exchange-tick'
import { extractTickInfo } from '@/app/api/exchange-info/route'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

afterEach(() => {
  clearExchangeTickCache()
  vi.restoreAllMocks()
})

describe('extractTickInfo（服务端 exchangeInfo → tickSize/stepSize）', () => {
  const payload = {
    symbols: [
      {
        symbol: 'BTCUSDT',
        filters: [
          { filterType: 'PRICE_FILTER', tickSize: '0.10', minPrice: '556.80' },
          { filterType: 'LOT_SIZE', stepSize: '0.001' },
        ],
      },
    ],
  }
  it('取到 PRICE_FILTER.tickSize 与 LOT_SIZE.stepSize', () => {
    expect(extractTickInfo(payload, 'BTCUSDT')).toEqual({ tickSize: 0.1, stepSize: 0.001 })
  })
  it('symbol 不在列表 / 没有 PRICE_FILTER / tickSize 非法 → null', () => {
    expect(extractTickInfo(payload, 'ETHUSDT')).toBeNull()
    expect(extractTickInfo({ symbols: [{ symbol: 'BTCUSDT', filters: [] }] }, 'BTCUSDT')).toBeNull()
    expect(extractTickInfo({ symbols: [{ symbol: 'BTCUSDT', filters: [{ filterType: 'PRICE_FILTER', tickSize: '0' }] }] }, 'BTCUSDT')).toBeNull()
    expect(extractTickInfo(null, 'BTCUSDT')).toBeNull()
  })
})

describe('fetchExchangeTick（客户端）', () => {
  it('加密符号走 /api/exchange-info，按规范符号缓存，第二次不再请求', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ symbol: 'BTC-USDT', tickSize: 0.1, stepSize: 0.001, source: 'x', fetchedAt: 1 }))
    const a = await fetchExchangeTick('btcusdt', fetchImpl as unknown as typeof fetch)
    const b = await fetchExchangeTick('BTC-USDT', fetchImpl as unknown as typeof fetch)
    expect(a).toMatchObject({ tickSize: 0.1, stepSize: 0.001 })
    expect(b).toBe(a)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toBe('/api/exchange-info?symbol=BTC-USDT')
  })
  it('非加密符号（A 股）不发请求，返回 null；上游 502 / 网络错误也返回 null（回落启发式）', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'x' }, 502))
    expect(await fetchExchangeTick('600519.SS', fetchImpl as unknown as typeof fetch)).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await fetchExchangeTick('ETH-USDT', fetchImpl as unknown as typeof fetch)).toBeNull()
    const boom = vi.fn(async () => {
      throw new Error('offline')
    })
    clearExchangeTickCache()
    expect(await fetchExchangeTick('ETH-USDT', boom as unknown as typeof fetch)).toBeNull()
  })
  it('parseExchangeTickPayload：tickSize 非法 → null；stepSize 非法 → null 字段', () => {
    expect(parseExchangeTickPayload({ tickSize: 'abc' })).toBeNull()
    expect(parseExchangeTickPayload({ tickSize: 10, stepSize: -1, fetchedAt: 5 })).toMatchObject({ tickSize: 10, stepSize: null, fetchedAt: 5 })
  })
})

describe('resolveFootprintTick（设置 Tick → 引擎 baseTick + grouping）', () => {
  it('0 = 自动：baseTick 原样，grouping 0（引擎按行高合并）', () => {
    expect(resolveFootprintTick(0, 0.1)).toEqual({ baseTick: 0.1, grouping: 0 })
  })
  it('手动 10 在 tick 0.1 上 = 100 倍；非整数倍取最近整数倍；小于 baseTick 钳到 1', () => {
    expect(resolveFootprintTick(10, 0.1)).toEqual({ baseTick: 0.1, grouping: 100 })
    expect(resolveFootprintTick(0.25, 0.1)).toEqual({ baseTick: 0.1, grouping: 3 })
    expect(resolveFootprintTick(0.01, 0.1)).toEqual({ baseTick: 0.1, grouping: 1 })
  })
  it('baseTick 非法时兜底 0.01 自动', () => {
    expect(resolveFootprintTick(5, 0)).toEqual({ baseTick: 0.01, grouping: 0 })
  })
})

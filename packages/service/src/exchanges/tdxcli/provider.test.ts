// SPDX-License-Identifier: AGPL-3.0-only
import { hasNativeEngine } from '@katanaview/data-engine'
import { expect, it, vi } from 'vite-plus/test'
import { startFakeAshare } from '../../dev/fake-ashare.ts'
import { ashareAdapter } from '../ashare/index.ts'
import type { ResearchSource } from '../../research/market-data.ts'
import type { OrderSource } from '../../trading/venues.ts'

const clock = { now: () => 0, every: () => () => {} }
const tdxcliUrl = 'http://127.0.0.1:7788'
const bank = {
  market: 'SZ',
  code: '000001',
  name: '平安银行',
  price: '12.06',
  prevClose: '12',
  changePct: 0.5,
  amount: '12060',
  volume: 10,
  ts: 1798243457742,
  bids: [{ price: '12.05', volume: 2 }],
  asks: [{ price: '0', volume: 0 }],
  suspended_hint: false,
}
const index = { ...bank, market: 'SH', name: '上证指数', price: '3333' }
const missing = { code: '920992', market: 'BJ', name: '北交所股票' }
function setup() {
  const paths: string[] = []
  const router = ashareAdapter({
    tdxcliUrl,
    fetch: async (input, init) => {
      expect(init?.redirect).toBe('error')
      const url = new URL(input instanceof Request ? input.url : input)
      paths.push(url.pathname + url.search)
      const schema =
        url.pathname === '/securities'
          ? 'tdx-serve.securities.v1'
          : url.pathname === '/quote'
            ? 'tdx-serve.cached-quote.v2'
            : 'tdx-serve.allquotes.v2'
      return Response.json({ ok: true, schema, items: [index, bank, missing], partial: true, freshness: 'unknown' })
    },
  })
  return { router, source: router.open(clock), paths }
}
it('目录、报价与五档区分同码异市，量从手转成股，空档不补零', async () => {
  const { source, paths } = setup()
  expect((await source.directory!()).instruments.map((i) => i.ref)).toEqual([
    '000001.XSHG',
    '000001.XSHE',
    '920992.BJSE',
  ])
  const ref = '000001.XSHE'
  const quotes = vi.fn()
  const depth = vi.fn()
  const stop = source.subscribeQuotes!([ref], (m) => quotes([...m]))
  const off = source.feed!.subscribeDepth!({ symbol: ref }, depth)
  try {
    await vi.waitFor(() => expect(depth).toHaveBeenCalled())
    expect(quotes).toHaveBeenCalledWith([
      [ref, { last: 12.06, prevClose: 12, changePercent: 0.5, quoteVolume: 12060, quoteTime: bank.ts }],
    ])
    expect(depth).toHaveBeenCalledWith({
      time: bank.ts,
      snapshot: true,
      bids: [{ price: 12.05, amount: 200 }],
      asks: [],
    })
    expect(paths).toEqual(['/securities', '/quote?codes=000001', '/quote?codes=000001'])
  } finally {
    stop()
    off()
  }
})
it('全市场保留缺报并标不完整，按场所筛选；用户显式改回内置时不覆盖', async () => {
  const { router, source } = setup()
  const table = await source.query!('cn.snapshot', {}, new AbortController().signal)
  expect(table.source).toMatchObject({ provider: 'tdxcli', incomplete: expect.any(String) })
  expect(table.rows).toMatchObject([
    { symbol: '000001.XSHE', volume: 1000, last: 12.06 },
    { symbol: '920992.BJSE', last: null },
  ])
  expect((await source.query!('cn.snapshot', { venue: 'BJSE' }, new AbortController().signal)).rows).toEqual(
    table.rows.slice(1),
  )
  const route = (id: string) => router.routing.matrix().find((r) => r.id === id)?.effective
  expect(route('quotes')).toBe('tdxcli')
  expect(route('bars.minute')).toBe('ashare')
  await router.routing.select('quotes', 'ashare')
  expect(route('quotes')).toBe('ashare')
  expect(route('depth5')).toBe('tdxcli')
})
it('TDXCLI 不接受外部地址', () => {
  expect(() => ashareAdapter({ tdxcliUrl: 'http://example.org/' })).toThrow(/TDXCLI/)
})

// 看板的格子（板块、涨跌分布、涨停价、量比、封单）要的字段 TDXCLI 不给：它们读的是内置行情，接上 TDXCLI 不许变数。
it.skipIf(!hasNativeEngine())('看板用到的表不受 TDXCLI 影响：缺的字段不混进来，数跟没接时一样', async () => {
  const now = () => Date.parse('2026-10-22T10:00:00+08:00')
  const fake = await startFakeAshare({ now })
  const asked: string[] = []
  const signal = new AbortController().signal
  const connect = (url?: string) =>
    ashareAdapter({
      endpoints: fake.endpoints,
      now,
      tdxcliUrl: url,
      fetch: async (input, init) => {
        const address = new URL(input instanceof Request ? input.url : input)
        if (address.origin !== tdxcliUrl) return fetch(input, init)
        asked.push(address.pathname)
        const schema = address.pathname === '/securities' ? 'tdx-serve.securities.v1' : 'tdx-serve.allquotes.v2'
        return Response.json({ ok: true, schema, items: [bank, missing], partial: true, freshness: 'unknown' })
      },
    }).open({ now, every: () => () => {} })
  try {
    const plain = connect()
    const tdx = connect(tdxcliUrl)
    expect((await tdx.query!('cn.snapshot', {}, signal)).source.provider).toBe('tdxcli')
    const before = asked.length
    const same = async (dataset: string, params: Record<string, unknown> = {}) => {
      // 两个独立数据源各自限频，串行等待会把相同的限频时间算两遍。
      const [expected, got] = await Promise.all([
        plain.query!(dataset, params, signal),
        tdx.query!(dataset, params, signal),
      ])
      // 假行情里没有快封板的票，那张表是空的。
      if (dataset !== 'cn.nearLimit') expect(expected.rows.length, dataset).toBeGreaterThan(0)
      expect(got, dataset).toEqual(expected)
    }
    await same('cn.boards', { type: 'concept' })
    await same('cn.boards', { type: 'industry' })
    await same('cn.breadth')
    await same('cn.limitUp')
    await same('cn.indices')
    await same('cn.nearLimit')
    expect(asked).toHaveLength(before)
  } finally {
    await fake.close()
  }
})

it('停牌标记带上；委托依据不问 TDXCLI（它的时刻是采集时刻），改问带交易所时刻的公开源', async () => {
  const urls: string[] = []
  const router = ashareAdapter({
    tdxcliUrl,
    fetch: async (input) => {
      const url = input instanceof Request ? input.url : String(input)
      urls.push(url)
      if (!url.startsWith(tdxcliUrl)) throw new Error('offline')
      const items = [{ ...bank, suspended_hint: true }]
      return Response.json({ ok: true, schema: 'tdx-serve.cached-quote.v2', items, partial: false, freshness: 'live' })
    },
  })
  const source = router.open(clock) as OrderSource
  const quotes = vi.fn()
  const stop = source.subscribeQuotes!(['000001.XSHE'], (batch) => quotes(batch.get('000001.XSHE')))
  await vi.waitFor(() => expect(quotes).toHaveBeenCalledWith(expect.objectContaining({ halted: true })))
  stop()
  urls.length = 0
  const orders = vi.fn()
  const off = source.orderQuotes!(['000001.XSHE'], orders)
  await vi.waitFor(() => expect(urls.length).toBeGreaterThan(0))
  off()
  expect(urls.every((url) => !url.startsWith(tdxcliUrl))).toBe(true)
  expect(orders).not.toHaveBeenCalled()
})

it('盯价的订阅：价没变也每轮推，持仓提醒靠它知道行情还在来', async () => {
  const at = Date.parse('2026-09-28T02:00:00Z')
  const router = ashareAdapter({
    tdxcliUrl,
    now: () => at,
    polling: { enabled: () => true, quoteMs: () => 5, onChange: () => () => {} } as never,
    fetch: async (input) => {
      if (!(input instanceof Request ? input.url : String(input)).startsWith(tdxcliUrl)) throw new Error('offline')
      return Response.json({
        ok: true,
        schema: 'tdx-serve.cached-quote.v2',
        items: [bank],
        partial: false,
        freshness: 'live',
      })
    },
  })
  const source = router.open(clock) as ResearchSource
  const pushes = vi.fn()
  const stop = source.watchQuotes!(['000001.XSHE'], pushes)
  try {
    await vi.waitFor(() => expect(pushes.mock.calls.length).toBeGreaterThan(2))
  } finally {
    stop()
  }
})

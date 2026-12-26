// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { ashareAdapter } from '../ashare/index.ts'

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
    expect(quotes).toHaveBeenCalledWith([[ref, { last: 12.06, prevClose: 12, changePercent: 0.5, quoteVolume: 12060 }]])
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

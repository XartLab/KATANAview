// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { archivedTrades, createPriorTradeClient, parsePriorTradeReply } from './trade-prices'

it('只认形状对的回答，没找到的是 price: null', () => {
  expect(
    parsePriorTradeReply({
      results: [
        { instrument: 'A.OKX', at: 5, price: '1.5', time: 4 },
        { instrument: 'B.OKX', at: 5, price: null, time: null },
        { instrument: 3 },
      ],
    }),
  ).toEqual([
    { instrument: 'A.OKX', at: 5, price: '1.5', time: 4 },
    { instrument: 'B.OKX', at: 5, price: null, time: null },
  ])
  expect(parsePriorTradeReply({})).toBeNull()
})

it('连不上服务或服务回错都是 null，不抛', async () => {
  const items = [{ instrument: 'A.OKX', at: 5 }]
  expect(await createPriorTradeClient(async () => null)(items)).toBeNull()
  const endpoint = async () => ({ url: 'http://x', token: 't' }) as never
  expect(await createPriorTradeClient(endpoint, async () => new Response('', { status: 500 }))(items)).toBeNull()
  expect(
    await createPriorTradeClient(endpoint, async () => {
      throw new Error('down')
    })(items),
  ).toBeNull()
  const ok = createPriorTradeClient(endpoint, async () =>
    Response.json({ results: [{ instrument: 'A.OKX', at: 5, price: '2', time: 4 }] }),
  )
  expect(await ok(items)).toEqual([{ instrument: 'A.OKX', at: 5, price: '2', time: 4 }])
})

it('区间存档只提交品种和起止时间，空存档可回退，缺行和超限不当作完整覆盖', async () => {
  const endpoint = async () => ({ url: 'http://x', token: 't' }) as never
  const range = { instrument: '605990.XSHG', start: 100, end: 300 }
  const signal = new AbortController().signal
  const get = (fetcher: (url: string, init?: RequestInit) => Promise<Response>) =>
    archivedTrades(range, signal, endpoint, fetcher)
  const row = { id: '1', time: 200, price: 10, amount: 100, side: 'buy' }
  const reply = { trades: [row], coverage: { from: 100, rest: 'complete', gaps: [] } }
  expect(
    await get(async (url, opts) => {
      expect(url).toBe('http://x/data-status/trades/window')
      expect(opts?.body).toBe(JSON.stringify(range))
      expect(opts?.signal).toBe(signal)
      return Response.json(reply)
    }),
  ).toEqual(reply)
  expect(await get(async () => Response.json(null))).toBeNull()
  expect(await get(async () => new Response('', { status: 413 }))).toBe('limit')
  await expect(get(async () => Response.json({ ...reply, trades: [{ ...row, time: 301 }] }))).rejects.toThrow()
  await expect(get(async () => Response.json({ ...reply, trades: [{ ...row, amount: null }] }))).rejects.toThrow()
  await expect(
    get(async () => Response.json({ ...reply, coverage: { from: 100, rest: 'complete' } })),
  ).rejects.toThrow()
})

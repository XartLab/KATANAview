// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { createPriorTradeClient, parsePriorTradeReply } from './trade-prices'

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

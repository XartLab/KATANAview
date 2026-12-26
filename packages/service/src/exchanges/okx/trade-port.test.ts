// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createOkxTradePort, toTradeRow } from './trade-port.ts'
import type { OkxMeta } from './mapping.ts'
import type { OkxRest } from './rest.ts'
import type { OkxStream } from './stream.ts'
import type { OkxPush, OkxTrade } from './types.ts'

const BTC: OkxMeta = {
  instId: 'BTC-USDT-SWAP',
  ref: 'BTCUSDT-PERP.OKX',
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  ctVal: 0.01,
  inverse: false,
  lotSz: 0.01,
}
const raw = (over: Partial<OkxTrade> = {}): OkxTrade => ({
  instId: 'BTC-USDT-SWAP',
  tradeId: '1200',
  px: '87431.7',
  sz: '3.07',
  side: 'sell',
  ts: '1766700000123',
  ...over,
})

function setup(meta: OkxMeta) {
  let push: (event: OkxPush) => void = () => {}
  let link: (state: 'up' | 'down') => void = () => {}
  const queries: unknown[] = []
  const port = createOkxTradePort({
    rest: {
      historyTrades: async (query: unknown) => (queries.push(query), [raw({ tradeId: '9' }), raw({ tradeId: '8' })]),
    } as unknown as OkxRest,
    stream: {
      subscribe: (_topic, on) => ((push = on), () => {}),
      onLink: (listener) => ((link = listener), () => {}),
    } as Partial<OkxStream> as OkxStream,
    metaFor: async () => meta,
  })
  return { port, queries, push: (event: OkxPush) => push(event), link: (state: 'up' | 'down') => link(state) }
}

describe('OKX 的逐笔存档口', () => {
  it('张数换成基础币的整数；实时一条盖住 count 个号，REST 一笔一个', () => {
    expect(toTradeRow(raw({ count: '3' }), BTC, 4)).toEqual({
      id: 1200,
      count: 3,
      time: 1766700000123,
      price: 87_431_700_000_000,
      size: 307,
      side: 'sell',
    })
    expect(toTradeRow(raw(), BTC, 4)!.count).toBe(1)
  })

  it('字段不全、方向不明的不要', () => {
    for (const bad of [{ px: '' }, { ts: 'x' }, { side: '' }, { tradeId: '' }, { count: '0' }])
      expect(toTradeRow(raw(bad), BTC, 4)).toBeNull()
  })

  it('数量的小数位 = 下单步长 × 面值；反向合约与现货录不了', async () => {
    expect(await setup(BTC).port.describe(BTC.ref)).toEqual({ decimals: 4 })
    expect(await setup({ ...BTC, ctVal: 0.1 }).port.describe(BTC.ref)).toEqual({ decimals: 3 })
    expect(await setup({ ...BTC, ctVal: 1 }).port.describe(BTC.ref)).toEqual({ decimals: 2 })
    expect(await setup({ ...BTC, inverse: true }).port.describe(BTC.ref)).toEqual({
      refused: expect.objectContaining({ id: 'service.okx.tradeNotLinear' }),
    })
    expect(await setup({ ...BTC, product: 'spot' }).port.describe(BTC.ref)).toEqual({
      refused: expect.objectContaining({ id: 'service.okx.tradeNotLinear' }),
    })
  })

  it('价格小数位多于 9 位（PEPE、SATS）：不让录并说明原因；混进来的一笔也不存成近似值', async () => {
    const PEPE = { ...BTC, instId: 'PEPE-USDT-SWAP', ref: 'PEPEUSDT-PERP.OKX', ctVal: 10_000_000, lotSz: 0.1 }
    expect(await setup({ ...PEPE, priceDecimals: 10 }).port.describe(PEPE.ref)).toEqual({
      refused: expect.objectContaining({ id: 'service.okx.tradePriceTooFine' }),
    })
    expect(await setup({ ...PEPE, priceDecimals: 9 }).port.describe(PEPE.ref)).toEqual({ decimals: 0 })
    expect(() => toTradeRow(raw({ px: '0.0000038928' }), PEPE, 0)).toThrow('9 位')
    expect(toTradeRow(raw({ px: '0.0000038920' }), PEPE, 0)!.price).toBe(3892)
  })

  it('实时推来存不准的价格：整批不收，不冒充', async () => {
    const { port, push } = setup(BTC)
    await port.describe(BTC.ref)
    const got: number[] = []
    port.subscribe(BTC.ref, 4, (rows) => got.push(...rows.map((row) => row.id)))
    push({ kind: 'data', data: [raw({ px: '0.0000000001' })] } as OkxPush)
    expect(got).toEqual([])
  })

  it('往回翻按成交号、一页 100，升序交回；连接状态从造好起就跟着', async () => {
    const { port, queries, push, link } = setup(BTC)
    link('up')
    expect(port.linkUp()).toBe(true)
    await port.describe(BTC.ref)
    expect((await port.page(BTC.ref, 4, 10)).map((row) => row.id)).toEqual([8, 9])
    expect(queries).toEqual([{ instId: 'BTC-USDT-SWAP', by: 'id', after: '10', limit: 100 }])
    const got: number[] = []
    port.subscribe(BTC.ref, 4, (rows) => got.push(...rows.map((row) => row.id)))
    push({ kind: 'data', data: [raw({ tradeId: '12' }), raw({ tradeId: '11' })] } as OkxPush)
    expect(got).toEqual([11, 12])
  })
})

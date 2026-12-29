// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createOkxPrivateStream } from '../exchanges/okx/account/stream.ts'
import type { OkxOrderRaw } from '../exchanges/okx/account/types.ts'
import { createOkxTradeRest, type OkxPlaceParams } from '../exchanges/okx/trade/rest.ts'
import { createFakeAccount, FAKE_CREDENTIALS } from './fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from './fake-okx.ts'
import { until } from './okx-rig.ts'

const instId = 'BTC-USDT-SWAP'
let fake: FakeOkx | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
})

async function open() {
  fake = await startFakeOkx()
  const { account, url, wsUrl } = fake
  account.setConfig({ perm: 'read_only,trade' })
  const rest = createOkxTradeRest({ env: 'demo', credentials: FAKE_CREDENTIALS, baseUrl: url })
  const submit = async (patch: Partial<OkxPlaceParams>) => {
    const ack = await rest.submit({
      instId,
      tdMode: 'cross',
      tag: '',
      side: 'buy',
      sz: '1',
      ordType: 'limit',
      ...patch,
    })
    if (ack.kind !== 'ok') throw new Error(ack.message)
    const order = await rest.order({ instId: patch.instId ?? instId, ordId: ack.data.ordId })
    if (order.kind !== 'ok' || !order.data) throw new Error('假场所没有返回这张委托')
    return order.data
  }
  return { account, rest, wsUrl, submit }
}

describe('假 OKX 按品种设对手价（#843）', () => {
  it('买看卖一、卖看买一，最新价单独变化不影响限价；只做 Maker 碰价撤单，普通单按对手价成交', async () => {
    const { account, submit } = await open()
    account.setMatchingQuote(instId, { bid: 99, ask: 101 })
    account.lastPrice = '90'
    expect(await submit({ px: '100', ordType: 'post_only' })).toMatchObject({ state: 'live' })
    expect(await submit({ px: '99', side: 'sell', ordType: 'post_only' })).toMatchObject({
      state: 'canceled',
    })
    account.lastPrice = '110'
    expect(await submit({ px: '100', side: 'sell', ordType: 'post_only' })).toMatchObject({
      state: 'live',
    })
    expect(await submit({ px: '101', ordType: 'post_only' })).toMatchObject({ state: 'canceled' })
    expect(account.allFills()).toHaveLength(0)
    expect(await submit({ px: '102' })).toMatchObject({ state: 'filled', avgPx: '101' })
    expect(await submit({ px: '98', side: 'sell', ordType: 'ioc' })).toMatchObject({
      state: 'filled',
      avgPx: '99',
    })
    expect(await submit({ px: '100', ordType: 'fok' })).toMatchObject({ state: 'canceled' })
    expect(account.allFills().map((fill) => fill.execType)).toEqual(['T', 'T'])
  })

  it('只影响该品种的新限价单，市价单和触发后的条件单不变，清空后恢复按最新价成交', async () => {
    const { account, rest, submit } = await open()
    account.lastPrice = '90'
    account.setMatchingQuote(instId, { bid: 99, ask: 101 })
    expect(await submit({ px: '100' })).toMatchObject({ state: 'live' })
    expect(await submit({ px: '100', instId: 'ETH-USDT-SWAP' })).toMatchObject({
      state: 'filled',
      avgPx: '90',
    })
    expect(await submit({ ordType: 'market' })).toMatchObject({ state: 'filled', avgPx: '90' })
    const ack = await rest.submitAlgo({
      instId,
      tdMode: 'cross',
      tag: '',
      side: 'buy',
      sz: '1',
      ordType: 'trigger',
      algoClOrdId: 'Trigger1',
      triggerPx: '91',
      triggerPxType: 'last',
      orderPx: '100',
    })
    expect(ack.kind).toBe('ok')
    const ordId = account.triggerAlgo('Trigger1')
    expect(await rest.order({ instId, ordId })).toMatchObject({
      kind: 'ok',
      data: { state: 'filled', avgPx: '100' },
    })
    account.setMatchingQuote(instId, null)
    expect(await submit({ px: '100' })).toMatchObject({ state: 'filled', avgPx: '90' })
  })

  for (const side of ['buy', 'sell'] as const) {
    for (const ordType of ['limit', 'post_only'] as const) {
      it(`${side} ${ordType} 实际留簿后，先后两次成交都按提供流动性记`, async () => {
        const { account, submit } = await open()
        account.setMatchingQuote(instId, { bid: 99, ask: 101 })
        const order = await submit({ px: '100', sz: '2', ordType, side })
        expect(order.state).toBe('live')
        expect(account.allFills()).toHaveLength(0)
        // 之后对手价变动，不能拿成交时的盘口倒推此前是否已挂入。
        account.setMatchingQuote(instId, side === 'buy' ? { bid: 98, ask: 100 } : { bid: 100, ask: 102 })
        for (const tradeId of ['F1', 'F2']) {
          const fill = account.fill(order.ordId, { tradeId, px: '100', sz: '1' })
          expect(fill).toMatchObject({ ordId: order.ordId, tradeId, side, execType: 'M' })
        }
      })
    }
  }

  it('旧单、未设盘口的品种和手工同号放单不继承留簿记录，显式错标只覆盖单次成交', async () => {
    const { account, submit } = await open()
    const older = await submit({ px: '100', ordType: 'post_only' })
    account.setMatchingQuote(instId, { bid: 99, ask: 101 })
    const other = await submit({ px: '100', instId: 'ETH-USDT-SWAP' })
    const { ordId } = await submit({ px: '100', sz: '3' })
    const part = { px: '100', sz: '1' }
    expect(account.fill(older.ordId, { ...part, tradeId: 'Old' }).execType).toBe('T')
    expect(account.fill(other.ordId, { ...part, tradeId: 'Other' }).execType).toBe('T')
    expect(account.fill(ordId, { ...part, tradeId: 'Wrong', execType: 'T' }).execType).toBe('T')
    expect(account.fill(ordId, { ...part, tradeId: 'Next' }).execType).toBe('M')
    account.placeOrder({ instId, ordId, px: '100', ordType: 'post_only' })
    expect(account.fill(ordId, { ...part, tradeId: 'Reused' }).execType).toBe('T')
  })

  it('拒绝空品种、非法和交叉盘口，传入对象之后改变也不能覆盖已设的价格', async () => {
    const { account, submit } = await open()
    const quote = { bid: 99, ask: 101 }
    expect(() => account.setMatchingQuote(' ', quote)).toThrow()
    account.setMatchingQuote(instId, quote)
    quote.ask = 150
    for (const [bid, ask] of [
      [100, 100],
      [100, 99],
      [0, 100],
      [NaN, 100],
      [99, Infinity],
    ])
      expect(() => account.setMatchingQuote(instId, { bid, ask })).toThrow()
    expect(await submit({ px: '101' })).toMatchObject({ state: 'filled', avgPx: '101' })
  })
})

describe('假 OKX 重推原始成交帧（#843）', () => {
  it('真实本机私有频道两次收到同一部分成交，后续全部成交不回滚，委托、持仓、成交和写请求都不变', async () => {
    const { account, rest, wsUrl, submit } = await open()
    const stream = createOkxPrivateStream({ env: 'demo', credentials: FAKE_CREDENTIALS, wsUrl })
    const frames: OkxOrderRaw[] = []
    let connected = false
    stream.onLink((state) => {
      connected = state === 'up'
    })
    stream.start((event) => {
      if (event.kind === 'orders') frames.push(...event.data.filter((row) => row.tradeId))
    })
    try {
      await until(() => connected, '私有频道订阅')
      account.setMatchingQuote(instId, { bid: 58990, ask: 59010 })
      const { ordId } = await submit({ px: '59000', sz: '2' })
      account.fill(ordId, {
        tradeId: 'F1',
        px: '59000',
        sz: '1',
        pushFee: '-0.2',
        rest: { fee: '-0.3' },
      })
      account.fill(ordId, { tradeId: 'F2', px: '58999', sz: '1' })
      await until(() => frames.length === 2, '两笔成交')
      expect(frames.map((row) => row.execType)).toEqual(['M', 'M'])
      const read = async () => ({
        order: await rest.order({ instId, ordId }),
        position: account.positionSize(instId),
        fills: structuredClone(account.allFills()),
        writes: structuredClone(account.writes()),
      })
      const before = await read()
      expect(before.order).toMatchObject({ kind: 'ok', data: { state: 'filled', accFillSz: '2' } })
      expect(account.redeliverFill('F1')).toEqual({ tradeId: 'F1', ordId })
      await until(() => frames.length === 3, '同一笔成交重推')
      expect(frames.map((row) => row.tradeId)).toEqual(['F1', 'F2', 'F1'])
      expect(frames[2]).toStrictEqual(frames[0])
      expect(frames[2]).toMatchObject({
        state: 'partially_filled',
        accFillSz: '1',
        fillFee: '-0.2',
        execType: 'M',
      })
      expect(await read()).toStrictEqual(before)
    } finally {
      stream.close()
    }
  })

  it('未推送、未知、重复的成交号不能重推，拒绝也没有副作用', () => {
    const frames: unknown[][] = []
    const { api } = createFakeAccount({ push: (_, data) => frames.push(data) })
    api.placeOrder({ instId, ordId: 'O1', sz: '3' }, { push: false })
    const input = { tradeId: 'D', px: '60000', sz: '1' }
    api.fill('O1', input)
    api.fill('O1', input, { push: false })
    api.fill('O1', { ...input, tradeId: 'U' }, { push: false })
    for (const id of ['D', 'U', 'missing', '']) expect(() => api.redeliverFill(id)).toThrow()
    expect(frames).toHaveLength(1)
    expect(api.allFills()).toHaveLength(3)
  })
})

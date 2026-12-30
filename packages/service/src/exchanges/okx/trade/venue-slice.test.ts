// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { Account, Order } from '@katanaview/ledger'
import type { Venue, VenueUpdate } from '@katanaview/execution/venues'
import type { OkxTradeRest } from './rest.ts'
import { createOkxVenue } from './venue.ts'

const instId = 'BTC-USDT-SWAP'
const instrument = 'BTCUSDT-PERP.OKX'
const ack = { algoId: 'parent', algoClOrdId: 'k1' }
const twap = { kind: 'twap', szLimit: '0.02', pxLimit: '50000', timeInterval: '10', pxVar: '0.001' }
const chase = { kind: 'chase', chaseType: 'distance', chaseVal: '1', maxChaseType: 'ratio', maxChaseVal: '0.1' }
const iceberg = {
  kind: 'smart_iceberg',
  szLimit: '0.02',
  lmtOrderNumber: '3',
  aggressiveness: 'mid',
  triggerParams: [{ triggerAction: 'start', triggerStrategy: 'instant' }],
}

const silent = { watch: () => {}, price: () => null, at: () => null, get: () => null, onPrice: () => () => {} }

function fixture<T extends { kind: string }>(method: T, spot = false) {
  const account = { id: 'a', external: { provider: 'okx', ref: 'okx:1:demo' } } as Account
  const order = {
    id: '1',
    accountId: 'a',
    instrument,
    side: 'sell',
    type: 'limit',
    price: '50000',
    qty: '0.1',
    stopPrice: null,
    parentId: null,
    link: null,
    state: 'working',
    avgPrice: null,
    filledQty: '0',
    endedAt: null,
    reduceOnly: true,
    slice: { method, children: [] },
  } as unknown as Order
  const rest = {
    submitAlgo: vi.fn<OkxTradeRest['submitAlgo']>().mockResolvedValue({ kind: 'ok', data: ack }),
    submit: vi.fn<OkxTradeRest['submit']>().mockResolvedValue({ kind: 'ok', data: { ordId: '2', clOrdId: 'k1' } }),
    amend: vi.fn<OkxTradeRest['amend']>().mockResolvedValue({ kind: 'unknown', message: 'timeout' }),
    amendAlgo: vi.fn<OkxTradeRest['amendAlgo']>(),
    algoOrder: vi.fn<OkxTradeRest['algoOrder']>(),
    cancelAlgo: vi.fn<OkxTradeRest['cancelAlgo']>().mockResolvedValue({ kind: 'ok', data: ack }),
    cancel: vi.fn<OkxTradeRest['cancel']>(),
    order: vi.fn<OkxTradeRest['order']>().mockResolvedValue({ kind: 'unknown', message: 'timeout' }),
  }
  const updates: VenueUpdate[] = []
  let pending = false
  let reconnect: () => void = () => {}
  let tick: (id: string) => void = () => {}
  const venue = createOkxVenue({
    lookup: {
      account: () => account,
      order: () => order,
      clientId: () => 'k1',
      net: () => '0',
      fills: () => [],
      liveOrders: () => [order],
      ordersOf: () => [order],
      legsOf: () => [],
      unverified: () => (pending ? [order] : []),
    },
    metas: () =>
      new Map([
        [
          instrument,
          {
            ref: instrument,
            instId: spot ? 'BTC-USDT' : instId,
            product: spot ? 'spot' : 'perp',
            base: 'BTC',
            quote: 'USDT',
            inverse: false,
            ctVal: spot ? 1 : 0.01,
            lotSz: spot ? 0.001 : 1,
          },
        ],
      ]),
    session: () => ({ uid: '1', env: 'demo', permissions: ['trade'], rest }),
    watch: (fn) => {
      reconnect = fn
      return () => {}
    },
    prices: {
      live: { mark: silent, quotes: silent },
      demo: {
        mark: silent,
        quotes: {
          ...silent,
          onPrice: (fn) => {
            tick = fn
            return () => {}
          },
        },
      },
    },
  })
  venue.onUpdate((update) => {
    updates.push(update)
    if (update.unverified) pending = true
    if (update.settled) pending = false
  })
  const submit = (extra = {}) =>
    venue.submit({ ...order, ...extra } as unknown as Parameters<Venue['submit']>[0], account)
  const amend = () => venue.amend('1', { price: '49999' } as Parameters<Venue['amend']>[1])
  return {
    venue,
    submit,
    amend,
    rest,
    order,
    updates,
    reconnect,
    tick: (id: string) => tick(id),
    mark: () => {
      pending = true
    },
  }
}

it('对账已确认算法号但子单成交未齐时，仍交回算法号并保留待核实', async () => {
  const { mark, rest, updates } = fixture(iceberg)
  mark()
  rest.algoOrder.mockResolvedValue({ kind: 'ok', data: { ...ack, instId, state: 'effective', actualSz: '3' } })
  await vi.waitFor(() => expect(updates).toHaveLength(1))
  expect(updates[0]).toMatchObject({ unverified: ['1'], orders: [{ exchangeOrderId: 'parent', filledQty: '0' }] })
})

it('启动时已有多个子单，按父单号恢复，实际下单量不能当成交量', async () => {
  const { mark, rest, updates } = fixture(twap)
  mark()
  rest.algoOrder.mockResolvedValue({
    kind: 'ok',
    data: {
      ...ack,
      instId,
      state: 'partially_effective',
      ordIdList: ['first', 'second'],
      actualSz: '3',
      actualPx: '49990',
    },
  })
  await vi.waitFor(() => expect(updates).toHaveLength(1))
  expect(updates[0]?.orders).toMatchObject([
    { orderId: '1', exchangeOrderId: 'parent', state: 'working', filledQty: '0', avgPrice: null, endedAt: null },
  ])
  expect(rest.order).not.toHaveBeenCalled()
  expect(rest.submitAlgo).not.toHaveBeenCalled()
})

afterEach(() => void vi.useRealTimers())

describe('OKX 原生算法父单', () => {
  it.each([twap, iceberg, chase])('$kind 只发一次，参数和数量按交易所口径，保存算法号且禁止改单', async (method) => {
    const { submit, amend, rest, updates } = fixture(method)
    expect(submit().ok).toBe(true)
    await vi.waitFor(() => expect(updates).toHaveLength(1))
    const { kind, ...fields } = method
    expect(rest.submitAlgo).toHaveBeenCalledTimes(1)
    expect(rest.submitAlgo.mock.calls[0]?.[0]).toEqual({
      ...fields,
      ...('szLimit' in method ? { szLimit: '2' } : {}),
      ordType: kind,
      instId,
      side: 'sell',
      algoClOrdId: 'k1',
      tag: expect.any(String),
      tdMode: 'cross',
      sz: '10',
      reduceOnly: true,
    })
    expect(updates[0]?.orders[0]?.exchangeOrderId).toBe('parent')
    expect(amend().ok).toBe(false)
    expect(rest.amend).not.toHaveBeenCalled()
    expect(rest.amendAlgo).not.toHaveBeenCalled()
    expect(rest.submit).not.toHaveBeenCalled()
  })

  it('双向持仓保留平多方向；现货拒绝追单，子单超过总量或不合步长时不发', () => {
    const hedge = fixture(chase)
    hedge.submit({ posSide: 'long', marginMode: 'isolated' })
    expect(hedge.rest.submitAlgo.mock.calls[0]?.[0]).toMatchObject({ posSide: 'long', tdMode: 'isolated' })
    expect(hedge.rest.submitAlgo.mock.calls[0]?.[0]).not.toHaveProperty('reduceOnly')
    for (const rig of [
      fixture(chase, true),
      fixture({ ...twap, szLimit: '0.11' }),
      fixture({ ...twap, szLimit: '0.005' }),
    ]) {
      expect(rig.submit().ok).toBe(false)
      expect(rig.rest.submitAlgo).not.toHaveBeenCalled()
      expect(rig.rest.submit).not.toHaveBeenCalled()
    }
  })

  it('启动查客户端号，空、未知、拒绝后重连只查不发，明确回报才结清待核实', async () => {
    const { mark, reconnect, rest, updates } = fixture(twap)
    mark()
    rest.algoOrder
      .mockResolvedValueOnce({ kind: 'ok', data: null })
      .mockResolvedValueOnce({ kind: 'ok', data: { ...ack, instId, state: 'unexpected' } })
      .mockResolvedValueOnce({ kind: 'rejected', code: '1', message: 'error' })
      .mockResolvedValueOnce({ kind: 'ok', data: { ...ack, instId, state: 'live' } })
    await vi.waitFor(() => expect(updates).toHaveLength(1))
    for (let i = 2; i <= 4; i++) {
      expect(updates.at(-1)).toMatchObject({ unverified: ['1'], orders: [] })
      reconnect()
      await vi.waitFor(() => expect(updates).toHaveLength(i))
    }
    expect(rest.algoOrder).toHaveBeenCalledWith({ algoClOrdId: 'k1' })
    expect(updates.at(-1)).toMatchObject({ orders: [{ exchangeOrderId: 'parent', state: 'working' }], settled: ['1'] })
    expect(rest.order).not.toHaveBeenCalled()
    expect(rest.submitAlgo).not.toHaveBeenCalled()
  })

  // 收单时限 60 秒（venue.ts 的 LANDS_MS）；3 秒问一次
  describe.each([twap, { kind: 'pullback' }])('$kind 下单没有回话、交易所一直说没有', (method) => {
    const lost = async (known: boolean) => {
      vi.useFakeTimers()
      const rig = fixture(method)
      rig.rest.submitAlgo.mockResolvedValue({ kind: 'unknown', message: 'timeout' })
      rig.rest.submit.mockResolvedValue({ kind: 'unknown', message: 'timeout' })
      rig.rest.algoOrder.mockResolvedValue({ kind: 'ok', data: null })
      rig.rest.order.mockResolvedValue({ kind: 'ok', data: null })
      rig.submit()
      if (known) rig.order.exchangeOrderId = 'parent'
      const settled = () => rig.updates.filter((update) => update.settled)
      await vi.advanceTimersByTimeAsync(59_000)
      expect(settled()).toEqual([])
      await vi.advanceTimersByTimeAsync(10_000)
      return { ...rig, settled }
    }

    it('过了收单时限才记未送达，不重发', async () => {
      const { venue, rest, settled } = await lost(false)
      expect(settled()).toMatchObject([{ orders: [{ orderId: '1', state: 'rejected' }], settled: ['1'] }])
      expect(rest.submitAlgo.mock.calls.length + rest.submit.mock.calls.length).toBe(1)
      venue.dispose()
    })

    it('已经有过委托号的，过了时限也一直留着待核实', async () => {
      const { venue, settled } = await lost(true)
      expect(settled()).toEqual([])
      venue.dispose()
    })
  })

  it('下单受理了却没给算法号：过一会儿自己去查，补上算法号', async () => {
    vi.useFakeTimers()
    const { venue, submit, rest, updates } = fixture(twap)
    rest.submitAlgo.mockResolvedValue({ kind: 'ok', data: { ...ack, algoId: '' } })
    rest.algoOrder.mockResolvedValue({ kind: 'ok', data: { ...ack, instId, state: 'live' } })
    submit()
    await vi.advanceTimersByTimeAsync(4_000)
    expect(updates.at(-1)).toMatchObject({ orders: [{ exchangeOrderId: 'parent' }], settled: ['1'] })
    venue.dispose()
  })

  it('受理了却没给算法号、又一直查不到：过了时限也留着待核实，重启后也一样', async () => {
    vi.useFakeTimers()
    const first = fixture(twap)
    first.rest.submitAlgo.mockResolvedValue({ kind: 'ok', data: { ...ack, algoId: '' } })
    first.rest.algoOrder.mockResolvedValue({ kind: 'ok', data: null })
    first.submit()
    await vi.advanceTimersByTimeAsync(0)
    const slice = first.updates[0]?.orders[0]?.slice
    expect(first.updates[0]).toMatchObject({ unverified: ['1'], orders: [{ state: 'working', filledQty: '0' }] })
    first.venue.dispose()

    // 重启：台账里存着的就是写回去的那份
    const next = fixture(twap)
    next.order.slice = structuredClone(slice!)
    next.rest.algoOrder.mockResolvedValue({ kind: 'ok', data: null })
    next.mark()
    next.reconnect()
    await vi.advanceTimersByTimeAsync(70_000)
    expect(next.rest.algoOrder.mock.calls.length).toBeGreaterThan(20)
    expect(next.updates.filter((update) => update.settled)).toEqual([])
    next.venue.dispose()
  })

  it('撤单受理后等父单明确撤销，不撤第一张子单', async () => {
    vi.useFakeTimers()
    const { order, venue, rest, updates } = fixture(iceberg)
    order.exchangeOrderId = 'parent'
    const data = { ...ack, instId, ordIdList: ['child'] }
    rest.algoOrder
      .mockResolvedValueOnce({ kind: 'ok', data: { ...data, state: 'partially_effective' } })
      .mockResolvedValueOnce({ kind: 'ok', data: { ...data, state: 'canceled', actualSz: '2', actualPx: '49999' } })
    venue.cancel('1')
    venue.cancel('1')
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toEqual([])
    await vi.runAllTimersAsync()
    expect(rest.cancelAlgo).toHaveBeenCalledTimes(1)
    expect(rest.cancelAlgo).toHaveBeenCalledWith({ instId, algoId: 'parent' })
    expect(rest.algoOrder).toHaveBeenCalledWith({ algoId: 'parent' })
    expect(rest.cancel).not.toHaveBeenCalled()
    expect(updates).toMatchObject([{ orders: [{ state: 'canceled', filledQty: '0' }], cancelConfirmed: ['1'] }])
  })

  it('撤后查不到时保留待核实', async () => {
    vi.useFakeTimers()
    const { venue, rest, updates } = fixture(twap)
    rest.algoOrder.mockResolvedValue({ kind: 'ok', data: null })
    venue.cancel('1')
    await vi.runAllTimersAsync()
    expect(updates).toMatchObject([{ orders: [], unverified: ['1'] }])
    expect(updates[0]?.cancelConfirmed).toBeUndefined()
  })

  it.each(['pullback', 'close_chase'])('%s 走限价，报价传品种，改单在途和未核实时不再改', async (kind) => {
    const { venue, tick, submit, amend, rest } = fixture({ kind })
    const listener = vi.fn()
    venue.onPrice?.(listener)
    tick(instId)
    expect(listener).toHaveBeenCalledWith(instrument, expect.objectContaining({ mark: null }), expect.any(Function))
    submit()
    expect(rest.submit).toHaveBeenCalledWith(
      expect.objectContaining({ ordType: 'limit', px: '50000', reduceOnly: true }),
    )
    expect(rest.submitAlgo).not.toHaveBeenCalled()
    expect(amend().ok).toBe(true)
    expect(amend().ok).toBe(false)
    await Promise.resolve()
    expect(amend().ok).toBe(false)
    expect(rest.amend).toHaveBeenCalledTimes(1)
  })
})

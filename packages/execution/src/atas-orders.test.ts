// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort, type InstrumentInput, type Ledger, type Order } from '@katanaview/ledger'
import { T0, why } from '@katanaview/ledger/testing'
import { createGateway, type ExecutionGateway } from './gateway.ts'
import { createFakeReplayPort, rawPrint } from './test-port.ts'
import type { GatewayResult, OrderRequest } from './types.ts'

const PERP = 'PERP@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
const DAY_MS = 24 * 3600_000
const START = T0 + 1000

async function setupReplay(bars = false) {
  let counter = 0
  const port = createMemoryPort()
  const ledger = createLedger({
    open: () => Promise.resolve(port),
    now: () => T0 + 10 * DAY_MS,
    newId: () => `l${++counter}`,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
  }
  const fake = createFakeReplayPort()
  let ids = 0
  const gateway: ExecutionGateway = createGateway({
    ledger,
    storage,
    replay: fake.port,
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++ids}`,
  })
  fake.barsOnly(PERP, bars)
  fake.start(1, START)
  const opened = gateway.openReplayAccount({ name: 'ATAS-Replay', currency: 'USDT', instrument: PERP })
  if (!opened.ok || !opened.id) throw new Error(why(opened))
  return { ledger, gateway, fake, account: opened.id }
}

/** 下单成功时台账里的委托号；没下成直接让测试失败。 */
function idOf(result: GatewayResult): string {
  if (!result.ok || !result.id) throw new Error(why(result))
  return result.id
}

const ordersOf = (ledger: Ledger, account: string): Order[] => ledger.query({ kind: 'orders', account }) as Order[]

const req = (account: string, patch: Partial<OrderRequest>): OrderRequest => ({
  account,
  instrument: PERP,
  side: 'buy',
  type: 'limit',
  qty: '1',
  price: '100',
  ...patch,
})

describe('ATAS #843 execution semantics', () => {
  it('TIF DAY fills same UTC day, expires across UTC day boundary, and rejects market orders', async () => {
    const { ledger, gateway, fake, account } = await setupReplay()
    expect(gateway.place(req(account, { type: 'market', price: null, tif: 'DAY' }), 'ui')).toMatchObject({
      ok: false,
      code: 'invalid',
    })

    const dayOrder = gateway.place(req(account, { side: 'buy', type: 'limit', price: '95', tif: 'DAY' }), 'ui')
    const gtcOrder = gateway.place(req(account, { side: 'buy', type: 'limit', price: '95', tif: 'GTC' }), 'ui')
    expect(dayOrder.ok).toBe(true)
    expect(gtcOrder.ok).toBe(true)

    // Same-day non-crossing print leaves both working
    fake.feed(PERP, [rawPrint(START + 60_000, 100, 5)])
    expect(ordersOf(ledger, account).find((o) => o.id === idOf(dayOrder))?.state).toBe('working')

    // Next UTC day print crosses 95: DAY expires before matching; GTC fills
    const nextDay = START + DAY_MS + 60_000
    fake.feed(PERP, [rawPrint(nextDay, 94, 5)])
    const finalDay = ordersOf(ledger, account).find((o) => o.id === idOf(dayOrder))
    const finalGtc = ordersOf(ledger, account).find((o) => o.id === idOf(gtcOrder))
    expect(finalDay?.state).toBe('expired')
    expect(finalGtc?.state).toBe('filled')
  })

  it('arbitrary ocoGroupId cancels live peer orders when any group member fills', async () => {
    const { ledger, gateway, fake, account } = await setupReplay()
    expect(gateway.place(req(account, { ocoGroupId: '   ' }), 'ui')).toMatchObject({
      ok: false,
      code: 'invalid',
    })

    const pullback = gateway.place(
      req(account, { side: 'buy', type: 'limit', price: '90', ocoGroupId: 'entry-oco-1' }),
      'ui',
    )
    const breakout = gateway.place(
      req(account, { side: 'buy', type: 'stop', price: null, stopPrice: '110', ocoGroupId: 'entry-oco-1' }),
      'ui',
    )
    expect(pullback.ok).toBe(true)
    expect(breakout.ok).toBe(true)

    fake.feed(PERP, [rawPrint(START + 1000, 100, 2), rawPrint(START + 2000, 112, 2)])
    const rows = ordersOf(ledger, account)
    expect(rows.find((o) => o.id === idOf(breakout))?.state).toBe('filled')
    expect(rows.find((o) => o.id === idOf(pullback))?.state).toBe('canceled')
    expect(rows.find((o) => o.id === idOf(pullback))?.ocoGroupId).toBe('entry-oco-1')
  })

  it('closeOnTrigger caps fill to net position and cancels competing resting orders on trigger', async () => {
    const { ledger, gateway, fake, account } = await setupReplay()
    expect(gateway.place(req(account, { type: 'market', price: null, closeOnTrigger: true }), 'ui')).toMatchObject({
      ok: false,
      code: 'invalid',
    })

    // Open long 2 @ 100
    const open = gateway.place(req(account, { side: 'buy', type: 'market', price: null, qty: '2' }), 'ui')
    expect(open.ok).toBe(true)
    fake.feed(PERP, [rawPrint(START + 1000, 100, 10)])

    // Competing resting entry order + closeOnTrigger stop sell of qty 5 (exceeds held 2)
    const competing = gateway.place(req(account, { side: 'buy', type: 'limit', price: '80', qty: '1' }), 'ui')
    const cot = gateway.place(
      req(account, {
        side: 'sell',
        type: 'stop',
        price: null,
        stopPrice: '95',
        qty: '5',
        closeOnTrigger: true,
      }),
      'ui',
    )
    expect(competing.ok).toBe(true)
    expect(cot.ok).toBe(true)

    fake.feed(PERP, [rawPrint(START + 2000, 94, 10)])
    const rows = ordersOf(ledger, account)
    const filledCot = rows.find((o) => o.id === idOf(cot))
    expect(filledCot?.state).toBe('filled')
    expect(filledCot?.filledQty).toBe('2')
    expect(filledCot?.closeOnTrigger).toBe(true)
    expect(rows.find((o) => o.id === idOf(competing))?.state).toBe('canceled')
  })

  it('close with autoCancel: false preserves resting limit orders while default cancels them', async () => {
    const { ledger, gateway, fake, account } = await setupReplay()
    gateway.place(req(account, { side: 'buy', type: 'market', price: null, qty: '1' }), 'ui')
    fake.feed(PERP, [rawPrint(START + 1000, 100, 5)])

    const resting = gateway.place(req(account, { side: 'buy', type: 'limit', price: '80', qty: '1' }), 'ui')
    expect(resting.ok).toBe(true)

    const closedKeep = gateway.close(account, PERP, 'ui', undefined, { autoCancel: false })
    expect(closedKeep.ok).toBe(true)
    fake.feed(PERP, [rawPrint(START + 2000, 100, 5)])
    expect(ordersOf(ledger, account).find((o) => o.id === idOf(resting))?.state).toBe('working')

    // Re-open and close with default autoCancel (true)
    gateway.place(req(account, { side: 'buy', type: 'market', price: null, qty: '1' }), 'ui')
    fake.feed(PERP, [rawPrint(START + 3000, 100, 5)])
    const closedDefault = gateway.close(account, PERP, 'ui')
    expect(closedDefault.ok).toBe(true)
    expect(ordersOf(ledger, account).find((o) => o.id === idOf(resting))?.state).toBe('canceled')
  })

  it('setProtection persists watchMode and maps mark watchMode to mark triggerPxType', async () => {
    const { ledger, gateway, fake, account } = await setupReplay()
    gateway.place(req(account, { side: 'buy', type: 'market', price: null, qty: '1' }), 'ui')
    fake.feed(PERP, [rawPrint(START + 1000, 100, 5)])

    const res = gateway.setProtection(account, PERP, { takeProfit: '120', stopLoss: '90', watchMode: 'mark' }, 'ui')
    expect(res.ok).toBe(true)
    const exits = ordersOf(ledger, account).filter((o) => o.exit?.protection === true)
    expect(exits.length).toBe(2)
    for (const leg of exits) {
      expect(leg.exit?.watchMode).toBe('mark')
      expect(leg.triggerPxType).toBe('mark')
    }
  })
})

it('永续回放先让 DAY 单跨日过期，再撮合下一天的 K 线', async () => {
  const { ledger, gateway, fake, account } = await setupReplay(true)
  const id = idOf(gateway.place(req(account, { price: '95', tif: 'DAY' }), 'ui'))
  const time = START + DAY_MS
  fake.feedBars(PERP, [{ time, end: time + 60000, open: 90, high: 96, low: 85, close: 91, volume: 10 }])
  expect(ordersOf(ledger, account).find((o) => o.id === id)).toMatchObject({ state: 'expired', filledQty: '0' })
})

it('同一笔逐笔行情同时越过两张永续 OCO 委托，只成交排在前面的那张', async () => {
  const { ledger, gateway, fake, account } = await setupReplay()
  for (const price of ['95', '94']) idOf(gateway.place(req(account, { price, ocoGroupId: 'pair' }), 'ui'))
  fake.feed(PERP, [rawPrint(START + 1000, 90, 10)])
  expect(ordersOf(ledger, account).map((o) => [o.price, o.state])).toEqual([
    ['95', 'filled'],
    ['94', 'canceled'],
  ])
})

it('跨日重开回放时，DAY 单仍可成交在退出当日尚未播放的行情里', async () => {
  const { ledger, gateway, fake, account } = await setupReplay()
  const id = idOf(gateway.place(req(account, { price: '95', tif: 'DAY' }), 'ui'))
  fake.stop()
  fake.start(2, START + DAY_MS)
  expect(gateway.resumeReplayAccount(account)).toMatchObject({ ok: true })
  fake.feed(PERP, [rawPrint(START + 1000, 90, 2), rawPrint(START + DAY_MS, 89, 2)])
  expect(ordersOf(ledger, account).find((o) => o.id === id)).toMatchObject({ state: 'filled', endedAt: START + 1000 })
})

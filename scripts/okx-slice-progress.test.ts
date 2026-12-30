// SPDX-License-Identifier: AGPL-3.0-only
// 拆单的回报从头走到界面：OKX 原始 JSON → 账户映射 → 台账 → 委托表的母子单进度。格式照 OKX v5 的 orders 与 fills 频道。
import { expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort, type Intent, type Order, type Trade } from '@katanaview/ledger'
import { clientOrderIdOf, createGateway } from '../packages/execution/src/index.ts'
import { createFakeReplayPort } from '../packages/execution/src/test-port.ts'
import type { OkxMeta } from '../packages/service/src/exchanges/okx/mapping.ts'
import { toFill, toOrder } from '../packages/service/src/exchanges/okx/account/mapping.ts'
import { reportedFill, reportedOrder } from '../packages/service/src/exchanges/okx/account/ledger-sink.ts'
import type { OkxFillRaw, OkxOrderRaw } from '../packages/service/src/exchanges/okx/account/types.ts'
import { buildOrderProgress } from '../src/panels/ledger-tables/order-progress'

const REF = 'BTCUSDT-PERP.OKX'
const T = Date.UTC(2026, 11, 29, 12)
const IDENTITY = { provider: 'okx', ref: 'okx:1:demo', env: 'demo', name: 'OKX', currency: 'USDT' } as const
const META = {
  instId: 'BTC-USDT-SWAP',
  ref: REF,
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  ctVal: 0.01,
  inverse: false,
}
const SPEC = {
  ref: REF,
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0',
} as const
const metas = new Map([[REF, META as OkxMeta]])

async function setup() {
  let counter = 0
  const newId = () => `x${++counter}`
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => T + 9000, newId })
  await ledger.ready
  const gateway = createGateway({
    ledger,
    storage: { getItem: () => null, setItem: () => {} },
    replay: createFakeReplayPort().port,
    specFor: () => SPEC,
    wallNow: () => T + 9000,
    riskPollMs: 0,
    newId,
  })
  const empty = { positions: [], balances: null, orders: [], fills: [], unsized: [], fillsThrough: T }
  gateway.reports.snapshot(IDENTITY, empty as never)
  const account = (ledger.queryAll({ kind: 'accounts' }) as { id: string }[])[0]!.id
  const write = ledger.claimAdapter('test')
  const done = (result: { ok: boolean }) => expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
  done(write({ type: 'instrument.upsert', spec: SPEC }))
  const method = { kind: 'twap', szLimit: '0.02', pxLimit: '60100', timeInterval: '5', pxSpread: '0' } as const
  done(
    write({
      type: 'order.add',
      account,
      orders: [
        {
          instrument: REF,
          side: 'buy',
          type: 'limit',
          price: '60100',
          qty: '0.05',
          state: 'working',
          createdAt: T,
          slice: { method },
        },
      ],
    } as never),
  )
  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  const trades = () => ledger.queryAll({ kind: 'trades' }) as Trade[]
  const parent = orders()[0]!
  const row = (ordId: string, sz: string, accFillSz: string, avgPx: string, state: string): OkxOrderRaw =>
    ({
      instType: 'SWAP',
      instId: META.instId,
      ordId,
      clOrdId: '',
      algoId: '777',
      algoClOrdId: clientOrderIdOf(parent.id),
      side: 'buy',
      posSide: 'net',
      ordType: 'limit',
      px: avgPx || '60000',
      sz,
      accFillSz,
      avgPx,
      state,
      reduceOnly: 'false',
      cTime: String(T + Number(ordId)),
      uTime: String(T + 5),
      tag: '',
    }) as unknown as OkxOrderRaw
  const print = (ordId: string, tradeId: string, fillSz: string, fillPx: string): OkxFillRaw =>
    ({
      instType: 'SWAP',
      instId: META.instId,
      ordId,
      tradeId,
      clOrdId: '',
      side: 'buy',
      posSide: 'net',
      fillSz,
      fillPx,
      execType: 'M',
      fee: '-0.01',
      feeCcy: 'USDT',
      ts: String(T + 2),
    }) as unknown as OkxFillRaw
  const push = (rows: OkxOrderRaw[], prints: OkxFillRaw[]) =>
    gateway.reports.update(IDENTITY, {
      ...empty,
      orders: rows.map((raw) => reportedOrder(toOrder(raw)!, metas)!),
      fills: prints.map((raw) => reportedFill(toFill(raw)!, metas)!),
    } as never)
  const intent = {
    id: 'i',
    accountId: account,
    instrument: REF,
    deletedAt: null,
    arrival: { bid: '59990', ask: '60010', last: null, time: T, source: 'mid' },
  }
  const progress = () =>
    buildOrderProgress(
      orders().map((order) => (order.id === parent.id ? { ...order, intentId: 'i' } : order)),
      trades(),
      new Map([['i', intent as unknown as Intent]]),
      new Map(),
    )
  return { ledger, gateway, account, parent, orders, trades, row, print, push, progress }
}

it('TWAP：两张子单先后成交，父单的已成、均价、余量和到达价滑点都对得上，不报冲突', async () => {
  const { ledger, account, parent, orders, trades, row, print, push, progress } = await setup()
  push([row('1', '2', '2', '60000', 'filled')], [print('1', 'a', '2', '60000')])
  expect(progress().get(parent.id)).toMatchObject({
    scope: 'parent',
    reason: null,
    targetQty: '0.05',
    filledQty: '0.02',
    remainingQty: '0.03',
    avgPrice: '60000',
    progress: 0.4,
  })
  // 第二张部分成交；第一张的回报和成交重复推一遍
  push(
    [row('1', '2', '2', '60000', 'filled'), row('2', '2', '1', '60060', 'partially_filled')],
    [print('1', 'a', '2', '60000'), print('2', 'b', '1', '60060')],
  )
  const root = progress().get(parent.id)!
  expect(root).toMatchObject({
    scope: 'parent',
    reason: null,
    filledQty: '0.03',
    remainingQty: '0.02',
    avgPrice: '60020',
  })
  expect(root.children.map((child) => [child.scope, child.filledQty])).toEqual([
    ['child', '0.02'],
    ['child', '0.01'],
  ])
  expect(root.slippage.slippage.computable).toBe(true)
  expect(trades()).toHaveLength(2)
  expect(orders()).toHaveLength(3)
  expect(ledger.derive().positions(account)).toMatchObject([{ instrument: REF, qty: '0.03' }])
})

it('子单不能单独撤，网关只认父单', async () => {
  const { gateway, orders, parent, row, push } = await setup()
  push([row('1', '2', '0', '', 'live')], [])
  const child = orders().find((order) => order.parentId === parent.id)!
  expect(child).toMatchObject({ state: 'working', qty: '0.02' })
  expect(gateway.cancel(child.id, 'ui')).toMatchObject({ ok: false, code: 'unknown' })
})

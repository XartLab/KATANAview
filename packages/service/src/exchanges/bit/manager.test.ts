// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import type { QuoteContext, TradeContext } from 'longbridge'
import { composeConnectionAdmin } from '../../connections-compose.ts'
import { createManualClock } from '../../dev/manual-clock.ts'
import { createMemoryVault } from '../../dev/memory-vault.ts'
import { simAdapter } from '../../dev/sim-source.ts'
import { createScope } from '../../sources.ts'
import { createTrading } from '../../trading/ops.ts'
import { createBitManager } from './manager.ts'
import { readSecurities } from './securities.ts'
import type { BitSnapshot } from './ledger.ts'

const request = {
  provider: 'bit',
  env: 'live',
  bitApi: 'securities',
  symbols: 'AAPL.BIT,BRK.B.US',
  apiKey: 'test-app',
  apiSecret: 'test-secret',
  passphrase: 'test-access',
}
const data: BitSnapshot = {
  at: Date.UTC(2026, 11, 21),
  cash: '300',
  available: '280',
  equityUsd: '450',
  positions: [{ symbol: 'AAPL.US', qty: '2', available: '1', avgPrice: null }],
  orders: [
    {
      id: '345',
      symbol: 'MSFT.US',
      side: 'sell',
      qty: '4',
      filledQty: '2',
      state: 'partial',
      type: 'limit',
      price: '450',
      avgPrice: '450',
    },
  ],
}

describe('BIT 验证与账户通道', () => {
  it('拒绝混用、异常代码和无效快照；不存错密钥，不把上游异常回显', async () => {
    const vault = createMemoryVault()
    const openSession = vi.fn(async () => ({
      read: async () => {
        throw new Error(request.apiSecret)
      },
    }))
    const manager = createBitManager({ vault, openSession })
    for (const extra of [
      { bitApi: 'uta' },
      { env: 'demo' },
      { symbols: 'A..B' },
      { symbols: '123' },
      { passphrase: '' },
    ]) {
      expect((await manager.admin.validate({ ...request, ...extra })).status).toBe(400)
    }
    expect(openSession).not.toHaveBeenCalled()
    const denied = await manager.admin.put('bx', request)
    expect(denied.status).toBe(422)
    expect(JSON.stringify(denied)).not.toContain(request.apiSecret)
    expect(vault.names()).toEqual([])
    const bad = createBitManager({ vault, openSession: async () => ({ read: async () => ({ ...data, cash: 'NaN' }) }) })
    expect((await bad.admin.put('bx', request)).status).toBe(422)
  })

  it('从表单协议经网关写入内存 SQLite，按密钥隔离。断开标旧，不产生台账成交', async () => {
    const scope = createScope([simAdapter()], createManualClock(data.at), (s) =>
      createTrading({ scope: s, path: ':memory:', replayVenues: ['sim'], testing: true }),
    )
    const trading = scope.trading!
    const controller = new AbortController()
    const accounts = new Map<string, Account>()
    const other = new Set<string>()
    const quote = {} as QuoteContext
    const manager = createBitManager({
      vault: createMemoryVault(),
      openSession: async (record) => ({
        ...(record.bitApi === 'securities' ? { quote } : {}),
        read: async () => (record.bitApi === 'securities' ? data : { ...data, cash: '900', positions: [], orders: [] }),
      }),
    })
    const admin = composeConnectionAdmin({ bit: manager.admin })
    try {
      await trading.ready
      manager.attachLedger(trading.reports)
      trading.host.stream('ledger.watch', {}, {
        role: 'ui',
        signal: controller.signal,
        data: (body: unknown) => {
          for (const item of body as LedgerWatchItem[]) {
            if (item.type === 'reset') accounts.clear()
            if (item.type !== 'record') continue
            if (item.kind === 'orders' || item.kind === 'trades') other.add(item.kind)
            const account = item.record as Account
            if (item.kind === 'accounts' && account.external?.provider === 'bit') accounts.set(account.id, account)
          }
        },
        fail: () => {},
      } as never)
      expect((await admin.validate(request)).body).toMatchObject({ ok: true })
      expect(manager.connections()).toEqual([])
      expect((await admin.put('bx', request)).status).toBe(200)
      expect(manager.configured()).toBe(false)
      expect(accounts.size).toBe(0)
      expect(admin.connect('bx').status).toBe(200)
      await vi.waitFor(() => expect(accounts.size).toBe(1))
      const first = [...accounts.keys()][0]!
      expect(accounts.get(first)).toMatchObject({
        source: 'live',
        currency: 'USD',
        venue: {
          link: 'connected',
          bit: {
            cash: '300',
            positions: [{ symbol: 'AAPL.BIT', qty: '2' }],
            orders: [{ symbol: 'MSFT.BIT', state: 'partial' }],
          },
        },
      })
      expect((await manager.get()).symbols).toEqual(['AAPL.US', 'BRK.B.US', 'MSFT.US'])
      expect(admin.get('bx')).toMatchObject({ link: 'live', connected: true, active: true })
      const publicRow = admin.get('bx') as { uid: string }
      expect(accounts.get(first)?.external?.ref).toBe('bit:' + publicRow.uid + ':live')
      const serialized = JSON.stringify([admin.list(), [...accounts.values()]])
      for (const credential of [request.apiKey, request.apiSecret, request.passphrase])
        expect(serialized).not.toContain(credential)
      expect((await admin.put('bx', { ...request, bitApi: 'uta', passphrase: '', apiKey: 'second-key' })).status).toBe(
        200,
      )
      await vi.waitFor(() => expect(accounts.size).toBe(2))
      expect(accounts.get(first)?.venue?.link).toBe('disconnected')
      expect([...accounts.values()].find((a) => a.id !== first)?.venue?.bit?.cash).toBe('900')
      expect(manager.configured()).toBe(false)
      expect(other.size).toBe(0)
      await admin.delete('bx')
      expect(admin.get('bx')).toBeNull()
      await vi.waitFor(() => expect([...accounts.values()].every((a) => a.venue?.link === 'disconnected')).toBe(true))
    } finally {
      manager.close()
      controller.abort()
      trading.close()
    }
  })

  it('证券 SDK 的余额、持仓、当日委托与逐笔成交映射到同一份快照', async () => {
    const {
      OrderStatus: status,
      OrderSide: side,
      OrderType: type,
    }: {
      [K in 'OrderSide' | 'OrderStatus' | 'OrderType']: Record<keyof (typeof import('longbridge'))[K], number>
    } = await import('longbridge')
    const row = { orderId: 'o', symbol: 'AAPL.US', side: side.Buy, quantity: '2' }
    const cash = vi.fn(async () => [
      {
        currency: 'USD',
        totalCash: '1200.2',
        netAssets: '3000',
        cashInfos: [{ currency: 'USD', availableCash: '1150.08' }],
      },
    ])
    const snapshot = await readSecurities({
      accountBalance: cash,
      stockPositions: async () => ({
        channels: [{ positions: [{ symbol: 'AAPL.US', quantity: '1', availableQuantity: '1', costPrice: '230' }] }],
      }),
      todayOrders: async () => [
        {
          ...row,
          status: status.PartialFilled,
          orderType: type.LO,
          price: '235',
          executedQuantity: '1',
          executedPrice: '230',
          submittedAt: new Date(data.at),
        },
      ],
      todayExecutions: async () => [
        { ...row, tradeId: 'f', quantity: '1', price: '230', tradeDoneAt: new Date(data.at) },
      ],
    } as unknown as TradeContext)
    expect(cash).toHaveBeenCalledWith('USD')
    expect(snapshot).toMatchObject({
      cash: '1200.2',
      available: '1150.08',
      equityUsd: '3000',
      positions: [{ symbol: 'AAPL.US', qty: '1', avgPrice: '230' }],
      orders: [{ id: 'o', type: 'limit', state: 'partial', side: 'buy', createdAt: data.at }],
      fills: [{ id: 'f', orderId: 'o', price: '230', qty: '1' }],
    })
  })
})

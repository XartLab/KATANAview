// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { it, expect } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import { PERP, START, tradingEnv } from '../../execution/test-env'
import { createLedger, createMemoryPort, type Intent } from '@katanaview/ledger'
import { BTC_PERP, T0 } from '@katanaview/ledger/testing'
import type { PanelContext } from '../kit/types'
import type { PanelHost } from '../kit/host'
import { checkBracketEntry, readBracketEntries } from './order-brackets'

it('同品种两张挂单只读各自的止盈止损，部分成交后不能再从未成交入口操作', async () => {
  const { openReplay, client, ledger, settle, dispose, fake } = await tradingEnv()
  try {
    const account = await openReplay()
    fake.feed(PERP, [rawPrint(START + 1, 100, 9)])
    await settle()
    const entries = () => readBracketEntries(ledger, account)
    for (const price of ['95', '93']) {
      expect(
        await client.place({ account, instrument: PERP, side: 'buy', type: 'limit', qty: '2', price }),
      ).toMatchObject({ ok: true })
    }
    await settle()
    const first = entries().find((e) => e.price === '95')!
    const other = entries().find((e) => e.price === '93')!
    expect(first).toBeDefined()
    expect(other).toBeDefined()
    expect(await client.setBrackets(first.id, { takeProfit: '105', stopLoss: '90' })).toMatchObject({ ok: true })
    await settle()
    expect(entries()).toHaveLength(2)
    expect(entries()).toContainEqual(other)
    const updated = entries().find((e) => e.id === first.id)!
    expect(updated.current).toEqual({ takeProfit: '105', stopLoss: '90' })
    expect(updated.version).not.toBe(first.version)
    expect(readBracketEntries(ledger, 'other')).toHaveLength(0)
    fake.feed(PERP, [rawPrint(START + 2, 94.5, 1)])
    await settle()
    expect(entries()).toEqual([other])
  } finally {
    dispose()
  }
})

it('确认前核对模拟账户、委托页、挂单版本和连接状态，排除只减仓单', async () => {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => T0 })
  await ledger.ready
  try {
    const apply = ledger.claimAdapter('accounts-test')
    apply({ type: 'instrument.upsert', spec: BTC_PERP })
    const created = apply({ type: 'account.create', name: '模拟', currency: 'USDT', source: 'paper' })
    if (!created.ok || !created.id) throw Error('建账失败')
    const account = created.id
    const base = {
      instrument: BTC_PERP.ref,
      side: 'buy',
      type: 'limit',
      qty: '2',
      price: '95',
      stopPrice: null,
    } as const
    expect(
      apply({
        type: 'intent.add',
        account,
        intents: [false, true].map((reduceOnly) => ({
          instrument: base.instrument,
          time: T0,
          by: 'human',
          verdict: 'allowed',
          request: { ...base, reduceOnly },
        })),
      }),
    ).toMatchObject({ ok: true })
    const intents = ledger.queryAll({ kind: 'intents', account }) as Intent[]
    expect(
      apply({
        type: 'order.add',
        account,
        orders: intents.map((i) => ({ ...base, createdAt: T0, state: 'working', intentId: i.id })),
      }),
    ).toMatchObject({ ok: true })
    const settings = { account, accountTab: 'orders', orderHistory: false }
    const widget = { id: 'acct', config: { settings } }
    const workspace = { workspaces: [{ id: 'ws', layout: { panes: [{ widgets: [widget] }] } }] }
    const state = { connected: true }
    const host = {
      ledger,
      store: { get: () => ({ workspace, prefs: {} }) },
      execution: { store: { state }, tradable: () => true, canAttachBrackets: () => true, isUnverified: () => false },
    } as unknown as PanelHost
    const ctx = { workspaceId: 'ws', instance: widget } as unknown as PanelContext
    const entries = readBracketEntries(ledger, account)
    expect(entries).toHaveLength(1)
    const entry = entries[0]!
    const check = () => checkBracketEntry(host, ctx, entry)
    expect(check()).toBeNull()
    expect(checkBracketEntry(host, ctx, { ...entry, version: 'old' })).toContain('挂单')
    settings.account = 'other'
    expect(check()).toContain('账户')
    settings.account = account
    settings.orderHistory = true
    expect(check()).toContain('委托页')
    settings.orderHistory = false
    state.connected = false
    expect(check()).toContain('连接')
  } finally {
    ledger.close()
  }
})

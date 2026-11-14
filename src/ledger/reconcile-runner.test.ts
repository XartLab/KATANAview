// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, type Ledger, type LedgerAction } from '@katanaview/ledger'
import { BTC_PERP } from '@katanaview/ledger/testing'
import type { AccountFill, AccountState } from '@katanaview/market/wire'
import type { Instrument } from '@katanaview/market'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { RECONCILE_ADAPTER, startReconcileRunner, toExchangeFill } from './reconcile-runner'

// 对账的触发与写入：假的账户通道，真的内存台账。

const SYNCED = Date.UTC(2026, 10, 14, 12)
const T = SYNCED - 3600_000
const swap = { product: 'swap', contractMultiplier: 0.01 } as unknown as Instrument
const spot = { product: 'spot' } as unknown as Instrument

const okFill = (tradeId: string, patch: Partial<AccountFill> = {}): AccountFill => ({
  id: `BTC-USDT-SWAP:${tradeId}`,
  tradeId,
  orderId: 'o1',
  clientId: '',
  instId: 'BTC-USDT-SWAP',
  ref: BTC_PERP.ref,
  side: 'buy',
  price: 60000,
  size: 3,
  fee: -0.36,
  feeCcy: 'USDT',
  liquidity: 'taker',
  tag: '',
  external: false,
  time: T,
  ...patch,
})

async function rig(fills: AccountFill[]) {
  const ledger: Ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => SYNCED + 1000 })
  await ledger.ready
  const adapter = ledger.claimAdapter('okx')
  const made = adapter({
    type: 'account.create',
    name: 'OKX 1',
    source: 'live',
    currency: 'USDT',
    external: { provider: 'okx', ref: 'okx:1:demo' },
  }) as { id: string }
  adapter({ type: 'instrument.upsert', spec: BTC_PERP })
  adapter({
    type: 'trade.add',
    account: made.id,
    trades: [
      {
        instrument: BTC_PERP.ref,
        side: 'buy',
        qty: '0.03',
        price: '60000',
        time: T,
        execId: 't1',
        fees: [{ kind: 'commission', amount: '0.36', currency: 'USDT' }],
      },
    ],
  } as LedgerAction)
  const state = {
    config: { uid: '1', demo: true },
    syncedAt: SYNCED,
    fills,
  } as unknown as AccountState
  const writes: LedgerAction[] = []
  let view = { state, live: true }
  const listeners = new Set<() => void>()
  const write = ledger.claimAdapter(RECONCILE_ADAPTER)
  const stop = startReconcileRunner({
    ledger,
    write: (action) => {
      writes.push(action)
      return write(action)
    },
    account: {
      get: () => view,
      subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    },
    synced: { get: () => true, subscribe: () => () => {} },
    instrument: () => swap,
    now: () => SYNCED + 1000,
    settleMs: 10,
  })
  return {
    ledger,
    id: made.id,
    writes,
    stop,
    push: (next: typeof state) => ((view = { state: next, live: true }), listeners.forEach((l) => l())),
  }
}

afterEach(() => vi.useRealTimers())

describe('toExchangeFill', () => {
  it('永续的张数乘合约乘数，手续费换成台账的符号；现货数量照原样；反向或目录里没有的换不了', () => {
    expect(toExchangeFill(okFill('a'), swap)).toMatchObject({ qty: '0.03', fee: { amount: '0.36', currency: 'USDT' } })
    expect(toExchangeFill(okFill('a', { size: 0.5 }), spot)?.qty).toBe('0.5')
    expect(toExchangeFill(okFill('a'), { product: 'swap' } as unknown as Instrument)).toBeNull()
    expect(toExchangeFill(okFill('a'), undefined)).toBeNull()
    expect(toExchangeFill(okFill('a', { fee: 0 }), swap)?.fee).toBeNull()
  })
})

describe('对账触发', () => {
  it('快照到了、台账同步完，比一次并写一条 trades 层记录；对上记 ok', async () => {
    const r = await rig([okFill('t1')])
    await vi.waitFor(() => expect(r.writes).toHaveLength(1))
    expect(r.ledger.query({ kind: 'reconcileRuns', account: r.id })).toMatchObject([
      { layer: 'trades', status: 'ok', counts: { ours: 1, theirs: 1, matched: 1 }, endpoint: 'okx:fills' },
    ])
    r.stop()
  })
  it('手续费不一致、交易所多一笔：记 diff；结果没变的同一窗口不重复写', async () => {
    const r = await rig([okFill('t1', { fee: -0.72 }), okFill('t2')])
    await vi.waitFor(() => expect(r.writes).toHaveLength(1))
    const [run] = r.ledger.query({ kind: 'reconcileRuns', account: r.id }) as {
      status: string
      diffs: { kind: string }[]
    }[]
    expect(run.status).toBe('diff')
    expect(run.diffs.map((d) => d.kind).sort()).toEqual(['fee', 'missing'])
    // 又来一次快照（syncedAt 不同但落在同一小时窗口里）：结果一样，不再写
    r.push({
      config: { uid: '1', demo: true },
      syncedAt: SYNCED + 60_000,
      fills: [okFill('t1', { fee: -0.72 }), okFill('t2')],
    } as unknown as AccountState)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(r.writes).toHaveLength(1)
    r.stop()
  })
})

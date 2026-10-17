// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { connectTestAgent } from '../agent/test-agent'
import type { LedgerResult, TradeInput } from '../ledger/actions'
import { createLedger } from '../ledger/ledger-store'
import { createMemoryPort } from '../ledger/port'
import { BTC_PERP, T0, trade } from '../ledger/test-data'
import type { StoragePort } from './model'
import { createConsoleController } from './store'

const storage = (): StoragePort => {
  const data = new Map<string, string>()
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

async function setup() {
  let n = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 86_400_000,
    newId: () => String(++n),
  })
  await ledger.ready
  const controller = createConsoleController(storage(), ledger)
  return { controller, api: connectTestAgent(controller) }
}

describe('台账：控制器与 Agent 接口', () => {
  it('界面与 Agent 走同一个入口：Agent 能读台账、能补录，补录先待确认，人工接受后才算', async () => {
    const { controller, api } = await setup()
    const account = controller.ledgerAction({ type: 'account.create', name: '手工', currency: 'USDT' })
    expect(account.ok).toBe(true)
    const id = (account as { id: string }).id
    controller.ledgerAction({ type: 'instrument.upsert', spec: BTC_PERP })

    const rows = [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', '110')] as TradeInput[]
    const added = api.ledger.action({ type: 'trade.add', account: id, trades: rows }) as LedgerResult
    expect(added).toMatchObject({ ok: true, added: 2, message: expect.stringContaining('待确认') })
    // Agent 读得到待确认的，也读得到账户；已生效的统计里还没有
    expect(api.ledger.read({ kind: 'accounts' })).toHaveLength(1)
    expect(api.ledger.read({ kind: 'trades', account: id, pending: true })).toHaveLength(2)
    expect(api.ledger.read({ kind: 'matches', account: id })).toHaveLength(0)
    // Agent 自己不能接受；界面接受后才进统计
    expect(api.ledger.action({ type: 'batch.accept', batch: added.batchId! })).toMatchObject({ ok: false })
    expect(controller.ledgerAction({ type: 'batch.accept', batch: added.batchId! }).ok).toBe(true)
    expect(api.ledger.read({ kind: 'matches', account: id })).toMatchObject([{ pnl: '10' }])
    expect(api.ledger.status()).toMatchObject({ status: 'ready' })
  })

  it('Agent 的台账动作记进操作日志，只记动作类型与结果，不记整批成交', async () => {
    const { controller, api } = await setup()
    const id = (controller.ledgerAction({ type: 'account.create', name: '手工', currency: 'USDT' }) as { id: string })
      .id
    api.ledger.action({ type: 'trade.add', account: id, trades: [] })
    const [entry] = api.history()
    expect(entry).toMatchObject({ source: 'agent', ledger: true, action: { type: 'trade.add' }, result: { ok: false } })
    expect(JSON.stringify(entry)).not.toContain('trades')
  })

  it('不给台账时控制器用内存台账，动作照样能用', () => {
    const controller = createConsoleController(storage())
    return controller.ledger.ready.then(() => {
      expect(controller.ledgerAction({ type: 'account.create', name: 'x', currency: 'USDT' }).ok).toBe(true)
    })
  })
})

describe('台账：整库导出导入的发起者', () => {
  it('Agent 能导出（读），但接口上没有导入与重置；状态里有 exported', async () => {
    const { controller, api } = await setup()
    controller.ledgerAction({ type: 'account.create', name: '手工', currency: 'USDT' })
    expect(api.ledger.status().exported).toBe(false)
    const out = await api.ledger.export()
    expect(out).toMatchObject({ ok: true, counts: { accounts: 1 } })
    expect(api.ledger.status().exported).toBe(true)
    expect(Object.keys(api.ledger).sort()).toEqual(['action', 'export', 'read', 'status'])
  })
})

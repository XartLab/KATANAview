// SPDX-License-Identifier: AGPL-3.0-only
import '../i18n/test-locale'
import {
  createLedger,
  createMemoryPort,
  type Order,
  type Trade,
  type Intent,
  type InstrumentSpec,
} from '@katanaview/ledger'
import { expect, it } from 'vite-plus/test'
import { agentKey, PRESETS } from '../connections/agent/agent-permissions'
import { buildOrderProgress } from '../panels/ledger-tables/order-progress'
import { createConsoleController } from '../workspace/store'
import { createAgentApi } from './bridge'
import { orderProgressRecords } from './test-order-progress'

// J07 的双市场模拟快照。夹具只写隔离的内存端口，脚本从工作台自己的受控接口读取。
it('J07 · 只读脚本核对 A 股与 Crypto 母子单进度，账户独立且无父号的成交不计入母单', async () => {
  const port = createMemoryPort()
  const ledger = createLedger({ open: () => Promise.resolve(port) })
  await ledger.ready
  const data = new Map<string, string>()
  const controller = createConsoleController(
    { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    ledger,
  )
  try {
    const identity = { kind: 'script', name: 'order-progress' } as const
    const agent = createAgentApi(controller).connect(identity)
    controller.setAgentGrant(agentKey(identity), {
      levels: PRESETS.find((p) => p.id === 'readonly')!.levels,
      scope: 'all',
    })
    expect(agent.permissions()?.levels).toMatchObject({
      tradeRead: 'allow',
      ledgerWrite: 'deny',
      orders: 'deny',
      panels: 'deny',
    })
    expect(agent.schema('orders')?.built).toBe(true)
    const markets = [
      { key: 'cn', half: '500', total: '1000', avg: '10.01', bps: '10' },
      { key: 'perp', half: '0.05', total: '0.1', avg: '60006', bps: '1' },
    ]
    for (const full of [new Set<string>(), new Set(['cn']), new Set(['cn', 'perp'])]) {
      await port.commit(orderProgressRecords(full, Date.UTC(2026, 9, 8, 3)))
      await ledger.sync()
      const before = await port.load()
      const specs = agent.ledger.read({ kind: 'instruments' }) as InstrumentSpec[]
      for (const { key, half, total, avg, bps } of markets) {
        const account = key + '-sim'
        const done = full.has(key)
        const n = done ? 10 : 5
        const orders = agent.ledger.read({ kind: 'orders', account }) as Order[]
        const fills = agent.ledger.read({ kind: 'trades', account }) as Trade[]
        const intents = agent.ledger.read({ kind: 'intents', account }) as Intent[]
        expect(orders).toHaveLength(n + 2)
        expect(fills).toHaveLength(n + 1)
        expect([...orders, ...fills, ...intents].every((r) => r.accountId === account)).toBe(true)
        const nodes = buildOrderProgress(
          orders,
          fills,
          new Map(intents.map((i) => [i.id, i])),
          new Map(specs.map((s) => [s.ref, s])),
        )
        const parent = nodes.get(key + '-parent')
        expect(parent).toMatchObject({
          scope: 'parent',
          filledQty: done ? total : half,
          targetQty: total,
          remainingQty: done ? '0' : half,
          progress: done ? 1 : 0.5,
          avgPrice: avg,
          slippage: { slippage: { computable: true, bps } },
        })
        expect(parent?.children.map((c) => c.order.id)).toEqual(
          Array.from({ length: n }, (_, i) => key + '-slice-' + (i + 1)),
        )
        expect(nodes.get(key + '-unlinked')).toMatchObject({ scope: 'single', progress: 1 })
      }
      expect(await port.load()).toEqual(before)
    }
  } finally {
    controller.dispose()
    ledger.close()
  }
})

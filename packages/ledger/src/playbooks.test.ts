// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { TradeInput } from './actions.ts'
import { createLedger } from './ledger-store.ts'
import { createMemoryPort } from './port.ts'
import { BTC_PERP, messageContaining, T0, trade } from './test-data.ts'

// 剧本（交易日志的分类，#238）：建、改、删，成交上挂剧本，删剧本时清掉成交上的引用。

let counter = 0
async function setup() {
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => String(++counter),
  })
  await ledger.ready
  const id = (ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }).id
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  ledger.action(
    {
      type: 'trade.add',
      account: id,
      trades: [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', '101')] as TradeInput[],
    },
    'ui',
  )
  const trades = ledger.query({ kind: 'trades', account: id }) as { id: string }[]
  return { ledger, id, trades }
}
const playbooks = (ledger: Awaited<ReturnType<typeof setup>>['ledger']) =>
  ledger.query({ kind: 'playbooks' }) as { id: string; name: string; icon: string; description: string }[]

describe('剧本', () => {
  it('建、改：名字去空格、不重名（不分大小写）、图标可空', async () => {
    const { ledger } = await setup()
    const created = ledger.action({ type: 'playbook.create', name: ' 突破 ', icon: '🚀', description: '放量' }, 'ui')
    expect(created).toMatchObject({ ok: true })
    expect(playbooks(ledger)).toMatchObject([{ name: '突破', icon: '🚀', description: '放量' }])
    expect(ledger.action({ type: 'playbook.create', name: '突破' }, 'ui')).toMatchObject({ ok: false })
    expect(ledger.action({ type: 'playbook.create', name: '  ' }, 'ui')).toMatchObject({ ok: false })
    const other = ledger.action({ type: 'playbook.create', name: 'Pullback' }, 'ui') as { id: string }
    expect(ledger.action({ type: 'playbook.update', id: other.id, patch: { name: 'pullback' } }, 'ui').ok).toBe(true)
    expect(ledger.action({ type: 'playbook.update', id: other.id, patch: { name: '突破' } }, 'ui')).toMatchObject({
      ok: false,
      message: messageContaining('已经有'),
    })
    expect(playbooks(ledger).find((p) => p.id === other.id)).toMatchObject({ name: 'pullback', icon: '' })
  })

  it('Agent 不能建、改、删剧本；但能把已有的剧本挂到成交上', async () => {
    const { ledger, trades } = await setup()
    const id = (ledger.action({ type: 'playbook.create', name: '突破' }, 'ui') as { id: string }).id
    expect(ledger.action({ type: 'playbook.create', name: 'x' }, 'agent').ok).toBe(false)
    expect(ledger.action({ type: 'playbook.update', id, patch: { name: 'y' } }, 'agent').ok).toBe(false)
    expect(ledger.action({ type: 'playbook.delete', id }, 'agent').ok).toBe(false)
    expect(ledger.action({ type: 'trade.annotate', id: trades[1].id, playbookId: id }, 'agent').ok).toBe(true)
  })

  it('成交上只能挂已有的剧本', async () => {
    const { ledger, trades } = await setup()
    expect(ledger.action({ type: 'trade.annotate', id: trades[1].id, playbookId: 'nope' }, 'ui')).toMatchObject({
      ok: false,
    })
    const id = (ledger.action({ type: 'playbook.create', name: '突破' }, 'ui') as { id: string }).id
    expect(ledger.action({ type: 'trade.annotate', id: trades[1].id, playbookId: id, note: '好' }, 'ui').ok).toBe(true)
    expect(ledger.query({ kind: 'trades' })).toMatchObject([{ playbookId: null }, { playbookId: id, note: '好' }])
    // 摘掉
    expect(ledger.action({ type: 'trade.annotate', id: trades[1].id, playbookId: null }, 'ui').ok).toBe(true)
    expect(ledger.query({ kind: 'trades' })).toMatchObject([{ playbookId: null }, { playbookId: null, note: '好' }])
  })

  it('删剧本：指着它的成交不再属于任何剧本，成交本身与备注还在', async () => {
    const { ledger, trades } = await setup()
    const id = (ledger.action({ type: 'playbook.create', name: '突破' }, 'ui') as { id: string }).id
    ledger.action({ type: 'trade.annotate', id: trades[1].id, playbookId: id, note: '留着' }, 'ui')
    expect(ledger.action({ type: 'playbook.delete', id }, 'ui')).toMatchObject({ ok: true })
    expect(playbooks(ledger)).toHaveLength(0)
    expect(ledger.query({ kind: 'trades' })).toMatchObject([{ playbookId: null }, { playbookId: null, note: '留着' }])
    expect(ledger.action({ type: 'playbook.delete', id }, 'ui').ok).toBe(false)
  })
})

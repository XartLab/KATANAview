// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createLedger } from '@katanaview/ledger'
import { openTradingStore } from './store.ts'

// 台账的同步落盘写在外层事务里：外层事务回滚时，内存里的台账不能留下库里没有的改动。

async function open() {
  const store = openTradingStore({ path: ':memory:' })
  const ledger = createLedger({ open: () => Promise.resolve(store.ledgerPort), now: () => 1_700_000_000_000 })
  await ledger.ready
  return { store, ledger }
}
const create = (ledger: Awaited<ReturnType<typeof open>>['ledger'], name: string) =>
  ledger.action({ type: 'account.create', name, currency: 'USDT' }, 'ui')

describe('外层事务回滚，内存台账跟着回到库里的样子', () => {
  it('事务里建了账户又抛错：回滚后台账里没有这个账户，库里也没有；之前已提交的还在', async () => {
    const { store, ledger } = await open()
    expect(create(ledger, '先前').ok).toBe(true)
    expect(() =>
      store.transaction(() => {
        expect(create(ledger, '幽灵').ok).toBe(true)
        expect(ledger.query({ kind: 'accounts' })).toHaveLength(2)
        throw new Error('外层事务后面失败了')
      }),
    ).toThrow('外层事务后面失败了')
    expect((ledger.query({ kind: 'accounts' }) as { name: string }[]).map((item) => item.name)).toEqual(['先前'])
    const fresh = await store.ledgerPort.load()
    expect(fresh.records.accounts.map((item) => item.name)).toEqual(['先前'])
    // 回滚之后还能继续写，rev 接得上
    expect(create(ledger, '之后').ok).toBe(true)
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(2)
  })

  it('事务正常提交：改动留着', async () => {
    const { store, ledger } = await open()
    store.transaction(() => void create(ledger, '留下'))
    expect(ledger.query({ kind: 'accounts' })).toHaveLength(1)
    expect((await store.ledgerPort.load()).records.accounts).toHaveLength(1)
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { CashflowInput, OrderInput } from './actions.ts'
import { createLedger } from './ledger-store.ts'
import { exitLegOf, legComment } from './legs.ts'
import { createMemoryPort } from './port.ts'
import { BTC_PERP, T0 } from './test-data.ts'
import type { Cashflow, Order } from './types.ts'

// 系统写的备注存标记（#1553）：台账存中文源文，并另存标记，界面按标记再翻；人写的字符串照原样存，没有标记。

let counter = 0
async function setup() {
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => `m${++counter}`,
  })
  await ledger.ready
  const id = (ledger.action({ type: 'account.create', name: '手工', currency: 'USDT' }, 'ui') as { id: string }).id
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  return { ledger, id }
}

const order = (comment?: OrderInput['comment']): OrderInput => ({
  instrument: BTC_PERP.ref,
  side: 'sell',
  type: 'limit',
  qty: '1',
  price: '99',
  state: 'canceled',
  createdAt: T0,
  ...(comment === undefined ? {} : { comment }),
})

describe('订单备注的标记', () => {
  it('消息：存源文，另存标记；字符串：照原样，没有标记', async () => {
    const { ledger, id } = await setup()
    const mark = legComment('protection', 'stopLoss')
    expect(ledger.action({ type: 'order.add', account: id, orders: [order(mark), order('我写的')] }, 'ui').ok).toBe(
      true,
    )
    const [system, mine] = ledger.query({ kind: 'orders', account: id }) as Order[]
    expect(system).toMatchObject({ comment: '保护单：止损', commentMark: mark })
    expect(mine.comment).toBe('我写的')
    expect('commentMark' in mine).toBe(false)
  })

  it('出场单只认标记：用户自己写成「保护单：止损」的备注不是出场单', async () => {
    const { ledger, id } = await setup()
    ledger.action(
      { type: 'order.add', account: id, orders: [order(legComment('bracket', 'takeProfit')), order('保护单：止损')] },
      'ui',
    )
    const [system, mine] = ledger.query({ kind: 'orders', account: id }) as Order[]
    expect(exitLegOf(system)).toEqual({ leg: 'takeProfit', protection: false })
    expect(exitLegOf(mine)).toBeNull()
  })
})

describe('出入金备注的标记', () => {
  it('消息：存源文与标记；字符串照原样', async () => {
    const { ledger, id } = await setup()
    const mark = { id: 'test.note', message: '回放初始资金' }
    const flow = (note: CashflowInput['note']): CashflowInput => ({
      time: T0,
      kind: 'deposit',
      currency: 'USDT',
      amount: '100',
      note,
    })
    const added = ledger.action({ type: 'cashflow.add', account: id, cashflows: [flow(mark), flow('我的备注')] }, 'ui')
    expect(added.ok).toBe(true)
    const [system, mine] = ledger.query({ kind: 'cashflows', account: id }) as Cashflow[]
    expect(system).toMatchObject({ note: '回放初始资金', noteMark: mark })
    expect(mine.note).toBe('我的备注')
    expect('noteMark' in mine).toBe(false)
  })
})

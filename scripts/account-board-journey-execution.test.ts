// SPDX-License-Identifier: AGPL-3.0-only
import type { Order } from '@katanaview/ledger'
import { BTC_PERP, ETH_PERP } from '@katanaview/ledger/testing'
import { describe, expect, it, onTestFinished } from 'vite-plus/test'
import { boardExecution } from '../design/account-board/board-execution'
import { createBook } from '../design/account-board/book'
import { createServiceLink } from '../src/connections/service/service-link'
import { createExecutionClient } from '../src/execution/client'

const btc = BTC_PERP.ref
const eth = ETH_PERP.ref

async function setup() {
  const book = await createBook('journey')
  const { ledger, print } = book
  const account = book.selected.state.id
  const isolated = createExecutionClient({ ledger, link: createServiceLink({ lazy: true }).link })
  const execution = boardExecution(book, isolated, true)
  onTestFinished(() => execution.dispose())
  const orders = () => ledger.queryAll({ kind: 'orders', account }) as Order[]
  const buy = (instrument: string) => ({
    account,
    instrument,
    type: 'market' as const,
    side: 'buy' as const,
    qty: '0.1',
  })
  return { ledger, account, print, orders, execution, buy }
}

describe('交易白板的本机模拟流程', () => {
  it('从唯一空账户开始，两个合约分别等到第一笔有效行情，拒绝其他账户和品种', async () => {
    const { ledger, account, print, orders, execution, buy } = await setup()
    expect(await execution.openPaperAccount({ name: 'SIM-B', market: 'crypto', initialCash: '10' })).toMatchObject({
      ok: false,
      code: 'invalid',
    })
    expect(ledger.queryAll({ kind: 'accounts' })).toMatchObject([{ id: account, name: 'SIM-A', source: 'paper' }])
    expect(ledger.derive().summary(account)).toMatchObject({ currency: 'USDT', balance: '75000' })
    print(btc, 96000, 1)
    print(eth, 3420, 0)
    print(eth, NaN, 1)
    print('ETHUSDC', 3000, 1)
    expect(execution.quote(account, btc)).toBe('96000')
    expect(execution.ownQuote(account, eth)).toBeNull()
    expect(execution.quote(account, 'ETHUSDC')).toBeNull()
    expect((await execution.place(buy(eth))).ok).toBe(false)
    expect((await execution.place(buy('ETHUSDC'))).ok).toBe(false)
    expect((await execution.place({ ...buy(btc), account: 'foreign' })).ok).toBe(false)
    print(eth, 3420, 1)
    expect(execution.quote(account, eth)).toBe('3420')
    expect(execution.ownQuote(account, btc)).toBe('96000')
    expect(execution.positions()).toEqual([])
    expect(orders()).toEqual([])
    expect(ledger.queryAll({ kind: 'trades' })).toEqual([])
  })

  it('同价的不同合约分别通知首笔报价，同一合约价不变时仍能部分成交和撤余单', async () => {
    const { account, print, orders, execution, buy } = await setup()
    print(btc, 3420, 1)
    print(eth, 3420, 1)
    expect(execution.store.state.quoteVersion).toBe(2)
    expect((await execution.place({ ...buy(eth), type: 'limit', price: '3420' })).ok).toBe(true)
    print(btc, 3420, 1)
    expect(execution.positions(account)).toEqual([])
    print(eth, 3420, 0.04)
    expect(execution.store.state.quoteVersion).toBe(2)
    expect(orders()).toMatchObject([{ instrument: eth, state: 'partial', filledQty: '0.04' }])
    expect((await execution.cancel(orders()[0].id)).ok).toBe(true)
    print(eth, 3419, 1)
    expect(execution.positions(account)).toMatchObject([{ instrument: eth, qty: '0.04' }])
    expect((await execution.setProtection(account, eth, { stopLoss: '3400' })).ok).toBe(true)
    print(eth, 3400, 1)
    expect(execution.positions(account)).toMatchObject([{ instrument: eth, qty: '0' }])
  })

  it('按委托改价、撤单，跨品种逐笔不会误成交，交易锁由本地网关执行', async () => {
    const { account, print, orders, execution, buy } = await setup()
    print(btc, 96000, 1)
    print(eth, 3420, 1)
    const limit = (instrument: string, price: string) => ({ ...buy(instrument), type: 'limit' as const, price })
    expect((await execution.place(limit(btc, '94000'))).ok).toBe(true)
    expect((await execution.place(limit(eth, '3400'))).ok).toBe(true)
    const btcOrder = orders().find((row) => row.instrument === btc)!
    const ethOrder = orders().find((row) => row.instrument === eth)!
    expect((await execution.amend(ethOrder.id, { price: '3390' })).ok).toBe(true)
    print(eth, 3395, 1)
    expect((await execution.cancelAll(account, btc)).ok).toBe(true)
    expect(orders()).toContainEqual(expect.objectContaining({ id: btcOrder.id, state: 'canceled' }))
    expect(orders()).toContainEqual(expect.objectContaining({ id: ethOrder.id, state: 'working', price: '3390' }))
    expect((await execution.cancel(ethOrder.id)).ok).toBe(true)
    expect((await execution.amend(ethOrder.id, { price: '3380' })).ok).toBe(false)
    expect((await execution.setLocked(true)).ok).toBe(true)
    expect(execution.store.state.locked).toBe(true)
    expect(await execution.check(buy(eth))).toMatchObject({ ok: false, code: 'locked' })
    expect(await execution.place(buy(btc))).toMatchObject({ ok: false, code: 'locked' })
    expect(execution.positions()).toEqual([])
  })

  it('市价入场后按各自的逐笔估值，ETH 手动平仓与 BTC 保护平仓的费用、往返和余额一致', async () => {
    const { ledger, account, print, orders, execution, buy } = await setup()
    print(btc, 96000, 1)
    print(eth, 3420, 1)
    expect((await execution.place(buy(btc))).ok).toBe(true)
    expect((await execution.place(buy(eth))).ok).toBe(true)
    print(eth, 3420, 1)
    expect(execution.positions()).toMatchObject([{ instrument: eth, qty: '0.1' }])
    print(btc, 96000, 1)
    expect((await execution.setProtection(account, eth, { stopLoss: '3400', takeProfit: '3500' })).ok).toBe(true)
    expect((await execution.setProtection(account, btc, { stopLoss: '95000', takeProfit: '97000' })).ok).toBe(true)
    print(btc, 96200, 1)
    print(eth, 3430, 1)
    expect(execution.positions(account)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ instrument: btc, last: '96200', unrealized: { currency: 'USDT', amount: '20' } }),
        expect.objectContaining({ instrument: eth, last: '3430', unrealized: { currency: 'USDT', amount: '1' } }),
      ]),
    )
    expect(await execution.margin.account(account)).toMatchObject({ ok: true, account: { unrealized: '21' } })
    expect((await execution.close(account, eth)).ok).toBe(true)
    print(eth, 3430, 1)
    expect(execution.positions(account).filter((row) => row.qty !== '0')).toMatchObject([
      { instrument: btc, qty: '0.1' },
    ])
    expect(ledger.derive().trips(account, eth)).toMatchObject([
      {
        status: 'closed',
        avgEntry: '3420',
        avgExit: '3430',
        maxQty: '0.1',
        pnl: '1',
        fees: [{ currency: 'USDT', amount: '0.3425' }],
        net: '0.6575',
      },
    ])
    print(btc, 97000, 1)
    expect(execution.positions(account).filter((row) => row.qty !== '0')).toEqual([])
    expect(orders().filter((row) => row.state === 'working')).toEqual([])
    expect(ledger.derive().trips(account, btc)).toMatchObject([
      {
        status: 'closed',
        avgEntry: '96000',
        avgExit: '97000',
        pnl: '100',
        fees: [{ currency: 'USDT', amount: '6.74' }],
        net: '93.26',
      },
    ])
    expect(ledger.derive().summary(account)).toMatchObject({ balance: '75093.9175' })
    expect(execution.risk.view(account)?.evaluation.today.pnl).toBe('93.9175')
  })

  it('保留账户展示的预置记录和原图表只收 BTC 的限制', async () => {
    const demo = await createBook()
    expect(demo.ledger.queryAll({ kind: 'trades' }).length).toBeGreaterThan(0)
    const chart = await createBook(true)
    chart.print(eth, 3420, 1)
    expect(chart.gateway.quote(chart.selected.state.id, eth)).toBeNull()
    expect(chart.gateway.specOf(eth)).toBeNull()
    chart.print(btc, 96000, 1)
    expect(chart.quote.state.price).toBe('96000')
  })
})

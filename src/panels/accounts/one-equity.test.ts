// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { describe, expect, it } from 'vite-plus/test'
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { createLedger, createMemoryPort, dec, type BookInput, type LedgerAction } from '@katanaview/ledger'
import { BTC_PERP, T0, trade, why } from '@katanaview/ledger/testing'
import { bookView, buildBook } from '../ledger-tables/position-book'
import { accountRows, readAccounts, readPositions, readSpecs, readSummaries } from '../ledger-tables/ledger-view'
import { stripValues } from '../ledger-tables/account-strip'
import { stoppedText } from '../ledger-tables/position-risk'
import { snapshotValuation } from '../ledger-tables/snapshot-valuation'
import { accountDetails } from './account-data'

const ref = BTC_PERP.ref

/** 余额 1,000、多头 qty @ 1000 的账户，和服务推来的那份快照（按标记价算）。 */
async function account(qty: string, mark: string | null, last: string) {
  let sequence = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 1,
    newId: () => String(++sequence),
  })
  await ledger.ready
  const adapter = ledger.claimAdapter('one-equity')
  const apply = (action: LedgerAction) => {
    const result = adapter(action)
    if (!result.ok) throw new Error(why(result))
    return result.id!
  }
  apply({ type: 'instrument.upsert', spec: BTC_PERP })
  const id = apply({ type: 'account.create', name: 'A', currency: 'USDT', source: 'sim' })
  apply({
    type: 'cashflow.add',
    account: id,
    cashflows: [{ kind: 'deposit', amount: '1000', time: T0, currency: 'USDT' }],
  })
  apply({ type: 'trade.add', account: id, trades: [trade(1, 'buy', qty, '1000')] })
  const pnl = mark === null ? null : dec(qty).times(dec(mark).minus(1000)).times(dec(BTC_PERP.contractSize)).toFixed()
  const equity = pnl === null ? null : dec(pnl).plus(1000).toFixed()
  const view: AccountMarginView = {
    accountId: id,
    currency: 'USDT',
    balance: '1000',
    equity,
    marginFunds: '1000',
    crossMargin: '1',
    isolatedMargin: '0',
    reserved: '0',
    available: equity,
    collateral: equity,
    usage: '0.001',
    buffer: '0.999',
    reached: false,
    maintenance: '1',
    unrealized: pnl,
    missingPrice: mark === null ? [ref] : [],
    fundsKnown: true,
    spotAvailable: equity,
    positions: [],
    holdings: [
      {
        ref,
        qty,
        avgPrice: '1000',
        mark,
        markSource: mark === null ? null : 'mark',
        unrealized: pnl === null ? null : { amount: pnl, currency: 'USDT' },
        priceStoppedAt: null,
      },
    ],
    priceStoppedAt: null,
    clockOff: false,
  }
  const accounts = readAccounts(ledger)
  const summaries = readSummaries(ledger)
  /** 四处各自读到的浮盈亏与权益。 */
  const shown = (snapshot: AccountMarginView | undefined) => {
    const input: BookInput = {
      accounts,
      positions: readPositions(ledger),
      specs: readSpecs(ledger),
      liveOrders: [],
      prices: new Map([[ref, last]]),
      classOf: () => null,
      valuation: snapshotValuation(accounts, summaries, new Map(snapshot ? [[id, snapshot]] : [])),
    }
    const [row] = accountRows({ ...input, summaries, state: 'ready', privacy: false })
    const strip = stripValues(snapshot ?? null, row)
    const page = accountDetails(input, accounts[0]!, summaries.get(id), snapshot ?? null)
    const book = buildBook(input, bookView('account'))
    return {
      pnl: [
        strip.unrealized?.toNumber() ?? null,
        row!.openPnl === null ? null : Number(row!.openPnl),
        Number.isNaN(page.equity.unrealizedPnl) ? null : page.equity.unrealizedPnl,
        numberOf(page.positions[0]?.unrealizedPnl),
        book.totals.openPnl[0] ? Number(book.totals.openPnl[0].amount) : null,
      ],
      equity: [strip.equity?.toNumber() ?? null, Number.isNaN(page.equity.equity) ? null : page.equity.equity],
      mark: page.positions[0]?.markPrice,
      stopped: [row!.stoppedAt, page.positions[0]?.stoppedAt, page.priceStoppedAt, book.groups[0]?.row.stoppedAt],
    }
  }
  const reverse = (size: string, price: string) =>
    apply({ type: 'trade.add', account: id, trades: [trade(2, 'sell', size, price)] })
  return {
    view,
    shown,
    reverse,
    pnl: pnl === null ? null : Number(pnl),
    equity: equity === null ? null : Number(equity),
  }
}

const numberOf = (value: number | undefined) => (value === undefined || Number.isNaN(value) ? null : value)
const only = (values: unknown[]) => [...new Set(values)]

describe('权益与浮动盈亏只有一份：账户条、账户列表、资产页、仓位行、仓位合计', () => {
  it('标记价 900、最新价 1000：处处按服务那份写 −1000，不按最新价写 0', async () => {
    const { view, shown } = await account('10', '900', '1000')
    const all = shown(view)
    expect(only(all.pnl)).toEqual([-1000])
    expect(only(all.equity)).toEqual([0])
    expect(all.mark).toBe(900)
  })

  it('断线：处处留着最后那个数，带着停在哪一刻', async () => {
    const { view, shown } = await account('10', '900', '1000')
    const all = shown({
      ...view,
      priceStoppedAt: 5,
      holdings: view.holdings.map((row) => ({ ...row, priceStoppedAt: 5 })),
    })
    expect(only(all.pnl)).toEqual([-1000])
    expect(only(all.equity)).toEqual([0])
    expect(only(all.stopped)).toEqual([5])
  })

  it('快照从来没到过：处处写不出，不拿最新价先顶一个数', async () => {
    const { shown } = await account('10', '900', '1000')
    const all = shown(undefined)
    expect(only(all.pnl)).toEqual([null])
    expect(only(all.equity)).toEqual([null])
  })

  it('随机的数量、标记价、最新价：处处同一个数', async () => {
    let seed = 7
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    for (let round = 0; round < 40; round += 1) {
      const mark = random(9) === 0 ? null : String(800 + random(4000) / 10)
      const one = await account(String(1 + random(20)), mark, String(800 + random(4000) / 10))
      const all = one.shown(one.view)
      expect(only(all.pnl), `第 ${round} 轮`).toEqual([one.pnl])
      expect(only(all.equity), `第 ${round} 轮`).toEqual([one.equity])
    }
  })
})

describe('台账先变、快照还没跟上', () => {
  /** 账户条、资产页各自的一组：权益、浮盈亏。 */
  const groups = (all: ReturnType<Awaited<ReturnType<typeof account>>['shown']>) => [
    { equity: all.equity[0], pnl: all.pnl[0] },
    { equity: all.equity[1], pnl: all.pnl[2] },
  ]

  it('多 10 反手成空 10：账户条和资产页整组留着上一份，不混；仓位行按新仓位 × 快照里的标记价算 +100', async () => {
    const { view, shown, reverse } = await account('10', '990', '1000')
    expect(only(shown(view).pnl)).toEqual([-100])
    reverse('20', '1000')
    const all = shown(view)
    for (const group of groups(all)) expect(group).toEqual({ equity: 900, pnl: -100 })
    expect(all.pnl[3]).toBe(100)
  })

  it('随机加减仓、反手、平光：账户条和资产页的 权益 = 余额 + 浮盈亏 一刻也不破', async () => {
    let seed = 13
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max
    for (let round = 0; round < 40; round += 1) {
      const one = await account(String(1 + random(20)), String(900 + random(200)), '1000')
      if (random(4) > 0) one.reverse(String(1 + random(40)), String(900 + random(200)))
      for (const group of groups(one.shown(one.view)))
        expect(group.equity, `第 ${round} 轮`).toBeCloseTo(Number(one.view.balance) + group.pnl!, 6)
    }
  })
})

describe('行情断开', () => {
  it('写明价格停在几点几分几秒；还在走就不写', () => {
    const today = new Date()
    today.setHours(9, 5, 7, 0)
    expect(stoppedText(today.getTime())).toBe('价格停在 09:05:07')
    expect(stoppedText(null)).toBeNull()
  })
})

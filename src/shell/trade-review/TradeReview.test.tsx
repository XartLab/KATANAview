// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createLedger, createMemoryPort, type Trip } from '@katanaview/ledger'
import { BTC_PERP, T0, trade, usdt } from '@katanaview/ledger/testing'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, onTestFinished } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { chartMarks, LastExit, TradeReview, useTradeRows } from './TradeReview'

it('复盘、最近平仓和成交明细只读所选账户，账户清空后不回退到全库', async () => {
  let next = 0
  const ledger = createLedger({
    open: async () => createMemoryPort(),
    now: () => T0 + 24 * 3600_000,
    newId: () => 'record-' + ++next,
  })
  await ledger.ready
  onTestFinished(() => ledger.close())
  ledger.action({ type: 'instrument.upsert', spec: BTC_PERP }, 'ui')
  function account(name: string) {
    const { id } = ledger.action({ type: 'account.create', name, currency: 'USDT' }, 'ui') as { id: string }
    return { id, name }
  }
  const first = account('甲账户')
  const second = account('乙账户')
  const empty = account('丙账户')
  const close = (id: string, price: string) => {
    ledger.action(
      {
        type: 'trade.add',
        account: id,
        trades: [trade(1, 'buy', '1', '100'), trade(2, 'sell', '1', price, { fees: [usdt('0.25')] })],
      },
      'ui',
    )
    return (ledger.queryAll({ kind: 'trips', account: id }) as Trip[])[0]
  }
  const one = close(first.id, '127')
  const two = close(second.id, '143')

  function Page({ selected, trip }: { selected: typeof first | null; trip?: string }) {
    const rows = useTradeRows(ledger, selected?.id ?? null)
    return (
      <>
        {rows[0] && <LastExit row={rows[0]} onOpen={() => {}} />}
        <TradeReview
          ledger={ledger}
          rows={rows}
          accountName={selected?.name ?? null}
          connections={[]}
          trip={trip}
          onReturn={() => {}}
        />
      </>
    )
  }
  const render = (selected: typeof first | null, trip?: string) =>
    renderToStaticMarkup(
      <I18nProvider i18n={i18n}>
        <Page selected={selected} trip={trip} />
      </I18nProvider>,
    )
  const detail = render(first, one.id)
  for (const label of ['甲账户', '最近平仓', '单笔复盘', '本笔成交时间线', '26.75', '0.25 USDT', ...one.fillIds]) {
    expect(detail).toContain(label)
  }
  const switched = render(second, one.id)
  expect(switched).toContain('乙账户')
  expect(switched).toContain('已平仓 1 笔')
  expect(switched).toContain('42.75')
  expect(switched).not.toContain('单笔复盘')
  for (const id of one.fillIds) expect(switched).not.toContain(id)
  for (const id of two.fillIds) expect(switched).toContain(id)
  expect(render(empty)).toContain('丙账户还没有已平仓交易')
  const unselected = render(null, one.id)
  expect(unselected).toContain('未选择交易账户')
  expect(unselected).toContain('返回看盘')
  expect(unselected).not.toContain('最近平仓')
  expect(render({ id: '', name: '空账户' })).not.toContain('最近平仓')
})

it('平完以后单独卖掉零头：原来那步还是平仓，零头那步有方向和委托号', async () => {
  let next = 0
  const ledger = createLedger({
    open: async () => createMemoryPort(),
    now: () => T0 + 24 * 3600_000,
    newId: () => 'record-' + ++next,
  })
  await ledger.ready
  onTestFinished(() => ledger.close())
  const spot = { ...BTC_PERP, ref: 'BTCUSDT.BINANCE', kind: 'spot', qtyStep: '0.00001' } as const
  ledger.action({ type: 'instrument.upsert', spec: spot }, 'ui')
  const { id } = ledger.action({ type: 'account.create', name: '现货', currency: 'USDT' }, 'ui') as { id: string }
  const fee = { fees: [{ kind: 'commission', amount: '0.000001', currency: 'BTC' }] }
  const row = (n: number, side: 'buy' | 'sell', qty: string, extra = {}) =>
    trade(n, side, qty, '100', { instrument: spot.ref, orderId: `order${n}`, ...extra })
  const trades = [
    row(1, 'buy', '0.001', fee),
    row(2, 'sell', '0.00099'),
    row(3, 'buy', '0.001', fee),
    row(4, 'sell', '0.00099'),
    row(5, 'sell', '0.00001'),
  ]
  ledger.action({ type: 'trade.add', account: id, trades }, 'ui')
  const last = (ledger.queryAll({ kind: 'trips', account: id }) as Trip[]).find((trip) => trip.steps.length === 3)!
  function Page() {
    const rows = useTradeRows(ledger, id)
    return (
      <TradeReview ledger={ledger} rows={rows} accountName="现货" connections={[]} trip={last.id} onReturn={() => {}} />
    )
  }
  const html = renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <Page />
    </I18nProvider>,
  )
  for (const text of ['卖出平仓', '卖出零头', 'order4', 'order5']) expect(html).toContain(text)
  expect(html).not.toContain('卖出减仓')
})

it('价格图的成交标记：一张委托分几次成交只画一个，价格按量加权，开仓平仓各写各的', () => {
  const fill = (
    fillId: string,
    order: string,
    side: 'buy' | 'sell',
    effect: 'open' | 'close',
    price: string,
    qty: string,
  ) => ({
    fillId,
    order,
    side,
    effect,
    time: T0,
    price,
    qty,
    action: effect === 'open' ? '买入开仓' : fillId === 'f4' ? '卖出平仓' : '卖出减仓',
  })
  const trip = { id: 't', openTime: T0, closeTime: T0 + 1, avgEntry: '107.5', avgExit: '120', net: '-1' } as Trip
  const { markers, link } = chartMarks({ trip }, [
    fill('f1', 'o1', 'buy', 'open', '100', '1'),
    fill('f2', 'o1', 'buy', 'open', '110', '3'),
    fill('f3', 'o2', 'sell', 'close', '120', '2'),
    fill('f4', 'o2', 'sell', 'close', '120', '2'),
  ])
  expect(markers.map(({ price, text, count }) => [price, text, count])).toEqual([
    [107.5, '买入开仓', 2],
    [120, '卖出平仓', 2],
  ])
  expect(link).toMatchObject({ fromPrice: 107.5, toPrice: 120, profit: false })
})

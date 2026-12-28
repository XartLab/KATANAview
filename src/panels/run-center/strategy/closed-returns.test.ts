// SPDX-License-Identifier: AGPL-3.0-only
import { buildTrips, type TripFill } from '@katanaview/ledger'
import { fill, PERP, usdt } from '@katanaview/ledger/testing'
import { expect, it } from 'vite-plus/test'
import { closedReturns } from './closed-returns'

const trips = (fills: TripFill[]) => buildTrips(fills, PERP, { accountId: 'test', instrument: 'BTC' }, 'fifo', 'net')

it('四笔部分成交只计一次已平仓结果，手续费不按显示位数提前截断', () => {
  const [group] = closedReturns(
    trips([
      fill('f1', 'buy', '0.0144', '48215.8', 1, { fees: [usdt('0.34715376')] }),
      fill('f2', 'buy', '0.0063', '48215.7', 1, { fees: [usdt('0.15187946')] }),
      fill('f3', 'sell', '0.0205', '48375.1', 5, { fees: [usdt('0.49584478')] }),
      fill('f4', 'sell', '0.0002', '48375.2', 5, { fees: [usdt('0.00483752')] }),
    ]),
  )
  expect(group.trades).toHaveLength(1)
  expect(group.gross.toFixed()).toBe('3.29816')
  expect(group.fees.toFixed()).toBe('0.99971552')
  expect(group.net.toFixed()).toBe('2.29844448')
})

it('返佣抵扣费用，其他币种费用只列出，零毛利也保留这笔交易', () => {
  const [group] = closedReturns(
    trips([
      fill('f1', 'sell', '1', '100', 1, { fees: [usdt('-0.3'), { ...usdt('0.001'), currency: 'BTC' }] }),
      fill('f2', 'buy', '1', '100', 3, { fees: [usdt('0.2'), { ...usdt('0.002'), currency: 'BTC' }] }),
    ]),
  )
  expect(group.otherFees).toEqual([{ currency: 'BTC', amount: '0.003' }])
  expect(group.net.toFixed()).toBe('0.1')
  expect(group.gross.isZero()).toBe(true)
})

it('未平仓、期初持仓和缺开仓记录不作为已平仓业绩，多个计价币不合算', () => {
  const [open] = trips([fill('o1', 'buy', '1', '100', 1)])
  const [closed] = trips([fill('a1', 'buy', '1', '100', 1), fill('a2', 'sell', '1', '110', 2)])
  expect(closedReturns([open, { ...closed, flags: ['fromOpening'] }, { ...closed, flags: ['missingOpen'] }])).toEqual(
    [],
  )
  const groups = closedReturns([closed, { ...closed, id: 'usd', pnlCurrency: 'USD', pnl: '-7', net: '-7' }])
  expect(groups.map((g) => [g.currency, g.net.toFixed()])).toEqual([
    ['USDT', '10'],
    ['USD', '-7'],
  ])
})

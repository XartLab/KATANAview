// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { Trade } from '@katanaview/ledger'
import { replayEquity, replayBreakdown, type ReplaySource } from './equity-replay'
const owner = (id: string) => ({ kind: 'strategy' as const, name: id })
const meta = { rev: 0, deletedAt: null }
function trade(id: string, time: number, price: string): Trade {
  return {
    ...meta,
    id,
    accountId: 'a',
    instrument: 'X',
    time,
    price,
    qty: '1',
    seq: time,
    side: 'buy',
    kind: 'fill',
    fees: [],
    positionSide: null,
    orderId: null,
    execId: null,
    liquidity: null,
    effectHint: null,
    note: '',
    playbookId: null,
    batchId: 'sim',
    origin: 'ui',
    dedupeKey: null,
  }
}
const input: ReplaySource = {
  account: { id: 'a', costMethod: 'fifo', positionMode: 'netting' },
  capital: '1000',
  closing: false,
  currency: 'CNY',
  from: 0,
  to: 30,
  owner,
  specs: new Map([
    [
      'X',
      {
        ...meta,
        ref: 'X',
        kind: 'stock',
        base: 'X',
        quote: 'CNY',
        tickSize: '0.01',
        contractSize: '1',
        qtyStep: '1',
        allowShort: false,
      },
    ],
  ]),
  trades: [trade('A', 5, '100'), trade('B', 15, '105')],
  entries: [
    { kind: 'fee', currency: 'CNY', id: 'A', instrument: 'X', owner: owner('A'), time: 5, amount: '-1' },
    {
      kind: 'deposit',
      currency: 'CNY',
      id: 'd',
      instrument: null,
      owner: { kind: 'unknown', name: null },
      time: 20,
      amount: '200',
    },
  ],
  prices: new Map([
    [
      'X',
      new Map([
        [0, '98'],
        [10, '102'],
        [20, '106'],
        [30, '99'],
        [40, '200'],
      ]),
    ],
  ]),
}
it('回放逐笔归属，扣掉出入金，不读取未来收盘价，收尾现金正反可核对', () => {
  const p = replayEquity(input)
  expect(p.map((x) => x.snapshot.equity)).toEqual(['1000', '1001', '1206', '1192'])
  expect(p.map((x) => x.adjusted.toString())).toEqual(['1000', '1001', '1006', '992'])
  expect(replayEquity({ ...input, closing: true, capital: '1199' })).toEqual(p)
  const { rows, risk } = replayBreakdown(p, input.prices)
  expect(rows.map((r) => [r.key, r.net.toString()])).toEqual([
    ['strategy:A', '-2'],
    ['strategy:B', '-6'],
  ])
  expect(rows.reduce((n, r) => n + r.part!.contribution!, 0)).toBeCloseTo(risk!.risk)
  expect(replayBreakdown(p.slice(2), input.prices).rows.map((r) => r.net.toString())).toEqual(['-7', '-7'])
})
it('缺价不沿用旧价，不给跨策略的均价仓位强行归属', () => {
  const p = replayEquity({
    ...input,
    account: { ...input.account, costMethod: 'average' },
    prices: new Map([...input.prices, ['Y', new Map([[25, '3']])]]),
  })
  expect(p.map((x) => x.snapshot.time)).toEqual([0, 10, 20, 30])
  expect(p.at(-1)!.marks.get('')?.toString()).toEqual('-7')
})

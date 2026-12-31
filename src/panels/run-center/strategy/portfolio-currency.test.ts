import { expect, it } from 'vite-plus/test'
import { dec } from '@katanaview/ledger'
import { consolidatedPnl } from './portfolio-currency'

it('折算闭仓、费用、分红与资金费，不带入本金、已移除流水或范围外账户', () => {
  const summaries = new Map([
    ['a', { closedPnl: [{ amount: '70', currency: 'CNY' }], fees: [{ amount: '1', currency: 'CNY' }] }],
    ['b', { closedPnl: [{ amount: '10', currency: 'USDT' }], fees: [{ amount: '0.5', currency: 'USD' }] }],
  ])
  const flows = [
    { accountId: 'a', currency: 'CNY', amount: '10000', kind: 'deposit', deletedAt: null },
    { accountId: 'a', currency: 'CNY', amount: '1', kind: 'dividend', deletedAt: null },
    { accountId: 'a', currency: 'CNY', amount: '-100', kind: 'withdraw', deletedAt: null },
    { accountId: 'b', currency: 'USDT', amount: '-1', kind: 'funding', deletedAt: null },
    { accountId: 'b', currency: 'USDT', amount: '111', kind: 'interest', deletedAt: 1 },
  ] as const
  const rates = new Map([
    ['CNY', { from: 'ecb' as const, usd: dec('0.14') }],
    ['USDT', { from: 'spot' as const, usd: dec('0.97') }],
  ])
  const run = (unit: string, ids = ['a', 'b']) => consolidatedPnl(ids, summaries, [], flows, unit, () => rates)
  expect(run('USD').total?.toFixed()).toBe('18.03')
  expect(run('CNY', ['a']).total?.toFixed()).toBe('70')
  expect(run('USDT').total?.toFixed(4)).toBe('18.5876')
  rates.delete('USDT')
  expect(run('USD').total).toBeNull()
  expect(run('USD').unknown).toBe(1)
  expect(
    run('USD')
      .rows.find((r) => r.currency === 'USDT')
      ?.net?.toFixed(),
  ).toBe('9')
  expect(run('USD', ['missing']).unknown).toBe(1)
})

it('计入未平收益，缺价和断线时保留原币明细并停止合计', () => {
  const account = { id: 'a', code: 'A', index: 0, sim: null, name: 'paper', stale: false, mismatch: new Set<string>() }
  const summaries = new Map([['a', { closedPnl: [], fees: [{ currency: 'CNY', amount: '1' }] }]])
  const leg = { account, instrument: 'x', openPnl: '11', currency: 'CNY', stoppedAt: null }
  const read = (leaves: Parameters<typeof consolidatedPnl>[2]) =>
    consolidatedPnl(['a'], summaries, leaves, [], 'CNY', () => new Map())
  expect(read([leg]).total?.toFixed()).toBe('10')
  expect(read([leg, { ...leg, openPnl: null }]).total).toBeNull()
  expect(read([{ ...leg, account: { ...account, stale: true } }]).rows[0].net).toBeNull()
})

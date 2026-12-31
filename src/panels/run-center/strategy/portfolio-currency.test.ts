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

it('按正向、反向和交叉汇率逐项折算，不因浮盈缺价丢掉已知费用', () => {
  const rates = new Map([
    ['CNY', { from: 'venue' as const, usd: dec('0.125') }],
    ['EUR', { from: 'venue' as const, usd: dec('1.25') }],
  ])
  const account = { id: 'a', code: 'A', index: 0, sim: null, name: 'paper', stale: false, mismatch: new Set<string>() }
  const read = (currency: string, unit: string, openPnl: string | null = '16') => {
    const summaries = new Map([['a', { closedPnl: [{ currency, amount: '80' }], fees: [{ currency, amount: '8' }] }]])
    const leg = { account, instrument: 'x', openPnl, currency, stoppedAt: null }
    const flow = { accountId: 'a', currency, amount: '24', kind: 'dividend' as const, deletedAt: null }
    return consolidatedPnl(['a'], summaries, [leg], [flow], unit, () => rates).rows[0]
  }
  const values = (r: ReturnType<typeof read>) =>
    [r.converted.closed, r.converted.open, r.converted.fees, r.converted.income, r.value].map(
      (n) => n?.toFixed() ?? null,
    )
  expect(values(read('CNY', 'USD'))).toEqual(['10', '2', '1', '3', '14'])
  expect(values(read('USD', 'CNY'))).toEqual(['640', '128', '64', '192', '896'])
  expect(read('CNY', 'EUR').path).toEqual(['CNY', 'USD', 'EUR'])
  expect(values(read('CNY', 'EUR'))).toEqual(['8', '1.6', '0.8', '2.4', '11.2'])
  expect(values(read('CNY', 'USD', null))).toEqual(['10', null, '1', '3', null])
  expect(values(read('CNY', 'GBP'))).toEqual([null, null, null, null, null])
})

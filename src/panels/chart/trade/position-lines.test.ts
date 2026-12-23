// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import type { Account, AccountSource, InstrumentSpec, PositionRow } from '@katanaview/ledger'
import { entryPnlAt, pnlAt, protectionPnlAt, readOnlyLineId, readOnlyRows } from './position-lines'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

it('一档的预计盈亏按剩余量和合约乘数计算，距离仍以均价为基准，缺规格不写钱', () => {
  const held = row('a', '-100')
  const small = { ...spec, contractSize: '0.01' }
  expect(pnlAt('money', held, small, '103', '25').text).toBe('−0.75 USDT')
  expect(pnlAt('money', held, small, '97', '25').text).toBe('+0.75 USDT')
  expect(pnlAt('ticks', held, small, '103', '25').text).toBe('−6 跳')
  expect(pnlAt('money', held, undefined, '103', '25').text).toBe('—')
  expect(pnlAt('money', held, small, '103', '101').text).toBe('—')
})

// 图上画哪个账户的持仓（#349）：自动 / 指定、归档与回放账户不画；盈亏文字三种单位，手算。

const BTC = 'BTCUSDT-PERP.BINANCE'
const account = (
  id: string,
  createdAt: number,
  source: AccountSource = 'manual',
  archivedAt: number | null = null,
): Account => ({
  id,
  name: id,
  source,
  currency: 'USDT',
  positionMode: 'netting',
  costMethod: 'fifo',
  external: null,
  archivedAt,
  createdAt,
  rev: 0,
  deletedAt: null,
})
const row = (accountId: string, qty: string, avgPrice = '100', instrument = BTC): PositionRow => ({
  accountId,
  instrument,
  leg: 'net',
  qty,
  avgPrice,
  lots: [
    {
      id: `${accountId}-1`,
      direction: Number(qty) > 0 ? 'long' : 'short',
      qty: qty.replace('-', ''),
      price: avgPrice,
      time: 1,
    },
  ],
  realizedPnl: [],
  fees: [],
})
const spec: InstrumentSpec = {
  ref: BTC,
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.5',
  contractSize: '1',
  qtyStep: '0',
  allowShort: true,
  rev: 0,
  deletedAt: null,
}

describe('本机加密模拟盘保护线的净盈亏', () => {
  const paper: Account = {
    ...account('a', 1, 'paper'),
    paper: {
      market: 'crypto',
      initialCash: '1000',
      commissionRate: '0.001',
      commissionMin: '0',
      stampRate: '0',
      transferRate: '0',
      resets: 0,
      lastResetAt: null,
    },
  }
  it('未成交挂单与模拟持仓的净盈亏一致，拖动保护价和修改入场价都重算双边佣金', () => {
    const entry = {
      accountId: 'a',
      instrument: BTC,
      side: 'buy',
      price: '45270',
      stopPrice: null,
      qty: '0.003',
    } as const
    const contract = { ...spec, tickSize: '0.1', qtyStep: '0.001' }
    expect(entryPnlAt('money', entry, contract, 45648.7, paper)).toEqual({ text: '+0.86 USDT', tone: 'up' })
    expect(entryPnlAt('money', entry, contract, 44751.6, paper)).toEqual({ text: '-1.83 USDT', tone: 'down' })
    expect(entryPnlAt('money', { ...entry, price: '45370' }, contract, 45648.7, paper).text).toBe('+0.56 USDT')
    expect(entryPnlAt('money', entry, contract, 45300, paper)).toEqual({ text: '-0.18 USDT', tone: 'down' })
    expect(entryPnlAt('ticks', entry, contract, 45300, paper).text).toBe('+300 跳')
    expect(entryPnlAt('money', entry, contract, 45648.7, account('a', 1, 'replay')).text).toBe('+1.14 USDT')
  })

  it('与保护框统一，空单按单档剩余量扣开平两边佣金，现货和合约都按乘数折算', () => {
    expect(protectionPnlAt('money', row('a', '-2'), spec, 105, paper, '1')).toEqual({
      text: '-5.21 USDT',
      tone: 'down',
    })
    const small = { ...spec, contractSize: '0.01' }
    // 25 张 × 0.01，毛盈 0.75，开平佣金合计 0.05075。拖到 104 再重算。
    const held = row('a', '100')
    expect(protectionPnlAt('money', held, small, 103, paper, '25').text).toBe('+0.70 USDT')
    expect(protectionPnlAt('money', held, small, 104, paper, '25').text).toBe('+0.95 USDT')
    expect(protectionPnlAt('money', held, small, 103, paper).text).toBe('+2.80 USDT')
    expect(protectionPnlAt('money', row('a', '1'), { ...spec, kind: 'spot' }, 100.1, paper)).toEqual({
      text: '-0.10 USDT',
      tone: 'down',
    })
    expect(protectionPnlAt('money', held, small, 103, paper, '101').text).toBe('—')
    expect(protectionPnlAt('money', held, undefined, 103, paper).text).toBe('—')
  })

  it('跳数与百分比仍是距离，浮盈、回放与其他市场不套入加密账户费率', () => {
    const held = row('a', '2')
    expect(protectionPnlAt('ticks', held, spec, 103, paper, '1').text).toBe('+6 跳')
    expect(protectionPnlAt('percent', held, spec, 103, paper, '1').text).toBe('+3.00%')
    expect(protectionPnlAt('hidden', held, spec, 103, paper).text).toBe('')
    expect(pnlAt('money', held, spec, '103').text).toBe('+6.00 USDT')
    expect(protectionPnlAt('money', held, spec, 103, account('a', 1, 'replay'), '1').text).toBe('+3.00 USDT')
    expect(
      protectionPnlAt('money', held, spec, 103, { ...paper, paper: { ...paper.paper!, market: 'ashare' } }, '1').text,
    ).toBe('+3.00 USDT')
  })
})

describe('图上画哪个账户的仓位', () => {
  const accounts = [account('late', 20), account('early', 10), account('flat', 5), account('arch', 1, 'manual', 99)]
  const positions = [
    row('late', '2'),
    row('early', '-1'),
    row('flat', '0'),
    row('arch', '5'),
    row('late', '3', '90', 'ETH@x'),
  ]

  it('自动：有这个品种仓位的账户里建账最早的；平仓了（数量 0）、归档了、别的品种的都不算', () => {
    expect(readOnlyRows(accounts, positions, BTC, 'auto').map((r) => r.accountId)).toEqual(['early'])
  })

  it('模拟交易所账户下自动只显示本账户，不以其他持仓代替；指定账户不变', () => {
    expect(readOnlyRows(accounts, positions, BTC, 'auto', 'late').map((row) => row.accountId)).toEqual(['late'])
    expect(readOnlyRows(accounts, positions, BTC, 'auto', 'flat')).toEqual([])
    expect(readOnlyRows(accounts, positions, BTC, 'early', 'late').map((row) => row.accountId)).toEqual(['early'])
  })

  it('指定：只画指定的那个；它没有这个品种的仓位就什么都不画（不悄悄换成别的账户）', () => {
    expect(readOnlyRows(accounts, positions, BTC, 'late').map((r) => [r.accountId, r.qty])).toEqual([['late', '2']])
    expect(readOnlyRows(accounts, positions, BTC, 'flat')).toEqual([])
    expect(readOnlyRows(accounts, positions, BTC, 'gone')).toEqual([])
  })

  it('回放账户的仓位不在平时的图上画（它的价是回放时刻的）', () => {
    const replayAccounts = [account('r', 1, 'replay'), account('m', 2)]
    const held = [row('r', '1'), row('m', '4')]
    expect(readOnlyRows(replayAccounts, held, BTC, 'auto').map((r) => r.accountId)).toEqual(['m'])
    expect(readOnlyRows(replayAccounts, held, BTC, 'r')).toEqual([])
  })

  it('只读线的 id 按账户与腿区分，对冲账户两条腿各一条', () => {
    expect(readOnlyLineId(row('early', '-1'))).toBe('trade:ro:early:net')
  })
})

describe('一行仓位在某个价上的盈亏文字', () => {
  it('多 2 手 @100，现价 103：金额 +6.00 USDT（含合约乘数 1）、6 跳、+3.00%', () => {
    const held = row('a', '2')
    expect(pnlAt('money', held, spec, '103')).toEqual({ text: '+6.00 USDT', tone: 'up' })
    expect(pnlAt('ticks', held, spec, '103')).toEqual({ text: '+6 跳', tone: 'up' })
    expect(pnlAt('percent', held, spec, '103')).toEqual({ text: '+3.00%', tone: 'up' })
  })

  it('空 1 手 @100，现价 103：亏 3.00 USDT、6 跳、3.00%；合约乘数 0.01 时金额跟着缩', () => {
    const held = row('a', '-1')
    expect(pnlAt('money', held, spec, '103')).toEqual({ text: '−3.00 USDT', tone: 'down' })
    expect(pnlAt('ticks', held, spec, '103')).toEqual({ text: '−6 跳', tone: 'down' })
    expect(pnlAt('percent', held, spec, '103')).toEqual({ text: '−3.00%', tone: 'down' })
    expect(pnlAt('money', row('a', '100'), { ...spec, contractSize: '0.01' }, '103')).toEqual({
      text: '+3.00 USDT',
      tone: 'up',
    })
  })

  it('没有现价、没有品种规格（金额、跳数）时写「—」，不猜', () => {
    expect(pnlAt('money', row('a', '1'), spec, null)).toEqual({ text: '—', tone: null })
    expect(pnlAt('money', row('a', '1'), undefined, '103')).toEqual({ text: '—', tone: null })
    expect(pnlAt('ticks', row('a', '1'), undefined, '103')).toEqual({ text: '—', tone: null })
    expect(pnlAt('percent', row('a', '1'), undefined, '103')).toEqual({ text: '+3.00%', tone: 'up' })
  })
})

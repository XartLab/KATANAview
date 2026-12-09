// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnRefOf } from './cn-code'

// A 股代码写法归一（#2773）：datasets.lookup 拿它比对表里的格子与用户给的代码。
describe('A 股代码写法归一', () => {
  it.each([
    ['600519', '600519.XSHG'],
    ['sh600519', '600519.XSHG'],
    ['SH600519', '600519.XSHG'],
    ['sh.600519', '600519.XSHG'],
    ['600519.SH', '600519.XSHG'],
    ['600519.ss', '600519.XSHG'],
    ['600519.XSHG', '600519.XSHG'],
    [' 688981 ', '688981.XSHG'],
    ['510300', '510300.XSHG'],
    ['000001', '000001.XSHE'],
    ['000001.SH', '000001.XSHG'],
    ['sz000001', '000001.XSHE'],
    ['002594', '002594.XSHE'],
    ['300750.SZ', '300750.XSHE'],
    ['301236', '301236.XSHE'],
    ['159915', '159915.XSHE'],
    ['920799', '920799.BJSE'],
    ['830799', '830799.BJSE'],
    ['430047', '430047.BJSE'],
    ['bj920799', '920799.BJSE'],
    ['830799.BJ', '830799.BJSE'],
  ])('%s → %s', (input, ref) => {
    expect(cnRefOf(input)).toBe(ref)
  })

  it.each(['', 'BTCUSDT', '60051', '6005190', '123456', '600519.HK', 'BK0477', '贵州茅台', '2026-11-26'])(
    '不是 A 股代码的写法：%s → null',
    (input) => {
      expect(cnRefOf(input)).toBeNull()
    },
  )

  it('B 股按交易所认', () => {
    expect(cnRefOf('900901')).toBe('900901.XSHG')
    expect(cnRefOf('200596')).toBe('200596.XSHE')
  })
})

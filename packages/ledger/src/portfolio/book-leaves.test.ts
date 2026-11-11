// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { accountCode } from './book-leaves.ts'
import { priceMovePercent } from './money.ts'

// 叶行的规则（在途、可卖、市值、权重）的用例随仓位簿的聚合一起测，在 src/panels/ledger-tables/position-book.test.ts。

describe('账户短码', () => {
  it('按建立先后 A…Z、AA、AB', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(accountCode)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA'])
  })
})

describe('价差百分比', () => {
  it('（现价 − 均价）÷ 均价 × 100，多头价涨为正、空头价跌为正，不乘杠杆', () => {
    expect(priceMovePercent('2', '100', '102.5')?.toFixed()).toBe('2.5')
    expect(priceMovePercent('-1', '100', '99')?.toFixed()).toBe('1')
    expect(priceMovePercent('-1', '100', '110')?.toFixed()).toBe('-10')
  })

  it('没有现价、没有均价、持仓为 0、均价不是正数都算不出（null）', () => {
    expect(priceMovePercent('1', '100', null)).toBeNull()
    expect(priceMovePercent('1', null, '100')).toBeNull()
    expect(priceMovePercent('0', '100', '101')).toBeNull()
    expect(priceMovePercent('1', '0', '101')).toBeNull()
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { accountCode } from './book-leaves.ts'

// 叶行的规则（在途、可卖、市值、权重）的用例随仓位簿的聚合一起测，在 src/panels/ledger-tables/position-book.test.ts。

describe('账户短码', () => {
  it('按建立先后 A…Z、AA、AB', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(accountCode)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA'])
  })
})

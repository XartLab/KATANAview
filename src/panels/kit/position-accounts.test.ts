// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { isPositionLineAccount } from './position-accounts'

describe('持仓账户设置能选的账户', () => {
  it('手工 / 导入账户可选；归档的、回放账户（暂停或已结束但没归档的也一样）不可选', () => {
    expect(isPositionLineAccount({ archivedAt: null, source: 'manual' })).toBe(true)
    expect(isPositionLineAccount({ archivedAt: 5, source: 'manual' })).toBe(false)
    expect(isPositionLineAccount({ archivedAt: null, source: 'replay' })).toBe(false)
  })
})

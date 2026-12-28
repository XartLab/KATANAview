// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { accountChoices, isPositionLineAccount } from './position-accounts'

describe('仓位账户设置能选的账户', () => {
  it('手工 / 导入账户可选；归档的、回放账户（暂停或已结束但没归档的也一样）不可选', () => {
    expect(isPositionLineAccount({ archivedAt: null, source: 'manual' })).toBe(true)
    expect(isPositionLineAccount({ archivedAt: 5, source: 'manual' })).toBe(false)
    expect(isPositionLineAccount({ archivedAt: null, source: 'replay' })).toBe(false)
  })
})

describe('设置窗账户下拉列的账户', () => {
  const accounts = [
    { id: 'm', archivedAt: null, source: 'manual' as const },
    { id: 'r', archivedAt: null, source: 'replay' as const },
    { id: 'old', archivedAt: 5, source: 'manual' as const },
  ]
  it('仓位账户只列非回放、没归档的；成交与委托账户（#716）还列没归档的回放账户', () => {
    expect(accountChoices(accounts, 'position-lines').map((a) => a.id)).toEqual(['m'])
    expect(accountChoices(accounts, 'unarchived').map((a) => a.id)).toEqual(['m', 'r'])
  })
})

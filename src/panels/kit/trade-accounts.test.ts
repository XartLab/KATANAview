// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import { pickTradeAccount } from './trade-accounts'

const accounts = ['a', 'b'].map((id) => ({ id }) as Account)

describe('当前交易账户的选法（下单面板与盘口共用 prefs.tradeAccount，#1702）', () => {
  it('选过的在可选里就用它；没选过、不在可选里（断了、归档了）退回第一个；没有可选是 null', () => {
    expect(pickTradeAccount(accounts, 'b')?.id).toBe('b')
    expect(pickTradeAccount(accounts, '')?.id).toBe('a')
    expect(pickTradeAccount(accounts, 'gone')?.id).toBe('a')
    expect(pickTradeAccount([], 'b')).toBeNull()
  })
})

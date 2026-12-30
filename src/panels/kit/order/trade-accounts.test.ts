// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import { pickClickAccount, pickTradeAccount, waitingAccount } from './trade-accounts'

const accounts = ['a', 'b'].map((id) => ({ id }) as Account)

describe('当前交易账户的选法（下单面板与盘口共用 prefs.tradeAccount，#1702）', () => {
  it('选过的在可选里就用它；没选过、不在可选里（断了、归档了）退回第一个；没有可选是 null', () => {
    expect(pickTradeAccount(accounts, 'b')?.id).toBe('b')
    expect(pickTradeAccount(accounts, '')?.id).toBe('a')
    expect(pickTradeAccount(accounts, 'gone')?.id).toBe('a')
    expect(pickTradeAccount([], 'b')).toBeNull()
  })
})

it('点一下就下单的地方：选过的断了就停住，归档、删了、是回放的才退回第一个', () => {
  const live = { id: 'live', source: 'live', archivedAt: null } as Account
  const demo = { id: 'demo', source: 'sim', archivedAt: null } as Account
  const old = { id: 'old', source: 'paper', archivedAt: 1 } as Account
  const replay = { id: 'replay', source: 'replay', archivedAt: null } as Account
  const all = [live, demo, old, replay]
  expect(pickClickAccount([live], all, 'demo')).toBeNull()
  expect(waitingAccount([live], all, 'demo')?.id).toBe('demo')
  expect(pickClickAccount([live, demo], all, 'demo')?.id).toBe('demo')
  for (const picked of ['', 'old', 'gone', 'replay']) expect(pickClickAccount([live], all, picked)?.id).toBe('live')
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import { clickHold, pickClickAccount, pickTradeAccount } from './trade-accounts'

const accounts = ['a', 'b'].map((id) => ({ id }) as Account)

describe('当前交易账户的选法（下单面板与盘口共用 prefs.tradeAccount，#1702）', () => {
  it('选过的在可选里就用它；没选过、不在可选里（断了、归档了）退回第一个；没有可选是 null', () => {
    expect(pickTradeAccount(accounts, 'b')?.id).toBe('b')
    expect(pickTradeAccount(accounts, '')?.id).toBe('a')
    expect(pickTradeAccount(accounts, 'gone')?.id).toBe('a')
    expect(pickTradeAccount([], 'b')).toBeNull()
  })
})

it('点一下就下单的地方：选过的断了就停住；没选过又落到实盘先让人选', () => {
  const linked = { external: { provider: 'okx', ref: 'x' }, archivedAt: null }
  const live = { id: 'live', source: 'live', ...linked } as Account
  const demo = { id: 'demo', source: 'sim', ...linked } as Account
  const old = { id: 'old', source: 'paper', external: null, archivedAt: 1 } as Account
  const book = { id: 'book', source: 'import', external: null, archivedAt: null } as Account
  const replay = { id: 'replay', source: 'replay', external: null, archivedAt: null } as Account
  const all = [demo, live, old, book, replay]
  expect(clickHold([live], all, 'demo')).toEqual({ why: 'offline', account: demo })
  expect(pickClickAccount([live], all, 'demo')).toBeNull()
  expect(pickClickAccount([live, demo], all, 'demo')?.id).toBe('demo')
  // 没选过、归档、删了、是回放的：默认的模拟账户断了，不改用实盘
  for (const picked of ['', 'old', 'gone', 'replay']) {
    expect(pickClickAccount([demo, live], all, picked)?.id).toBe('demo')
    expect(clickHold([live], all, picked)).toEqual({ why: 'choose' })
    expect(pickClickAccount([live], all, picked)).toBeNull()
  }
  // 只有一个能下单的账户：不用选；导入的、归档的、回放的不算
  expect(pickClickAccount([live], [live, old, book, replay], '')?.id).toBe('live')
})

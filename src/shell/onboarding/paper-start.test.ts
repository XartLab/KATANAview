// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import type { ConsoleController } from '../../workspace/store'
import { arc } from './guide-line'
import { beside } from './FirstTrade'
import type { Market } from './onboarding-model'
import { ensurePaperAccounts, paperMarketsFor } from './paper-start'

const start = (chosen = '', positions: object[] = []) => {
  const opened: string[] = []
  const picked: string[] = []
  const controller = {
    execution: {
      openPaperAccount: async ({ market }: { market: string }) => {
        opened.push(market)
        return { ok: true, id: `new-${market}` }
      },
    },
    ledger: { query: () => positions },
    store: { state: { prefs: { tradeAccount: chosen } } },
    setTradeAccount: (id: string) => void picked.push(id),
  } as unknown as ConsoleController
  return { controller, opened, picked }
}
const pick = (...markets: Market[]) => new Set<Market>(markets)
const own = [{ id: 'mine', paper: { market: 'crypto' } }] as unknown as Account[]

describe('引导选了模拟账户', () => {
  it('缺哪种开哪种，外汇黄金跟数字货币用同一个', async () => {
    expect(paperMarketsFor(pick('crypto', 'forex', 'cn'))).toEqual(['crypto', 'ashare'])
    const { controller, opened, picked } = start()
    expect(await ensurePaperAccounts(controller, pick('cn', 'crypto'), [])).toBe('new-crypto')
    expect(opened).toEqual(['crypto', 'ashare'])
    expect(picked).toEqual(['new-crypto'])
  })

  it('已经有的不再开；选过下单账户的不换、不带', async () => {
    const fresh = start()
    expect(await ensurePaperAccounts(fresh.controller, pick('crypto'), own)).toBe('mine')
    expect(fresh.opened).toEqual([])
    const old = start('live-1')
    expect(await ensurePaperAccounts(old.controller, pick('crypto'), own)).toBeNull()
    expect(old.picked).toEqual([])
  })

  it('手里有仓位的不带；只做 A 股的不带', async () => {
    const holding = start('', [{ accountId: 'mine', qty: '1' }])
    expect(await ensurePaperAccounts(holding.controller, pick('crypto'), own)).toBeNull()
    expect(await ensurePaperAccounts(start().controller, pick('cn'), [])).toBeNull()
  })
})

it('线两头正好落在起点和终点上；提示左边放不下就放到目标上面', () => {
  const line = arc([10, 20], [500, 300])
  expect(line[0]).toEqual([10, 20])
  expect(line.at(-1)).toEqual([500, 300])
  expect(beside({ left: 400, top: 100, width: 80, height: 40 } as DOMRect, 200, 48)).toEqual({ left: 186, top: 96 })
  expect(beside({ left: 50, top: 100, width: 80, height: 40 } as DOMRect, 200, 48)).toEqual({ left: 50, top: 38 })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Account } from '@katanaview/ledger'
import type { ConsoleController } from '../../workspace/store'
import { arc } from './guide-line'
import { beside, onPaperDesk } from './FirstTrade'
import type { Market } from './onboarding-model'
import { ensurePaperAccounts, paperMarketsFor } from './paper-start'

const start = (chosen = '', accounts: object[] = [], positions: object[] = [], ok = true) => {
  const opened: string[] = []
  const picked: string[] = []
  const state = { prefs: { tradeAccount: chosen } }
  const list = [...accounts]
  const controller = {
    execution: {
      tradable: (account: Account) => !account.archivedAt,
      openPaperAccount: async ({ market }: { market: string }) => {
        opened.push(market)
        if (!ok) return { ok: false }
        list.push({ id: `new-${market}`, source: 'paper', paper: { market } })
        return { ok: true, id: `new-${market}` }
      },
    },
    ledger: { query: ({ kind }: { kind: string }) => (kind === 'accounts' ? list : positions) },
    store: { state },
    setTradeAccount: (id: string) => {
      picked.push(id)
      state.prefs.tradeAccount = id
    },
  } as unknown as ConsoleController
  return { controller, opened, picked, list, state }
}
const pick = (...markets: Market[]) => new Set<Market>(markets)
const mine = { id: 'mine', source: 'paper', paper: { market: 'crypto' } }
const live = { id: 'live', source: 'okx', external: { provider: 'okx' } }

describe('引导选了模拟账户', () => {
  it('缺哪种开哪种，外汇黄金跟数字货币用同一个；再来一次不重开', async () => {
    expect(paperMarketsFor(pick('crypto', 'forex', 'cn'))).toEqual(['crypto', 'ashare'])
    const { controller, opened, picked } = start()
    expect(await ensurePaperAccounts(controller, pick('cn', 'crypto'))).toEqual({ failed: false, guide: 'new-crypto' })
    await ensurePaperAccounts(controller, pick('cn', 'crypto'))
    expect(opened).toEqual(['crypto', 'ashare'])
    expect(picked).toEqual(['new-crypto'])
  })

  it('已经有的不再开；选过下单账户、或接了实盘的不换、不带', async () => {
    const fresh = start('', [mine])
    expect((await ensurePaperAccounts(fresh.controller, pick('crypto'))).guide).toBe('mine')
    expect(fresh.opened).toEqual([])
    const archived = start('', [{ ...mine, archivedAt: 1 }])
    expect((await ensurePaperAccounts(archived.controller, pick('crypto'))).guide).toBe('new-crypto')
    for (const old of [start('live', [mine, live]), start('', [mine, live])]) {
      expect((await ensurePaperAccounts(old.controller, pick('crypto'))).guide).toBeNull()
      expect(old.picked).toEqual([])
    }
  })

  it('手里有仓位的不带；只做 A 股的不带；没开成要说', async () => {
    const holding = start('', [mine], [{ accountId: 'mine', qty: '1' }])
    expect((await ensurePaperAccounts(holding.controller, pick('crypto'))).guide).toBeNull()
    expect((await ensurePaperAccounts(start().controller, pick('cn'))).guide).toBeNull()
    expect(await ensurePaperAccounts(start('', [], [], false).controller, pick('crypto'))).toEqual({
      failed: true,
      guide: null,
    })
  })

  it('提示只在下单面板正用着这个模拟账户时出现：换成实盘、或它断开退回实盘都收起', () => {
    const { controller, list, state } = start('mine', [mine, live])
    expect(onPaperDesk(controller, 'mine')).toBe(true)
    state.prefs.tradeAccount = 'live'
    expect(onPaperDesk(controller, 'mine')).toBe(false)
    expect(onPaperDesk(controller, 'live')).toBe(false)
    state.prefs.tradeAccount = 'mine'
    list.splice(0, 1, { ...mine, archivedAt: 1 })
    expect(onPaperDesk(controller, 'mine')).toBe(false)
  })
})

it('线两头正好落在起点和终点上；提示左边放不下就放到目标上面', () => {
  const line = arc([10, 20], [500, 300])
  expect(line[0]).toEqual([10, 20])
  expect(line.at(-1)).toEqual([500, 300])
  expect(beside({ left: 400, top: 100, width: 80, height: 40 } as DOMRect, 200, 48)).toEqual({ left: 186, top: 96 })
  expect(beside({ left: 50, top: 100, width: 80, height: 40 } as DOMRect, 200, 48)).toEqual({ left: 50, top: 38 })
})

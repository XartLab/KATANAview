// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { rowsByBook, type Account, type PositionRow } from '@katanaview/ledger'
import { clientOrderIdOf } from '@katanaview/execution'
import '../src/i18n/test-locale'
import type { ExecutionClient, FlattenResult } from '../src/execution/client'
import { INLINE_REF, createInlineOkx } from '../packages/service/src/dev/okx-inline-rig.ts'
import { until } from '../packages/service/src/dev/okx-rig.ts'
import {
  askedAgain,
  planClose,
  runClose,
  runPartial,
  uniqueLegs,
  type CloseAction,
} from '../src/panels/ledger-tables/position-close'
import type { CloseLeg } from '../src/panels/ledger-tables/position-book'

// 确认框里写的数量 = 假 OKX 实际收到的数量：真的服务、真的计划与发送，仓位组合随机。
// 前端和服务互相不能引用，两边一起跑的放这里。

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kv-close-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function dice(seed: number) {
  let state = seed
  return (limit: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return (state >>> 16) % limit
  }
}

describe('确认的数量就是发出去的数量', () => {
  it.each(Array.from({ length: 24 }, (_, index) => index + 1))('随机组合 %i', async (seed) => {
    const roll = dice(seed * 7919)
    const okx = createInlineOkx(clientOrderIdOf)
    const s = await okx.start(join(dir, 'ledger.sqlite'))
    const account = () => [...s.records.accounts.values()].find((item) => item.external) as Account
    const hold = (size: number, tdMode: string) => {
      const order = { sz: String(Math.abs(size)), tdMode }
      if (size !== 0) okx.fill(okx.place(size > 0 ? 'buy' : 'sell', order), Math.abs(size))
    }
    await until(() => s.manager.status().link === 'live' && account() !== undefined, '连上')
    hold(roll(7) - 3, 'cross')
    hold(roll(7) - 3, 'isolated')
    if (okx.books.cross === 0 && okx.books.isolated === 0) hold(2, 'isolated')
    const legs = (): CloseLeg[] =>
      rowsByBook([account()], [] as PositionRow[])
        .filter((row) => row.instrument === INLINE_REF)
        .map(({ accountId, instrument, leg, mode, qty }) => ({ accountId, instrument, leg, mode, qty }))
    const shown = () => legs().map((leg) => `${leg.mode} ${leg.qty}`)
    const real = () =>
      (['cross', 'isolated'] as const).flatMap((mode) => (okx.books[mode] ? [`${mode} ${okx.books[mode]}`] : []))
    await until(() => shown().join() === real().join(), '每份各一行')

    const send = (op: 'position.close' | 'position.reverse') => (id: string, instrument: string, what: object) =>
      s.request(op, { account: id, instrument, ...what })
    const execution = {
      close: send('position.close'),
      reverse: send('position.reverse'),
      flatten: (targets: unknown) => s.request('position.flatten', { targets }),
    } as unknown as ExecutionClient
    const confirm = (picked: readonly CloseLeg[], action: CloseAction, part?: string) => {
      const plans = planClose(picked, action, new Map([[account().id, account()]]), {
        accountId: null,
        tradable: () => true,
      })
      const sent = plans.map(({ side, qty, leg }) => ({ side, qty: Number(part ?? qty), mode: leg.mode }))
      const result: Promise<FlattenResult> = part
        ? runPartial(execution, plans[0], part)
        : runClose(execution, action, plans).then((done) => done.result)
      return { sent, result }
    }
    /** 假 OKX 收到的，每个方向、每份各加起来。 */
    const received = () => {
      const totals = new Map<string, number>()
      for (const event of okx.events) {
        const [kind, , side, qty, mode = 'cross'] = event.split(' ')
        if (kind === 'submit') totals.set(`${side} ${mode}`, (totals.get(`${side} ${mode}`) ?? 0) + Number(qty))
      }
      return [...totals].map(([key, qty]) => `${key} ${qty}`).sort()
    }
    const written = (sent: ReturnType<typeof confirm>['sent']) =>
      sent.map(({ side, mode, qty }) => `${side} ${mode} ${qty}`).sort()

    const all = uniqueLegs(legs())
    const one = [all[roll(all.length)]]
    const way = roll(4)
    const size = Math.abs(Number(one[0].qty))
    let picked = way === 0 ? all : one
    const action: CloseAction = way === 1 ? 'reverse' : 'close'
    const part = way === 2 && size > 1 ? String(1 + roll(size - 1)) : undefined
    okx.events.length = 0
    // 一半的时候：确认框开着，仓位在 OKX 那边变了
    if (roll(2) === 0) {
      hold(Number(one[0].qty) > 0 ? 1 : -1, one[0].mode!)
      okx.events.length = 0
      const stale = await confirm(picked, action, part).result
      const again = askedAgain(picked, stale)
      expect(again, JSON.stringify(stale)).not.toBeNull()
      expect(received()).toEqual([])
      picked = again!
    }
    const { sent, result } = confirm(picked, action, part)
    const done = await result
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true })
    await until(() => received().join() === written(sent).join(), `收到的跟写的一样：${written(sent).join()}`)
    s.close()
  })
})

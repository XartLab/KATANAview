// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { rowsByBook, type Account, type PositionRow } from '@katanaview/ledger'
import { clientOrderIdOf } from '@katanaview/execution'
import '../src/i18n/test-locale'
import type { ExecutionClient, FlattenResult } from '../src/execution/client'
import {
  INLINE_REF,
  INLINE_SPOT,
  INLINE_SPOT_REF,
  createInlineOkx,
} from '../packages/service/src/dev/okx-inline-rig.ts'
import { until } from '../packages/service/src/dev/okx-rig.ts'
import {
  askedAgain,
  planClose,
  runClose,
  runPartial,
  uniqueLegs,
  withPreview,
  type CloseAction,
} from '../src/panels/ledger-tables/position-close'
import { mostOf, saleOf, type SpotAsk } from '../src/panels/ledger-tables/use-spot-sale'
import type { CloseLeg } from '../src/panels/ledger-tables/position-book'

// 确认框里写的「平多少、撤哪几张」= 假 OKX 收到的全部请求：真的服务、真的计划与发送，仓位和挂单随机。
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

const SIZES = ['cross', 'isolated'] as const

describe('确认框里写的就是假 OKX 收到的', () => {
  const COUNT = Number(process.env.KV_SEEDS ?? 24)
  const seeds = (from: number) => Array.from({ length: COUNT }, (_, index) => index + from)
  const events = (okx: ReturnType<typeof createInlineOkx>, kind: 'cancel' | 'submit') =>
    [...new Set(okx.events.filter((event) => event.startsWith(`${kind} `)))].map((event) =>
      event.slice(kind.length + 1),
    )

  it.each(seeds(1))('永续：平多少、撤哪几张，随机组合 %i', async (seed) => {
    const roll = dice(seed * 7919)
    const hedge = roll(3) === 0
    const okx = createInlineOkx(clientOrderIdOf, { hedge })
    const s = await okx.start(join(dir, 'ledger.sqlite'))
    const account = () => [...s.records.accounts.values()].find((item) => item.external) as Account
    /** 开仓：双向持仓按正负分到多、空两条腿。 */
    const hold = (size: number, tdMode: string) => {
      const posSide = hedge ? { posSide: size > 0 ? 'long' : 'short' } : {}
      const order = { sz: String(Math.abs(size)), tdMode, ...posSide }
      if (size !== 0) okx.fill(okx.place(size > 0 ? 'buy' : 'sell', order), Math.abs(size))
    }
    await until(() => s.manager.status().link === 'live' && account() !== undefined, '连上')
    for (const mode of SIZES) {
      if (hedge) {
        hold(roll(4), mode)
        hold(-roll(4), mode)
      } else hold(roll(7) - 3, mode)
    }
    const empty = hedge ? Object.values(okx.legs).every((size) => size === 0) : !okx.books.cross && !okx.books.isolated
    if (empty) hold(2, 'isolated')
    const legs = (): CloseLeg[] =>
      rowsByBook([account()], [] as PositionRow[])
        .filter((row) => row.instrument === INLINE_REF)
        .map(({ accountId, instrument, leg, mode, qty }) => ({ accountId, instrument, leg, mode, qty }))
    const real = () =>
      hedge
        ? Object.entries(okx.legs)
            .filter(([, size]) => size !== 0)
            .map(([key, size]) => `${key.replace('|', ' ')} ${key.endsWith('short') ? -size : size}`)
        : SIZES.flatMap((mode) => (okx.books[mode] ? [`${mode} net ${okx.books[mode]}`] : []))
    const shown = () => legs().map((leg) => `${leg.mode} ${leg.leg} ${leg.qty}`)
    await until(() => shown().sort().join() === real().sort().join(), `每份各一行 ${real().join()}`)
    /** 每一份随便挂几张：开仓的、反方向的、止损；有没有仓位都挂。 */
    const rest = () => {
      const side = roll(2) === 0 ? 'buy' : 'sell'
      const posSide = hedge ? { posSide: roll(2) === 0 ? 'long' : 'short' } : {}
      const stop = roll(3) === 0
      okx.place(side, {
        tdMode: SIZES[roll(2)],
        sz: String(1 + roll(3)),
        px: String(50 + roll(100)),
        ...posSide,
        ...(stop ? { ordType: 'stop' } : {}),
        ...(!hedge && roll(2) === 0 ? { reduceOnly: 'true' } : {}),
      })
    }
    for (let count = roll(7); count > 0; count -= 1) rest()

    const execution = {
      previewClose: async (targets: object[]) =>
        ((await s.request('position.preview', { targets })) as { legs?: unknown }).legs,
      close: (id: string, instrument: string, what: object) =>
        s.request('position.close', { account: id, instrument, ...what }),
      reverse: (id: string, instrument: string, what: object) =>
        s.request('position.reverse', { account: id, instrument, ...what }),
      flatten: (targets: unknown) => s.request('position.flatten', { targets }),
    } as unknown as ExecutionClient
    const confirm = (picked: readonly CloseLeg[], action: CloseAction, part?: string) => {
      const plans = planClose(picked, action, new Map([[account().id, account()]]), {
        accountId: null,
        tradable: () => true,
      })
      const written = plans.map(
        ({ side, qty, leg }) =>
          `${side} ${Number(part ?? qty)}${leg.mode === 'isolated' ? ' isolated' : ''}${leg.leg === 'net' ? '' : ` ${leg.leg}`}`,
      )
      const drops = part ? [] : plans.flatMap(({ leg }) => leg.orders!.map(({ id }) => id))
      const result: Promise<FlattenResult> = part
        ? runPartial(execution, plans[0], part)
        : runClose(execution, action, plans).then((done) => done.result)
      return { written, drops, result }
    }
    /** 收到的下单，每个方向、每份各加起来（反手是平一张、开一张）。 */
    const received = () => {
      const totals = new Map<string, number>()
      for (const event of okx.events) {
        const [kind, , side, qty, ...book] = event.split(' ')
        const key = [side, ...book].join(' ')
        if (kind === 'submit') totals.set(key, (totals.get(key) ?? 0) + Number(qty))
      }
      return [...totals].map(([key, qty]) => key.replace(/^\S+/, (side) => `${side} ${qty}`)).sort()
    }

    const all = uniqueLegs(legs())
    const one = [all[roll(all.length)]]
    const way = roll(4)
    const size = Math.abs(Number(one[0].qty))
    const action: CloseAction = way === 1 && !hedge ? 'reverse' : 'close'
    const part = way === 2 && size > 1 ? String(1 + roll(size - 1)) : undefined
    let picked = await withPreview(execution, way === 0 ? all : one)
    okx.events.length = 0
    // 一半的时候：确认框开着，仓位在 OKX 那边变了，或者又挂了一张
    if (roll(2) === 0) {
      const { mode, leg } = one[0]
      const long = Number(one[0].qty) > 0
      if (part || roll(2) === 0) hold(long ? 1 : -1, mode!)
      else okx.place('buy', { tdMode: mode, ...(leg === 'net' ? {} : { posSide: leg }) })
      okx.events.length = 0
      const stale = await confirm(picked, action, part).result
      const again = askedAgain(picked, stale)
      expect(again, JSON.stringify(stale)).not.toBeNull()
      expect(okx.events).toEqual([])
      picked = again!
    }
    const before = okx.resting().map((order) => order.ordId)
    const { written, drops, result } = confirm(picked, action, part)
    const done = await result
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true })
    expect(done).not.toHaveProperty('leftover')
    await until(
      () => received().join() === written.sort().join(),
      `收到的跟写的一样：${written.join()} / ${received()}`,
    )
    expect(events(okx, 'cancel').sort()).toEqual([...drops].sort())
    const left = okx.resting().map((order) => order.ordId)
    expect(left).toEqual(before.filter((id) => !drops.includes(id)))
    s.close()
  })

  it.each(seeds(1001))('现货：卖多少、先撤哪几张，随机组合 %i', async (seed) => {
    const roll = dice(seed * 7919)
    const okx = createInlineOkx(clientOrderIdOf)
    okx.coins.total = roll(6)
    const s = await okx.start(join(dir, 'ledger.sqlite'))
    const account = () => [...s.records.accounts.values()].find((item) => item.external) as Account
    await until(() => s.manager.status().link === 'live' && account() !== undefined, '连上')
    okx.tradeSpot('buy', 3 + roll(4))
    for (let count = roll(4); count > 0; count -= 1)
      okx.place(roll(4) === 0 ? 'buy' : 'sell', { instId: roll(3) === 0 ? 'ETH-USDC' : INLINE_SPOT, px: '3000' })
    await until(() => [...s.records.trades.values()].length === 1, '买入进了台账')
    okx.events.length = 0
    const close = (spot?: object) =>
      s.request('position.close', { account: account().id, instrument: INLINE_SPOT_REF, ...(spot ? { spot } : {}) })
    const askOf = (result: unknown) => (result as { ask: SpotAsk }).ask
    let ask = askOf(await close())
    const cancel = roll(3) > 0
    if (roll(2) === 0) {
      okx.place('sell', { instId: INLINE_SPOT, px: '3000' })
      ask = askOf(await close(saleOf(ask, '1', cancel)))
      expect(okx.events).toEqual([])
    }
    const most = Number(mostOf(ask, cancel))
    const qty = String(1 + roll(most))
    const before = okx.resting().map((order) => order.ordId)
    const total = okx.coins.total
    const done = await close(saleOf(ask, qty, cancel))
    expect(done, JSON.stringify([ask, done])).toMatchObject({ ok: true })
    await until(() => events(okx, 'submit').length > 0, '卖出')
    expect(events(okx, 'submit')).toEqual([`${INLINE_SPOT} sell ${qty}`])
    const drops = cancel ? ask.orders.map(({ id }) => id) : []
    expect(events(okx, 'cancel').sort()).toEqual([...drops].sort())
    expect(okx.resting().map((order) => order.ordId)).toEqual(before.filter((id) => !drops.includes(id)))
    expect(okx.coins.total).toBe(total - Number(qty))
    s.close()
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '@katanaview/market/wire/message'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { cleanup, lane, start, stop, T0, tradingState, trader, cid, SIM1 } from './test-support.ts'
import { openTradingStore } from './store.ts'

// 存储与重启（0029 第 7 节）：测试车道的库落在临时目录（车道号从 lane-1 数起，所以关掉再起的第二轮接着第一轮的库）。
// 进程被强杀、第二个进程占同一个目录的验收在 trading-process.test.ts（要真进程）。

let dir = ''
const file = () => join(dir, 'lane-1.sqlite')

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'katana-trading-storage-'))
})
afterEach(async () => {
  await cleanup()
  await rm(dir, { recursive: true, force: true })
})

/** 服务停着时直接改库文件（模拟库里的内容坏了）。 */
function edit(sql: string) {
  const db = new DatabaseSync(file())
  try {
    db.exec(sql)
  } finally {
    db.close()
  }
}

const LOCKED = { ok: false, code: 'locked' }
const LEDGER = { ok: false, code: 'ledger' }

describe('关掉再起，状态原样（第 7 节的表）', () => {
  it('交易锁、限额、待生效的放宽（冷却时间不重置）、待确认队列都在；过了 1 小时的待确认订单标作废', async () => {
    const first = await start({ dataDir: dir })
    const t = await trader(first.port)
    await t.fill('buy', '1')
    const submitted = await t.agent.request('pending.submit', {
      cid: cid(),
      request: t.order('sell', '0.5'),
      note: '减仓',
      agent: 'agent:test',
    })
    expect(submitted).toMatchObject({ ok: true })
    await t.lock(true)
    const limit = (value: string) => ({
      type: 'limit.set',
      limit: { kind: 'dailyLoss', accountId: t.account, value, action: 'lock' },
      confirmed: true,
    })
    expect(await t.cmd('risk.action', { action: limit('500') })).toMatchObject({ ok: true, effect: 'applied' })
    // 放宽：旧限额继续管用，新的进「待生效」，24 小时冷却后才能确认
    expect(await t.cmd('risk.action', { action: limit('1000') })).toMatchObject({ ok: true, effect: 'pending' })
    const risk = t.ui.watch('risk.watch')
    await risk.until(() => risk.items.length > 0)
    const view = (risk.items.at(-1) as { view: { limits: { value: string }[]; pending: { confirmableAt: number }[] } })
      .view
    expect(view.limits.map((item) => item.value)).toEqual(['500'])
    const confirmableAt = view.pending[0].confirmableAt
    expect(confirmableAt).toBe(T0 + 24 * 3_600_000)
    const account = t.account
    const at = t.at()
    await stop(first.service)

    // 第二轮：10 分钟以后
    const second = await start({ dataDir: dir })
    const later = await lane(second.port, T0 + 600_000)
    const state = await tradingState(later.ui)
    expect(state.locked.locked).toBe(true)
    expect(state.storage).toEqual({ state: 'ok', reasons: [] })
    expect(state.pending.map((item) => item.state)).toEqual(['pending'])
    const risk2 = later.ui.watch('risk.watch')
    await risk2.until(() => risk2.items.length > 0)
    const view2 = (
      risk2.items.at(-1) as { view: { limits: { value: string }[]; pending: { confirmableAt: number }[] } }
    ).view
    expect(view2.limits.map((item) => item.value)).toEqual(['500'])
    expect(view2.pending.map((item) => item.confirmableAt)).toEqual([confirmableAt])
    expect(account).toBeTruthy()
    expect(at).toBeGreaterThan(T0 - 3_600_000)
    await stop(second.service)

    // 第三轮：3 小时以后，待确认订单早过了 1 小时
    const third = await start({ dataDir: dir })
    const muchLater = await lane(third.port, T0 + 3 * 3_600_000)
    expect((await tradingState(muchLater.ui)).pending.map((item) => item.state)).toEqual(['expired'])
  })
})

describe('库读不出来：不静默放行', () => {
  it('库文件不是数据库：交易模块 unreadable，所有写命令回 ledger，原文件不动', async () => {
    const garbage = Buffer.from('this is not a database '.repeat(200))
    await writeFile(file(), garbage)
    const { port } = await start({ dataDir: dir })
    const l = await lane(port)
    const state = await tradingState(l.ui)
    expect(state.storage.state).toBe('unreadable')
    expect(state.storage.reasons.map(textOf).join()).toContain('读不出来')
    const order = { account: 'a', instrument: SIM1, side: 'buy', type: 'market', qty: '1' }
    expect(await l.ui.request('order.place', { cid: cid(), request: order })).toMatchObject(LEDGER)
    expect(await l.ui.request('lock.set', { cid: cid(), locked: false })).toMatchObject(LEDGER)
    expect(await l.ui.request('order.check', { request: order })).toMatchObject(LEDGER)
    expect(
      await l.agent.request('pending.submit', { cid: cid(), request: order, note: 'x', agent: 'agent:test' }),
    ).toMatchObject(LEDGER)
    // 不覆盖原文件：留给人去看、去备份
    expect((await readFile(file())).equals(garbage)).toBe(true)
  })

  it('库读不出来时 ledger.watch：首推先 reset 再 synced(0)，带 since 重订的旧镜像也被清掉', async () => {
    await writeFile(file(), Buffer.from('this is not a database '.repeat(200)))
    const { port } = await start({ dataDir: dir })
    const l = await lane(port)
    for (const params of [{}, { since: 7 }]) {
      const watch = l.ui.watch('ledger.watch', params)
      await watch.until(() => watch.items.some((item) => (item as { type: string }).type === 'synced'))
      expect(watch.items).toEqual([{ type: 'reset' }, { type: 'synced', rev: 0 }])
      watch.close()
    }
  })

  it('schema 版本对不上：同样 unreadable，写命令被拒', async () => {
    const made = openTradingStore({ path: file() })
    made.close()
    edit("UPDATE meta SET value='99' WHERE key='schema'")
    const { port } = await start({ dataDir: dir })
    const l = await lane(port)
    const state = await tradingState(l.ui)
    expect(state.storage.state).toBe('unreadable')
    expect(state.storage.reasons.map(textOf).join()).toContain('schema')
    expect(
      await l.ui.request('order.place', {
        cid: cid(),
        request: { account: 'a', instrument: SIM1, side: 'buy', type: 'market', qty: '1' },
      }),
    ).toMatchObject(LEDGER)
  })

  it('台账格式对不上：台账只读，写命令被拒，trading.watch 写明', async () => {
    const first = await start({ dataDir: dir })
    const t = await trader(first.port)
    const account = t.account
    await stop(first.service)
    edit("UPDATE meta SET value='999' WHERE key='ledger_format'")
    const second = await start({ dataDir: dir })
    const l = await lane(second.port)
    const state = await tradingState(l.ui)
    expect(state.storage.state).toBe('unreadable')
    expect(state.storage.reasons.map(textOf).join()).toContain('旧格式')
    expect(
      await l.ui.request('order.place', {
        cid: cid(),
        request: { account, instrument: SIM1, side: 'buy', type: 'market', qty: '1' },
      }),
    ).toMatchObject(LEDGER)
  })

  it('交易锁的内容读不出来：按锁着处理，增加敞口的拒，减仓放行；人明确解锁才恢复', async () => {
    const first = await start({ dataDir: dir })
    const before = await trader(first.port)
    await before.fill('buy', '1')
    const { account } = before
    const at = before.at()
    await stop(first.service)
    edit("INSERT OR REPLACE INTO kv(key, value) VALUES ('katana.console.trade-lock', 'garbage')")

    const second = await start({ dataDir: dir })
    const t = await trader(second.port, { account, at })
    const state = await tradingState(t.ui)
    expect(state.locked.locked).toBe(true)
    expect(state.storage.state).toBe('unreadable')
    expect(await t.net()).toBeCloseTo(1)
    expect(await t.place(t.order('buy', '1'))).toMatchObject(LOCKED)
    expect(await t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() }))).toMatchObject(LOCKED)
    // 减仓放行：真的成交了
    expect(await t.cmd('position.close', { account, instrument: SIM1 })).toMatchObject({ ok: true })
    await t.advance()
    expect(await t.net()).toBeCloseTo(0)
    // 人明确解锁：覆盖掉读不出来的内容
    expect(await t.lock(false)).toEqual({ ok: true })
    expect((await tradingState(t.ui)).locked.locked).toBe(false)
    expect(await t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() }))).toMatchObject({ ok: true })
  })

  it('风控存储的内容读不出来：增加敞口的拒，减仓放行，写限额被拒；人明确重置以后才恢复', async () => {
    const first = await start({ dataDir: dir })
    const before = await trader(first.port)
    await before.fill('buy', '1')
    const { account } = before
    const at = before.at()
    await stop(first.service)
    edit("INSERT OR REPLACE INTO kv(key, value) VALUES ('katana.console.risk.v1', '{broken')")

    const second = await start({ dataDir: dir })
    const t = await trader(second.port, { account, at })
    expect((await tradingState(t.ui)).storage.state).toBe('unreadable')
    expect(await t.place(t.order('buy', '1'))).toMatchObject(LOCKED)
    expect(
      await t.cmd('risk.action', {
        action: {
          type: 'limit.set',
          limit: { kind: 'dailyLoss', accountId: account, value: '500', action: 'lock' },
          confirmed: true,
        },
      }),
    ).toMatchObject({ ok: false })
    expect(await t.cmd('position.close', { account, instrument: SIM1 })).toMatchObject({ ok: true })
    await t.advance()
    expect(await t.net()).toBeCloseTo(0)
    // 人明确重置：之后读得出来，增加敞口的单不再被这条拦
    expect(await t.cmd('risk.reset')).toEqual({ ok: true })
    expect((await tradingState(t.ui)).storage).toEqual({ state: 'ok', reasons: [] })
    expect(await t.place(t.order('buy', '1', { type: 'limit', price: t.limitBelow() }))).toMatchObject({ ok: true })
  })
})

describe('测试车道的库互不影响', () => {
  it('不给数据目录时每条车道各一个内存库：A 车道的锁，B 车道看不到', async () => {
    const { port } = await start()
    const a = await trader(port)
    const b = await lane(port)
    await a.lock(true)
    expect((await tradingState(a.ui)).locked.locked).toBe(true)
    expect((await tradingState(b.ui)).locked.locked).toBe(false)
  })
})

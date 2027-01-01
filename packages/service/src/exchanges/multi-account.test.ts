// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, Order } from '@katanaview/ledger'
import type { AccountEvent, AccountState } from '@katanaview/market/wire/account'
import { textOf } from '@katanaview/market/wire/message'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { FAKE_CREDENTIALS, type FakeAccount } from '../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { until } from '../dev/okx-rig.ts'
import { createTrading, type Trading } from '../trading/ops.ts'
import { createLiveSources, type LiveSources } from './okx/live.ts'

// 同时连两个 OKX 账户（multi-account.ts）：账户管理器 → 网关 → 台账，对着假 OKX 的两个账户。
// 假 OKX 只证明按这套格式签名、读写，对了，不证明「OKX 真是这套」。

const BTC = 'BTCUSDT-PERP.OKX'
const UID_A = '7700123456'
const UID_B = '8800654321'
const SECOND = {
  apiKey: 'FAKEKEY-second-bbbb-cccc-0123456789',
  apiSecret: 'FAKESECRET-second-0123456789abcdef',
  passphrase: 'FakePass-Second-9',
}
const first = { provider: 'okx' as const, env: 'demo' as const, credentials: FAKE_CREDENTIALS }
const second = { provider: 'okx' as const, env: 'demo' as const, credentials: SECOND }

let fake: FakeOkx | null = null
let live: LiveSources | null = null
let abort: AbortController | null = null
let dir: string | null = null
let ledger: Trading | null = null
function shut() {
  abort?.abort()
  ledger?.close()
  live?.close()
  abort = ledger = live = null
}
afterEach(async () => {
  shut()
  await fake?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
  fake = dir = null
})

/** 两个账户的假 OKX；b 是第二个账户。 */
async function exchange() {
  fake = await startFakeOkx()
  const a = fake.account
  const b = fake.addAccount(SECOND, UID_B)
  for (const account of [a, b]) {
    account.setConfig({ perm: 'read_only,trade' })
    account.seedHolding()
  }
  return { a, b }
}

/** 起一份本机服务；同一个保险箱和台账文件起第二次就是「重启」。 */
async function serve(vault: ReturnType<typeof createMemoryVault>, path = ':memory:') {
  live = createLiveSources({
    rest: { baseUrl: fake!.url },
    stream: { wsUrl: fake!.wsUrl, reconnectMs: 20, log: () => {} },
    account: { baseUrl: fake!.url, wsUrl: fake!.wsUrl },
    vault,
    trading: (scope, venues) => (ledger = createTrading({ scope, path, venues, replayVenues: ['okx'] })),
  })
  const scope = live.hub.scope(MAIN_PRINCIPAL)!
  const trading: Trading = scope.trading!
  await trading.ready
  abort = new AbortController()
  const call = { role: 'ui' as const, signal: abort.signal, fail: () => {} }
  const records = {
    accounts: new Map<string, Account>(),
    orders: new Map<string, Order>(),
    trades: new Map<string, unknown>(),
  }
  trading.host.stream('ledger.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') for (const map of Object.values(records)) map.clear()
        if (item.type !== 'record') continue
        const map = (records as Record<string, Map<string, unknown>>)[item.kind]
        if (!map) continue
        const record = item.record as { id: string; deletedAt?: number | null }
        if (record.deletedAt) map.delete(record.id)
        else map.set(record.id, item.record)
      }
    },
  } as never)
  let n = 0
  const send = (op: string, params: Record<string, unknown> = {}) =>
    trading.host.request(op as never, { cid: `cid-${(n += 1)}`, ...params }, call) as Promise<{
      ok: boolean
      code?: string
      message?: unknown
    }>
  const ledgerAccount = (uid: string) =>
    [...records.accounts.values()].find((item) => item.external?.ref === `okx:${uid}:demo`)
  const link = (uid: string) => ledgerAccount(uid)?.venue?.link
  const manager = live.account!
  const row = (id: string) => manager.connections().find((item) => item.id === id)!
  /** 品种目录是异步读的：读到之前下单会被拒，等到能下。 */
  const place = async (uid: string, price: string) => {
    const request = { account: ledgerAccount(uid)!.id, instrument: BTC, side: 'buy', type: 'limit', qty: '0.03', price }
    let result = await send('order.place', { request })
    for (let i = 0; i < 50 && !result.ok && result.code === 'venue'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 40))
      result = await send('order.place', { request })
    }
    return result
  }
  return { manager, records, send, place, ledgerAccount, link, row, trading }
}
type World = Awaited<ReturnType<typeof serve>>

const bothLinked = (world: World) =>
  until(() => world.link(UID_A) === 'connected' && world.link(UID_B) === 'connected', '两个账户都进台账')

async function two() {
  const books = await exchange()
  const world = await serve(createMemoryVault())
  await world.manager.configure('c1', first)
  await world.manager.configure('c2', second)
  world.manager.connect('c1')
  world.manager.connect('c2')
  await bothLinked(world)
  return { ...world, ...books }
}

const places = (account: FakeAccount) =>
  account.writes().filter((item) => item.path === '/api/v5/trade/order') as { body: { px?: string } }[]
const cancels = (account: FakeAccount) => account.writes().filter((item) => item.path.includes('cancel'))

describe('同时连两个 OKX 账户', () => {
  it('两个都连上：两行都在线、各进各的台账账户', async () => {
    const world = await two()
    expect(world.manager.connections()).toMatchObject([
      { id: 'c1', uid: UID_A, connected: true, active: true, link: 'live' },
      { id: 'c2', uid: UID_B, connected: true, active: true, link: 'live' },
    ])
    expect(world.records.accounts.size).toBe(2)
    expect([...world.records.orders.values()].map((item) => item.accountId).sort()).toEqual(
      [world.ledgerAccount(UID_A)!.id, world.ledgerAccount(UID_B)!.id].sort(),
    )
    expect(world.manager.tradeSession({ uid: UID_A, env: 'demo' })?.uid).toBe(UID_A)
    expect(world.manager.tradeSession({ uid: UID_B, env: 'demo' })?.uid).toBe(UID_B)
    expect(world.manager.tradeSession({ uid: UID_B, env: 'live' })).toBeNull()
  })

  it('同时下单：各到各的账户', async () => {
    const world = await two()
    const results = await Promise.all([world.place(UID_A, '58001'), world.place(UID_B, '58002')])
    expect(results.map((item) => item.ok)).toEqual([true, true])
    await until(() => places(world.a).length === 1 && places(world.b).length === 1, '两家各收到一张')
    expect(places(world.a).map((item) => item.body.px)).toEqual(['58001'])
    expect(places(world.b).map((item) => item.body.px)).toEqual(['58002'])
  })

  it('断开一个：另一个照常下单；断开的那个拒单，单子不落到别人那里', async () => {
    const world = await two()
    world.manager.disconnect('c1')
    await until(() => world.link(UID_A) === 'disconnected', '断开的标断开')
    expect(world.link(UID_B)).toBe('connected')
    expect(world.row('c2')).toMatchObject({ link: 'live', active: true })
    expect(world.manager.capabilities().trading).toEqual({ ok: true })
    expect(await world.place(UID_A, '58001')).toMatchObject({ ok: false, code: 'venue' })
    expect(await world.place(UID_B, '58002')).toMatchObject({ ok: true })
    await until(() => places(world.b).length === 1, 'B 收到单')
    expect(places(world.a)).toHaveLength(0)
    expect(places(world.b).map((item) => item.body.px)).toEqual(['58002'])
  })

  it('一个账户的密钥被拒：它那一行说原因，另一个照常', async () => {
    await exchange()
    const world = await serve(createMemoryVault())
    await world.manager.configure('c1', first)
    await world.manager.configure('c2', second)
    fake!.account.credentials = { ...FAKE_CREDENTIALS, apiKey: 'FAKEKEY-rotated' }
    world.manager.connect('c1')
    world.manager.connect('c2')
    await until(() => world.row('c1').link === 'rejected' && world.link(UID_B) === 'connected', '一个被拒一个连上')
    expect(world.row('c1')).toMatchObject({ connected: true, capabilities: { trading: { ok: false } } })
    expect(textOf(world.row('c1').reason!)).toContain('拒绝')
    expect(world.row('c2')).toMatchObject({ link: 'live', active: true })
    expect(world.manager.capabilities().account).toEqual({ ok: true })
  })

  it('同一个账户绑第二次：保存被拒，不存；已经存重的不打开通道', async () => {
    await exchange()
    const vault = createMemoryVault()
    const world = await serve(vault)
    await world.manager.configure('c1', first)
    await expect(world.manager.configure('c3', first)).rejects.toMatchObject({ name: 'ConfigureError' })
    expect(world.manager.connections().map((item) => item.id)).toEqual(['c1'])
    // 同一个连接换密钥（还是这个账户）不算重复
    await world.manager.configure('c1', first)

    // 查重之前就存进保险箱的两份：后连的不打开账户通道，先连的断开后轮到它
    vault.write('conn-c4', { ...first, uid: UID_A })
    shut()
    const again = await serve(vault)
    again.manager.connect('c1')
    again.manager.connect('c4')
    await until(() => again.link(UID_A) === 'connected', '先连的连上')
    const logins = fake!.logins()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(fake!.logins()).toBe(logins)
    expect(again.row('c4')).toMatchObject({ connected: true, active: false, link: 'idle' })
    expect(textOf(again.row('c4').reason!)).toContain('c1')
    again.manager.disconnect('c1')
    await until(() => again.row('c4').link === 'live', '轮到它')
  })

  it('四个账户一起连：任何一秒里新建的私有连接不超过 OKX 按 IP 限的 3 条', async () => {
    await exchange()
    const more = ['c', 'd'].map((name) => ({ ...SECOND, apiKey: `FAKEKEY-${name}-0123456789` }))
    more.forEach((credentials, at) => fake!.addAccount(credentials, `990012345${at}`))
    const world = await serve(createMemoryVault())
    const all = [FAKE_CREDENTIALS, SECOND, ...more]
    for (const [at, credentials] of all.entries())
      await world.manager.configure(`c${at}`, { provider: 'okx', env: 'demo', credentials })
    all.forEach((_, at) => world.manager.connect(`c${at}`))
    await until(() => all.every((_, at) => world.row(`c${at}`).link === 'live'), '四个都连上', 10_000)
    const times = [...fake!.privateConnects].sort((a, b) => a - b)
    // 一个账户两条：private 和 business。窗口取 900 毫秒，留出建连快慢的抖动
    expect(times).toHaveLength(8)
    for (const from of times) expect(times.filter((at) => at >= from && at < from + 900).length).toBeLessThanOrEqual(3)
  }, 15_000)

  it('急停：两个账户的挂单都撤', async () => {
    const world = await two()
    // 各放一张没推送、台账还不知道的挂单：只有拿这个账户自己的密钥直接问交易所才撤得到
    for (const [account, ordId] of [
      [world.a, 'O-QUIET-A'],
      [world.b, 'O-QUIET-B'],
    ] as const)
      account.placeOrder({ ordId, instId: 'BTC-USDT', px: '50000', sz: '0.001' }, { push: false })
    expect(await world.send('risk.estop')).toMatchObject({ ok: true })
    await until(
      () =>
        JSON.stringify(cancels(world.a)).includes('O-QUIET-A') &&
        JSON.stringify(cancels(world.b)).includes('O-QUIET-B'),
      '两个账户连台账不知道的挂单都撤了',
    )
    await until(() => [...world.records.orders.values()].every((item) => item.state === 'canceled'), '两张挂单都撤了')
  })

  it('重启：按各自的自动连接恢复，台账对得上账户、不串不重', async () => {
    await exchange()
    dir = mkdtempSync(join(tmpdir(), 'kv-multi-'))
    const path = join(dir, 'ledger.sqlite')
    const vault = createMemoryVault()
    const before = await serve(vault, path)
    await before.manager.configure('c1', first)
    await before.manager.configure('c2', second)
    before.manager.connect('c1')
    before.manager.connect('c2')
    await bothLinked(before)
    const ids = [before.ledgerAccount(UID_A)!.id, before.ledgerAccount(UID_B)!.id]
    const counts = [before.records.orders.size, before.records.trades.size]
    shut()

    const after = await serve(vault, path)
    // 只有 c2 开着自动连接：c1 不动，台账里它标断开、记录还在
    after.manager.connect('c2')
    await until(() => after.link(UID_B) === 'connected' && after.link(UID_A) === 'disconnected', '只恢复 c2')
    expect(after.row('c1')).toMatchObject({ connected: false, link: 'idle' })
    after.manager.connect('c1')
    await bothLinked(after)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect([after.ledgerAccount(UID_A)!.id, after.ledgerAccount(UID_B)!.id]).toEqual(ids)
    expect([after.records.orders.size, after.records.trades.size]).toEqual(counts)
  })

  it('账户订阅：指明连接只看它的；合着看时两个账户的数不混在一起', async () => {
    const world = await two()
    const read = (connection?: string) => {
      const events: AccountEvent[] = []
      const stop = world.manager.feed.subscribe(
        (event) => events.push(event),
        () => {},
        connection,
      )
      stop()
      return (events.findLast((event) => event.type === 'snapshot') as { state: AccountState } | undefined)?.state
    }
    expect(read('c1')?.config?.uid).toBe(UID_A)
    expect(read('c2')?.config?.uid).toBe(UID_B)
    expect(read()).toMatchObject({ config: null, balances: [], positions: [] })
    world.manager.disconnect('c1')
    await until(() => world.row('c1').link !== 'live', '断开')
    expect(read()?.config?.uid).toBe(UID_B)
  })
})

/** 没记过 uid 的旧记录：直接写进保险箱。 */
const legacy = (vault: ReturnType<typeof createMemoryVault>, id: string, record: typeof first) =>
  vault.write(`conn-${id}`, record)
const storedUid = (vault: ReturnType<typeof createMemoryVault>, id: string) => {
  const read = vault.read(`conn-${id}`)
  return read.ok ? (read.value as { uid?: string }).uid : undefined
}

describe('没记 uid 的旧记录', () => {
  it('同一把密钥新建连接：先向交易所确认旧记录，拒收并把 uid 补记下来', async () => {
    await exchange()
    const vault = createMemoryVault()
    legacy(vault, 'c1', first)
    const world = await serve(vault)
    await expect(world.manager.configure('c3', first)).rejects.toThrow('c1')
    expect(vault.list()).toEqual(['conn-c1'])
    expect(storedUid(vault, 'c1')).toBe(UID_A)
    expect(vault.read('conn-c1')).toMatchObject({ value: { env: 'demo', credentials: FAKE_CREDENTIALS } })
  })

  it('确认不了的坏旧记录不挡别人保存，回答里照实说', async () => {
    await exchange()
    const vault = createMemoryVault()
    legacy(vault, 'old', { ...first, credentials: { ...FAKE_CREDENTIALS, apiKey: 'FAKEKEY-revoked' } })
    const world = await serve(vault)
    const saved = await world.manager.configure('c2', second)
    expect(saved.warnings.map((item) => textOf(item)).join()).toContain('old')
    expect(vault.list().sort()).toEqual(['conn-c2', 'conn-old'])
  })

  it('两条旧记录是同一个账户、都自动连接：后连的关掉通道写原因；断开一条，会话、台账、界面行一致', async () => {
    await exchange()
    const vault = createMemoryVault()
    legacy(vault, 'c1', first)
    legacy(vault, 'c4', first)
    const world = await serve(vault)
    world.manager.connect('c1')
    world.manager.connect('c4')
    await until(() => world.link(UID_A) === 'connected' && world.row('c4').link === 'idle', '后连的被关掉')
    expect([storedUid(vault, 'c1'), storedUid(vault, 'c4')]).toContain(UID_A)
    expect(world.row('c1')).toMatchObject({ link: 'live', active: true })
    expect(world.row('c4')).toMatchObject({ connected: true, active: false, capabilities: { trading: { ok: false } } })
    expect(textOf(world.row('c4').reason!)).toContain('c1')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(world.link(UID_A)).toBe('connected')

    // 断开被拦下的那条：正在用的不受影响
    world.manager.disconnect('c4')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(world.link(UID_A)).toBe('connected')
    expect(world.manager.tradeSession({ uid: UID_A, env: 'demo' })).not.toBeNull()

    // 断开正在用的那条：后面那条接上，台账回到已连接
    world.manager.connect('c4')
    world.manager.disconnect('c1')
    await until(() => world.row('c4').link === 'live' && world.link(UID_A) === 'connected', '轮到后一条')
    expect(world.row('c1')).toMatchObject({ connected: false, link: 'idle' })
    world.manager.disconnect('c4')
    await until(() => world.link(UID_A) === 'disconnected', '都断开后台账标断开')
    expect(world.manager.tradeSession({ uid: UID_A, env: 'demo' })).toBeNull()
  })

  it('靠前的那条后读到 uid：账户仍归它，靠后的关掉，台账还是已连接', async () => {
    const { a } = await exchange()
    const vault = createMemoryVault()
    legacy(vault, 'c1', first)
    vault.write('conn-c2', { ...first, uid: UID_A })
    const world = await serve(vault)
    const release = a.holdRead('/api/v5/account/config')
    world.manager.connect('c1')
    await new Promise((resolve) => setTimeout(resolve, 100))
    release()
    world.manager.connect('c2')
    await until(() => world.link(UID_A) === 'connected' && world.row('c1').link === 'live', '靠前的接上')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(world.row('c2')).toMatchObject({ active: false, link: 'idle' })
    expect(world.link(UID_A)).toBe('connected')
  })
})

it('新连接保存途中点「断开」：这一行不从列表里消失', async () => {
  const { a } = await exchange()
  const world = await serve(createMemoryVault())
  world.manager.connect('c1')
  const release = a.holdRead('/api/v5/account/config')
  const saving = world.manager.configure('c1', first)
  await new Promise((resolve) => setTimeout(resolve, 100))
  // 第一次读是查重前的验证；点「断开」要落在管理器存记录那一步里，所以放行后再扣住它自己的那次读
  release()
  const releaseSave = a.holdRead('/api/v5/account/config')
  await new Promise((resolve) => setTimeout(resolve, 100))
  world.manager.disconnect('c1')
  releaseSave()
  await saving
  expect(world.manager.connections()).toMatchObject([{ id: 'c1', connected: false }])
})

it('每一行带它自己的能力：只读的那个下不了单，不借能下单的那个', async () => {
  const { a } = await exchange()
  a.setConfig({ perm: 'read_only' })
  const world = await serve(createMemoryVault())
  await world.manager.configure('c1', first)
  await world.manager.configure('c2', second)
  world.manager.connect('c1')
  world.manager.connect('c2')
  await bothLinked(world)
  expect(world.manager.capabilities().trading).toEqual({ ok: true })
  expect(world.row('c1').capabilities).toMatchObject({ account: { ok: true }, trading: { ok: false } })
  expect(world.row('c2').capabilities).toMatchObject({ account: { ok: true }, trading: { ok: true } })
})

it('外部下单告警带是哪个账户', async () => {
  const world = await two()
  const alerts: string[] = []
  const stop = world.manager.feed.subscribe(
    (event) => {
      if (event.type === 'alert') alerts.push(event.alert.account ?? '')
    },
    () => {},
  )
  world.b.placeOrder({ ordId: 'O-EXT', instId: 'BTC-USDT', px: '50000', sz: '0.001' })
  await until(() => alerts.length > 0, '告警到了')
  stop()
  expect(alerts).toEqual([`okx:${UID_B}:demo`])
})

describe('五个账户，模拟和实盘混着', () => {
  const FIVE = [
    { id: 'c1', uid: '1000001', env: 'demo' },
    { id: 'c2', uid: '1000002', env: 'live' },
    { id: 'c3', uid: '1000003', env: 'demo' },
    { id: 'c4', uid: '1000004', env: 'live' },
    { id: 'c5', uid: '1000005', env: 'demo' },
  ] as const

  it('同时在线、各自的单只到自己的账户；断一个其余四个照常；四类数据都对得到连接', async () => {
    fake = await startFakeOkx()
    const accounts = FIVE.map(({ uid, env }, index) => {
      const credentials = {
        apiKey: `FAKEKEY-five-${index}-0123456789`,
        apiSecret: `FAKESECRET-five-${index}-0123456789abcdef`,
        passphrase: `FakePass-Five-${index}`,
      }
      const book = fake!.addAccount(credentials, uid)
      book.environment = env
      book.setConfig({ perm: 'read_only,trade' })
      book.seedHolding()
      return { book, record: { provider: 'okx' as const, env, credentials } }
    })
    const world = await serve(createMemoryVault())
    for (const [index, { id }] of FIVE.entries()) await world.manager.configure(id, accounts[index]!.record)
    for (const { id } of FIVE) world.manager.connect(id)
    const ledger = (uid: string, env: string) =>
      [...world.records.accounts.values()].find((item) => item.external?.ref === `okx:${uid}:${env}`)
    await until(() => FIVE.every(({ uid, env }) => ledger(uid, env)?.venue?.link === 'connected'), '五个都在线', 30_000)
    expect(world.manager.connections().map((row) => row.link)).toEqual(Array(5).fill('live'))

    const order = async (uid: string, env: string, price: string) => {
      const request = { account: ledger(uid, env)!.id, instrument: BTC, side: 'buy', type: 'limit', qty: '0.03', price }
      let result = await world.send('order.place', { request })
      for (let i = 0; i < 50 && !result.ok && result.code === 'venue'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 40))
        result = await world.send('order.place', { request })
      }
      return result
    }
    // 实盘账户没有下单场所（原有行为）：它们的单被拒，哪个账户都收不到
    const demo = FIVE.map((account, index) => ({ ...account, index })).filter((account) => account.env === 'demo')
    const results = await Promise.all(FIVE.map(({ uid, env }, index) => order(uid, env, `5800${index}`)))
    expect(results.map((item) => (item.ok ? 'ok' : item.code))).toEqual(
      FIVE.map(({ env }) => (env === 'demo' ? 'ok' : 'venue')),
    )
    await until(() => demo.every(({ index }) => places(accounts[index]!.book).length === 1), '模拟账户各收到一张')
    expect(accounts.map(({ book }) => places(book).map((item) => item.body.px))).toEqual(
      FIVE.map(({ env }, index) => (env === 'demo' ? [`5800${index}`] : [])),
    )
    // 假 OKX 按每个账户认 API Key、签名和模拟盘请求头（x-simulated-trading），对不上会记一次被拒
    expect(accounts.map(({ book }) => book.counts.restRejected)).toEqual(Array(5).fill(0))

    // 账户号 → 连接：台账的账户（权益、余额）、委托、成交（持仓由它推出）每条都唯一对到一个连接和 uid
    const owners = (ref: string) => {
      const [, uid, env] = ref.split(':')
      return world.manager.connections().filter((row) => row.uid === uid && row.env === env)
    }
    const refOf = new Map([...world.records.accounts.values()].map((item) => [item.id, item.external!.ref]))
    const ledgerRecords = [
      ...[...world.records.accounts.values()].map((item) => item.id),
      ...[...world.records.orders.values()].map((item) => item.accountId),
      ...[...world.records.trades.values()].map((item) => (item as { accountId: string }).accountId),
    ]
    expect(ledgerRecords.length).toBeGreaterThanOrEqual(15)
    for (const accountId of ledgerRecords) {
      const found = owners(refOf.get(accountId)!)
      expect(found).toHaveLength(1)
      expect(refOf.get(accountId)).toContain(found[0]!.uid)
    }
    // 账户订阅里的权益、持仓、委托、成交同样带得出连接和 uid
    for (const { id, uid, env } of FIVE) {
      let state: AccountState | undefined
      world.manager.feed.subscribe(
        (event) => {
          if (event.type === 'snapshot') state = event.state
        },
        () => {},
        id,
      )()
      expect(state?.config).toMatchObject({ uid, demo: env === 'demo' })
      expect(state!.positions.length).toBeGreaterThan(0)
    }

    world.manager.disconnect('c3')
    await until(() => ledger('1000003', 'demo')?.venue?.link === 'disconnected', '断开一个')
    expect(await order('1000003', 'demo', '57000')).toMatchObject({ ok: false, code: 'venue' })
    for (const { uid, env, index, id } of demo.filter((account) => account.id !== 'c3')) {
      expect(await order(uid, env, `5700${index}`)).toMatchObject({ ok: true })
      await until(() => places(accounts[index]!.book).length === 2, `${id} 收到第二张`)
      expect(places(accounts[index]!.book).at(-1)!.body.px).toBe(`5700${index}`)
    }
    expect(
      world.manager
        .connections()
        .filter((row) => row.id !== 'c3')
        .map((row) => row.link),
    ).toEqual(Array(4).fill('live'))
    expect(places(accounts[2]!.book)).toHaveLength(1)
  }, 90_000)
})

it('首次保存连接只验证一次，不重复占用账户配置接口的额度', async () => {
  const { a } = await exchange()
  const world = await serve(createMemoryVault())
  await world.manager.configure('c1', first)
  expect(a.counts.restOk).toBe(1)
})

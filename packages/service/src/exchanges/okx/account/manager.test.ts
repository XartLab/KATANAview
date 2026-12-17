// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountState } from '@katanaview/market/wire/account'
import { KATANA_ORDER_TAG } from '@katanaview/market/wire/account'
import { textOf } from '@katanaview/market/wire/message'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createAccountRig, RIG_CONNECTION, type AccountRig } from '../../../dev/account-rig.ts'
import { FAKE_CREDENTIALS } from '../../../dev/fake-okx-account.ts'
import { until } from '../../../dev/okx-rig.ts'
import { createUnavailableVault, type SecretVault } from '../../../secrets/vault.ts'
import type { OkxCredentials } from './credentials.ts'
import { ConfigureError } from './manager.ts'

const demo = (credentials: OkxCredentials) => ({ provider: 'okx' as const, env: 'demo' as const, credentials })

// 账户管理器对着假 OKX（带验签和私有推送）的行为：没有密钥、密钥被拒、对账补漏、外部下单、持仓模式、只读。
// 假 OKX 是我们自己按官方格式写的（沙箱连不上 okx.com），所以这里证明「按这套规则签名、按这套格式读，对了」，不证明「OKX 真是这套」。

let rigs: AccountRig[] = []
const open = async (options: Parameters<typeof createAccountRig>[0] = {}) => {
  const rig = await createAccountRig(options)
  rigs.push(rig)
  return rig
}
afterEach(async () => {
  for (const rig of rigs) await rig.close()
  rigs = []
})

const live = (rig: AccountRig) => until(() => rig.manager.status().link === 'live', '账户连上并读完全量')
const everything = (rig: AccountRig, watch: ReturnType<AccountRig['watch']>) =>
  JSON.stringify([rig.logs, watch.events, watch.statuses, rig.manager.capabilities(), rig.manager.status()])
const SECRETS = Object.values(FAKE_CREDENTIALS)

describe('没有密钥', () => {
  it('账户是 not_configured 并说明原因，没有向 OKX 发任何私有请求', async () => {
    const rig = await open({ credentials: null })
    const watch = rig.watch()
    rig.manager.start()

    const status = rig.manager.status()
    expect(status).toMatchObject({ configured: false, link: 'not_configured', vault: { state: 'ready' } })
    expect(textOf(status.reason ?? '')).toContain('还没填')
    const capabilities = rig.manager.capabilities()
    expect(capabilities.account).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
    expect(capabilities.trading).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
    expect(watch.statuses.at(-1)).toMatchObject({ live: false })
    expect(watch.events).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(rig.fake.account.counts).toEqual({ restOk: 0, restRejected: 0, loginOk: 0, loginRejected: 0 })
    expect(rig.fake.logins()).toBe(0)
  })

  it('保险箱用不了：说明原因，填密钥被拒，不存明文', async () => {
    const vault: SecretVault & { names(): string[] } = {
      ...createUnavailableVault('没有系统钥匙串'),
      names: () => [] as string[],
    }
    const rig = await open({ vault, credentials: null })
    rig.manager.start()
    expect(rig.manager.status()).toMatchObject({ link: 'not_configured', vault: { state: 'unavailable' } })
    expect(textOf(rig.manager.status().reason ?? '')).toContain('没有系统钥匙串')
    await expect(rig.manager.configure(RIG_CONNECTION, demo(FAKE_CREDENTIALS))).rejects.toMatchObject({
      name: 'ConfigureError',
      code: 'vault_unavailable',
    })
    expect(rig.fake.account.counts.restOk).toBe(0)
  })

  it('存过但解不开：提示重新填写，不连', async () => {
    const vault: SecretVault & { names(): string[] } = {
      status: () => ({ state: 'ready' }),
      read: () => ({ ok: false, reason: 'unreadable', message: '已保存的密钥解不开，需要重新填写' }),
      write() {},
      remove() {},
      list: () => ['conn-demo-main'],
      names: () => [],
    }
    const rig = await open({ vault, credentials: null })
    rig.manager.start()
    expect(rig.manager.status()).toMatchObject({ link: 'not_configured', reason: '已保存的密钥解不开，需要重新填写' })
    expect(rig.fake.logins()).toBe(0)
  })
})

describe('连上模拟盘账户', () => {
  it('验签通过，读到配置、余额、仓位、委托，三个能力键各说各的', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    rig.fake.account.setPosition({ posId: 'P1', instId: 'BTC-USDT-SWAP', pos: '2' }, { push: false })
    rig.fake.account.placeOrder(
      { ordId: 'O1', instId: 'BTC-USDT', tag: KATANA_ORDER_TAG, clOrdId: 'mine1' },
      { push: false },
    )
    const watch = rig.watch()
    rig.manager.start()
    await live(rig)

    const state = watch.state()
    expect(state.config).toMatchObject({ positionMode: 'net_mode', demo: true, permissions: ['read_only'] })
    expect(state.balances.map((item) => item.ccy).sort()).toEqual(['BTC', 'USDT'])
    expect(state.equityUsd).toBeGreaterThan(10_000)
    expect(state.positions).toMatchObject([{ id: 'P1', ref: 'BTCUSDT-PERP.OKX', side: 'long', size: 2 }])
    expect(state.orders).toMatchObject([{ id: 'O1', ref: 'BTCUSDT.OKX', external: false, clientId: 'mine1' }])
    expect(state.syncedAt).not.toBeNull()
    expect(watch.statuses.at(-1)).toEqual({ live: true })

    const capabilities = rig.manager.capabilities()
    expect(capabilities.account).toEqual({ ok: true })
    // 这一版账户只读：能不能下单是 trading，它是关着的，原因说清楚
    expect(capabilities.trading).toMatchObject({ ok: false, reason: { code: 'source_unsupported' } })

    // 假 OKX 认了签名（REST 与 WebSocket 登录），没有被拒的
    expect(rig.fake.account.counts.restOk).toBeGreaterThan(0)
    expect(rig.fake.account.counts.restRejected).toBe(0)
    // 登录两次：orders-algo 在 OKX 的 business 端点上，okx-api 为它另开一条连接（#1702）
    expect(rig.fake.account.counts.loginOk).toBe(2)
    expect(rig.fake.account.counts.loginRejected).toBe(0)
  })

  it('推送变成增量：余额、仓位、委托、成交实时更新', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    const watch = rig.watch()
    rig.manager.start()
    await live(rig)

    rig.fake.account.setBalance('USDT', '12345.5')
    rig.fake.account.setPosition({ posId: 'P2', instId: 'ETH-USDT-SWAP', pos: '-3' })
    rig.fake.account.placeOrder({ ordId: 'O2', instId: 'BTC-USDT', tag: KATANA_ORDER_TAG })
    rig.fake.account.fill('O2', { tradeId: 'T1', px: '59000', sz: '0.4' })
    await until(() => watch.state().fills.length === 1, '成交推送到')

    const state = watch.state()
    expect(state.balances.find((item) => item.ccy === 'USDT')?.equity).toBe(12345.5)
    expect(state.positions.find((item) => item.id === 'P2')).toMatchObject({ side: 'short', size: 3 })
    expect(state.orders.find((item) => item.id === 'O2')).toMatchObject({ state: 'partially_filled', filled: 0.4 })
    expect(state.fills).toMatchObject([{ id: 'BTC-USDT:T1', price: 59000, size: 0.4, external: false }])
  })
})

describe('密钥被拒', () => {
  const wrong: [string, Partial<typeof FAKE_CREDENTIALS>][] = [
    ['API Key 无效', { apiKey: 'WRONGKEY-aaaa-bbbb-cccc-0123456789' }],
    ['Secret 不对（签名对不上）', { apiSecret: 'WRONGSECRET0123456789ABCDEF012345' }],
    ['口令不对', { passphrase: 'Wrong-Pass-1' }],
  ]
  for (const [label, patch] of wrong) {
    it(`${label}：账户 not_configured 并说明被拒，停止重试，行情不受影响`, async () => {
      const credentials = { ...FAKE_CREDENTIALS, ...patch }
      const rig = await open({ credentials })
      const watch = rig.watch()
      rig.manager.start()
      await until(() => rig.manager.status().link === 'rejected', '被拒')

      const status = rig.manager.status()
      expect(status.configured).toBe(true)
      expect(textOf(status.reason ?? '')).toContain('OKX 拒绝了这把密钥')
      expect(rig.manager.capabilities().account).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
      expect(rig.manager.capabilities().trading).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
      expect(watch.statuses.at(-1)).toMatchObject({ live: false })

      // 被拒就停：WebSocket 不再重连重试登录
      // 两条连接（private 与 orders-algo 用的 business，#1702）都要停：等到假 OKX 上一条连接都不剩，已经发出的登录都已记账，
      // 再看有没有谁重连重试登录
      await until(() => rig.fake.sockets() === 0, '两条连接都关了')
      const logins = rig.fake.logins()
      await new Promise((resolve) => setTimeout(resolve, 120))
      expect(rig.fake.logins()).toBe(logins)
      expect(rig.fake.sockets()).toBe(0)
      expect(rig.fake.account.counts.loginOk).toBe(0)

      // 公开行情不走这条线：假 OKX 的公开接口照常回答
      const response = await fetch(`${rig.fake.url}/api/v5/market/tickers?instType=SPOT`)
      expect(response.status).toBe(200)

      // 密钥各段不出现在任何日志、事件、状态里
      const text = everything(rig, watch)
      for (const secret of Object.values(credentials)) expect(text).not.toContain(secret)
    })
  }

  it('填错的密钥：configure 抛 rejected 且没有保存', async () => {
    const rig = await open({ credentials: null })
    rig.manager.start()
    const bad = { ...FAKE_CREDENTIALS, passphrase: 'Wrong-Pass-1' }
    const failure = await rig.manager.configure(RIG_CONNECTION, demo(bad)).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ConfigureError)
    expect(failure).toMatchObject({ code: 'rejected' })
    expect(JSON.stringify(failure, Object.getOwnPropertyNames(failure))).not.toContain('Wrong-Pass-1')
    expect(rig.vault.names()).toEqual([])
    expect(rig.manager.status()).toMatchObject({ configured: false, link: 'not_configured' })
  })

  it('实盘密钥连模拟盘：OKX 回环境不符，当作被拒（请求头带着模拟盘标记，假 OKX 按真 OKX 的规则验）', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    // 不带 x-simulated-trading 的请求（实盘环境的请求）假 OKX 回 50101
    const response = await fetch(`${rig.fake.url}/api/v5/account/config`, {
      headers: { 'OK-ACCESS-KEY': FAKE_CREDENTIALS.apiKey },
    })
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ code: '50101' })
  })
})

describe('实盘连接', () => {
  it('实盘密钥、实盘环境：能连，请求不带模拟盘头（假 OKX 是实盘环境，头不对会回 50101），私有推送登录成功', async () => {
    const rig = await open({ credentials: null, autoConnect: false })
    rig.fake.account.environment = 'live'
    rig.manager.start()
    const saved = await rig.manager.configure(RIG_CONNECTION, {
      provider: 'okx',
      env: 'live',
      credentials: FAKE_CREDENTIALS,
    })
    expect(saved.connection).toMatchObject({ env: 'live', stored: 'ok' })
    const connected = rig.manager.connect(RIG_CONNECTION)
    expect(connected).not.toBeNull()
    await live(rig)
    expect(rig.manager.status()).toMatchObject({ connection: RIG_CONNECTION, link: 'live' })
    expect(rig.manager.connections()[0]).toMatchObject({ env: 'live', active: true, link: 'live' })
    expect(rig.fake.account.counts.loginOk).toBeGreaterThan(0)
  })
})

describe('填密钥、删密钥', () => {
  it('连接开着但密钥还没有（服务重启后保险箱在内存里）：之后填密钥保存，账户通道自己打开，不用断开再连', async () => {
    const rig = await open({ credentials: null, autoConnect: false })
    rig.manager.start()
    // 连接列表按「开着」告诉账户通道，但保险箱里还没有这把密钥
    expect(rig.manager.connect(RIG_CONNECTION)).toBeNull()
    expect(rig.manager.status().link).toBe('not_configured')
    const saved = await rig.manager.configure(RIG_CONNECTION, demo(FAKE_CREDENTIALS))
    expect(saved.connection).toMatchObject({ id: RIG_CONNECTION, connected: true, active: true })
    await live(rig)
  })

  it('连接没开：保存密钥只是存下，不打开账户通道', async () => {
    const rig = await open({ credentials: null, autoConnect: false })
    rig.manager.start()
    const saved = await rig.manager.configure(RIG_CONNECTION, demo(FAKE_CREDENTIALS))
    expect(saved.connection).toMatchObject({ connected: false, active: false })
    expect(rig.manager.status().link).toBe('not_configured')
  })

  it('填对：加密存进保险箱，连上，之后不用再填；删掉：断开并清空', async () => {
    const rig = await open({ credentials: null })
    const watch = rig.watch()
    rig.manager.start()

    const saved = await rig.manager.configure(RIG_CONNECTION, demo(FAKE_CREDENTIALS))
    expect(saved.connection).toMatchObject({ id: RIG_CONNECTION, env: 'demo', stored: 'ok' })
    expect(rig.manager.status().configured).toBe(true)
    expect(rig.vault.names()).toEqual(['conn-demo-main'])
    await live(rig)
    expect(watch.state().balances.length).toBeGreaterThan(0)

    // 重启（同一个保险箱再造一个管理器）：自己连上，不需要再填
    const again = await createAccountRig({ vault: rig.vault, fake: rig.fake })
    rigs.push(again)
    again.manager.start()
    await live(again)

    await rig.manager.clear(RIG_CONNECTION)
    expect(rig.manager.status()).toMatchObject({ configured: false, link: 'not_configured' })
    expect(rig.vault.names()).toEqual([])
    expect(rig.manager.capabilities().account).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
    expect(watch.statuses.at(-1)).toMatchObject({ live: false })

    expect(everything(rig, watch)).not.toMatch(new RegExp(SECRETS.join('|')))
  })
})

describe('连接行带账户 uid（#1670：界面按它把台账账户对回连接名）', () => {
  it('保存验过密钥就有；删掉就没有；重启后没验过、没连过的没有，连上以后有', async () => {
    const rig = await open({ credentials: null })
    rig.manager.start()
    const saved = await rig.manager.configure(RIG_CONNECTION, demo(FAKE_CREDENTIALS))
    expect(saved.connection.uid).toBe('7700123456')
    expect(rig.manager.connections()[0]?.uid).toBe('7700123456')
    await live(rig)

    const again = await createAccountRig({ vault: rig.vault, fake: rig.fake })
    rigs.push(again)
    expect(again.manager.connections()[0]).not.toHaveProperty('uid')
    again.manager.start()
    await live(again)
    expect(again.manager.connections()[0]?.uid).toBe('7700123456')

    await rig.manager.clear(RIG_CONNECTION)
    expect(rig.manager.connections()).toEqual([])
  })
})

describe('断线重连后用 REST 对账', () => {
  it('断线期间的成交补上来，不重不漏（和假 OKX 的全部成交逐笔对）', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    const watch = rig.watch()
    rig.manager.start()
    rig.fake.account.placeOrder({ ordId: 'A', instId: 'BTC-USDT', tag: KATANA_ORDER_TAG, sz: '3' }, { push: false })
    await live(rig)

    // 在线时的一笔：经推送到
    rig.fake.account.fill('A', { tradeId: 'T1', px: '59000', sz: '1' })
    await until(() => watch.state().fills.length === 1, '在线成交推送到')

    // 断线；断线期间发生两笔成交（没有推送），还有一张新委托
    const logins = rig.fake.logins()
    rig.fake.dropSockets()
    rig.fake.account.fill('A', { tradeId: 'T2', px: '59010', sz: '1' }, { push: false })
    rig.fake.account.fill('A', { tradeId: 'T3', px: '59020', sz: '1' }, { push: false })
    rig.fake.account.placeOrder({ ordId: 'B', instId: 'ETH-USDT', tag: KATANA_ORDER_TAG }, { push: false })

    await until(() => rig.fake.logins() > logins, 'okx-api 重连并重新登录')
    await until(() => watch.state().fills.length === 3, '对账补上漏掉的成交')
    await live(rig)

    const expected = rig.fake.account.allFills().map((fill) => `${fill.instId}:${fill.tradeId}`)
    const got = watch.state().fills.map((fill) => fill.id)
    expect(got).toEqual(expected)
    expect(new Set(got).size).toBe(got.length)
    expect(
      watch
        .state()
        .orders.map((order) => order.id)
        .sort(),
    ).toEqual(['A', 'B'])
    expect(watch.state().orders.find((order) => order.id === 'A')).toMatchObject({ state: 'filled', filled: 3 })

    // 重连之后再来的推送也不会把已有的成交重复记一次
    rig.fake.account.placeOrder({ ordId: 'C', instId: 'BTC-USDT', tag: KATANA_ORDER_TAG }, { push: false })
    rig.fake.account.fill('C', { tradeId: 'T4', px: '59100', sz: '1' })
    await until(() => watch.state().fills.length === 4, '重连后的成交推送到')
    expect(watch.state().fills.map((fill) => fill.id)).toEqual(
      rig.fake.account.allFills().map((fill) => `${fill.instId}:${fill.tradeId}`),
    )
    // 断线时订阅者收到过「掉线」
    expect(watch.statuses.some((item) => !item.live && /断开|重连/.test(textOf(item.message ?? '')))).toBe(true)
  })

  it('读全量失败（限频）：状态是 failed 并重试，恢复后回到 live', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    rig.fake.failNext('/api/v5/account/balance', 2)
    rig.manager.start()
    await until(() => rig.manager.status().link === 'failed', '读全量失败')
    expect(rig.manager.capabilities().account).toMatchObject({ ok: false, reason: { code: 'error' } })
    await live(rig)
    expect(rig.manager.capabilities().account).toEqual({ ok: true })
  })
})

describe('外部下单', () => {
  it('不带我们 tag 的委托标「外部下单」并提醒；我们自己的不提醒；同一张只提醒一次', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    const watch = rig.watch()
    rig.manager.start()
    await live(rig)

    rig.fake.account.placeOrder({ ordId: 'X1', instId: 'BTC-USDT', tag: '', side: 'sell', px: '61000' })
    rig.fake.account.placeOrder({ ordId: 'M1', instId: 'BTC-USDT', tag: KATANA_ORDER_TAG })
    rig.fake.account.placeOrder({ ordId: 'X2', instId: 'ETH-USDT-SWAP', tag: 'someOtherBot' })
    await until(() => watch.state().alerts.length === 2, '外部下单提醒')

    const state = watch.state()
    expect(state.alerts.map((item) => item.id).sort()).toEqual(['external:X1', 'external:X2'])
    expect(state.alerts[0]).toMatchObject({ kind: 'external_order' })
    expect(
      state.alerts.find((item) => item.orderId === 'X2')?.message
        ? textOf(state.alerts.find((item) => item.orderId === 'X2')!.message)
        : '',
    ).toContain('someOtherBot')
    expect(state.orders.find((item) => item.id === 'X1')?.external).toBe(true)
    expect(state.orders.find((item) => item.id === 'M1')?.external).toBe(false)

    // 这张外部单后来成交了：不再告警一次，成交也标 external
    rig.fake.account.fill('X1', { tradeId: 'TX', px: '61000', sz: '1' })
    await until(() => watch.state().fills.length === 1, '外部单成交推送到')
    expect(watch.state().alerts).toHaveLength(2)
    expect(watch.state().fills[0]).toMatchObject({ external: true })

    // 只告警、不拦截：服务没有任何写请求（假 OKX 只会收到 GET）
    expect(rig.fake.requests.every((request) => request.method === 'GET')).toBe(true)
  })

  it('第一次连上：只提醒还在途的外部委托，历史上已结束的外部单不翻出来', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    rig.fake.account.placeOrder({ ordId: 'OLD', instId: 'BTC-USDT', tag: '' }, { push: false })
    rig.fake.account.cancel('OLD', { push: false })
    rig.fake.account.placeOrder({ ordId: 'OPEN', instId: 'BTC-USDT', tag: '' }, { push: false })
    const watch = rig.watch()
    rig.manager.start()
    await live(rig)
    expect(watch.state().alerts.map((item) => item.id)).toEqual(['external:OPEN'])
    expect(
      watch
        .state()
        .orders.map((item) => item.id)
        .sort(),
    ).toEqual(['OLD', 'OPEN'])
  })

  it('断线期间别处下的外部单，重连对账后提醒', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    const watch = rig.watch()
    rig.manager.start()
    await live(rig)
    const logins = rig.fake.logins()
    rig.fake.dropSockets()
    rig.fake.account.placeOrder({ ordId: 'LATE', instId: 'BTC-USDT', tag: '' }, { push: false })
    await until(() => rig.fake.logins() > logins, '重新登录')
    await until(() => watch.state().alerts.length === 1, '对账后提醒')
    expect(watch.state().alerts[0]).toMatchObject({ id: 'external:LATE' })
  })
})

describe('持仓模式', () => {
  it('双向持仓是支持的模式：账户连着、显示是双向持仓，trading 的原因仍只是「没有下单接口」，不报持仓模式的问题（假 OKX 没有任何写请求，配置原样）', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    rig.fake.account.setConfig({ posMode: 'long_short_mode' })
    const watch = rig.watch()
    rig.manager.start()
    await live(rig)

    expect(watch.state().config).toMatchObject({ positionMode: 'long_short_mode' })
    expect(textOf(watch.state().config!.positionModeName)).toBe('双向持仓')
    const capabilities = rig.manager.capabilities()
    expect(capabilities.account).toEqual({ ok: true })
    expect(capabilities.trading).toMatchObject({ ok: false, reason: { code: 'source_unsupported' } })
    const reason = capabilities.trading.ok ? '' : textOf(capabilities.trading.reason?.text ?? '')
    expect(reason).toContain('下单接口')
    expect(reason).not.toContain('long_short_mode')

    expect(rig.fake.requests.every((request) => request.method === 'GET')).toBe(true)
    expect(rig.fake.requests.some((request) => /position-mode|set-leverage/.test(request.path))).toBe(false)
  })

  it('净仓位同样支持：没装下单场所时 trading 的原因是「没有下单接口」', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    rig.manager.start()
    await live(rig)
    const trading = rig.manager.capabilities().trading
    expect(trading).toMatchObject({ ok: false, reason: { code: 'source_unsupported' } })
    expect(trading.ok ? '' : textOf(trading.reason?.text ?? '')).toContain('下单接口')
  })

  it('读到认不得的持仓模式：账户照常连着，在 trading 能力里写原因，不替用户改', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    rig.fake.account.setConfig({ posMode: 'hedge_mode' })
    const watch = rig.watch()
    rig.manager.start()
    await live(rig)

    expect(watch.state().config).toMatchObject({ positionMode: 'hedge_mode' })
    const capabilities = rig.manager.capabilities()
    expect(capabilities.account).toEqual({ ok: true })
    expect(capabilities.trading).toMatchObject({ ok: false, reason: { code: 'error' } })
    const reason = capabilities.trading.ok ? '' : textOf(capabilities.trading.reason?.text ?? '')
    expect(reason).toContain('hedge_mode')
    expect(reason).toContain('net_mode')
    expect(reason).toContain('long_short_mode')
    expect(reason).toContain('不会替你改')
    expect(rig.fake.requests.every((request) => request.method === 'GET')).toBe(true)
  })
})

describe('密钥不外泄', () => {
  it('走完连接、推送、断线、被拒、清除，日志与对外的一切里都没有密钥各段', async () => {
    const rig = await open({ credentials: null })
    const watch = rig.watch()
    rig.manager.start()
    await rig.manager.configure(RIG_CONNECTION, demo(FAKE_CREDENTIALS))
    await live(rig)
    rig.fake.account.placeOrder({ ordId: 'Z', instId: 'BTC-USDT' })
    rig.fake.dropSockets()
    await until(() => rig.manager.status().link === 'live' || rig.manager.status().link === 'down', '断线状态')
    // 假 OKX 换了密钥（用户在网页端重建）：旧密钥被拒
    rig.fake.account.credentials = {
      apiKey: 'NEWKEY-aaaa-bbbb-cccc-0123456789',
      apiSecret: 'NEWSECRET0123456789ABCDEF012345',
      passphrase: 'New-Pass-3',
    }
    rig.fake.dropSockets()
    await until(() => rig.manager.status().link === 'rejected', '旧密钥被拒')
    await rig.manager.clear(RIG_CONNECTION)

    const text = everything(rig, watch)
    for (const secret of SECRETS) expect(text, secret).not.toContain(secret)
    // 假 OKX 也没有在 URL 或查询里收到密钥（签名在请求头里，密钥不出现在路径）
    for (const request of rig.fake.requests)
      for (const secret of SECRETS) expect(JSON.stringify(request)).not.toContain(secret)
  })

  it('读到的状态里不含任何凭据字段', async () => {
    const rig = await open({ credentials: FAKE_CREDENTIALS })
    const watch = rig.watch()
    rig.manager.start()
    await live(rig)
    const state: AccountState = watch.state()
    expect(JSON.stringify(state)).not.toMatch(/apiKey|apiSecret|passphrase|secret/i)
  })
})

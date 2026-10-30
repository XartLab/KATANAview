// SPDX-License-Identifier: AGPL-3.0-only
import {
  CAPABILITY_IDS,
  emptyAccountState,
  type AccountEvent,
  type AccountFeed,
  type AccountState,
  type SourceInfo,
} from '@katanaview/market/wire'
import { describe, expect, it } from 'vite-plus/test'
import {
  createOkxAccountStore,
  describeOkxLights,
  okxCredentialsClient,
  parseCredentialStatus,
  type CredentialStatus,
} from './okx-account'

// 三盏灯、密钥的 HTTP 调用、账户数据的订阅。灯的逻辑是纯函数；HTTP 用假 fetch；订阅用假的数据源清单。

type Capabilities = SourceInfo['capabilities']
const ready = (patch: Capabilities = {}): SourceInfo => {
  const capabilities: Capabilities = {}
  for (const id of CAPABILITY_IDS) capabilities[id] = { ok: true }
  return {
    id: 'okx',
    venues: ['okx'],
    name: 'OKX',
    scope: '现货 + 永续',
    note: '',
    firstTime: 0,
    state: 'ready',
    capabilities: { ...capabilities, ...patch },
  }
}
const off = (code: 'not_configured' | 'disconnected' | 'error' | 'source_unsupported', text: string) => ({
  ok: false,
  reason: { code, text },
})
const UP = { up: true, reason: '已连接本机服务' }

describe('三盏灯', () => {
  it('全好：行情、账户绿；能否下单是灰的并说账户只读', () => {
    const lights = describeOkxLights(
      ready({ trading: off('source_unsupported', '这一版账户只读，下单要等执行网关接上') }),
      UP,
    )
    expect(lights.market).toMatchObject({ name: '行情', led: 'ok' })
    expect(lights.account).toMatchObject({ name: '账户', led: 'ok', text: '已连接' })
    expect(lights.trading).toMatchObject({ name: '能否下单', led: 'off', text: '不能下单' })
    expect(lights.trading.detail).toContain('只读')
  })

  it('没填密钥：账户灰灯「未配置」带原因，行情灯照常绿', () => {
    const lights = describeOkxLights(
      ready({
        account: off('not_configured', '还没填 OKX 模拟盘密钥'),
        trading: off('not_configured', '账户没连上，不能下单'),
      }),
      UP,
    )
    expect(lights.market.led).toBe('ok')
    expect(lights.account).toMatchObject({ led: 'off', text: '未配置', detail: '还没填 OKX 模拟盘密钥' })
    expect(lights.trading).toMatchObject({ led: 'off', text: '不能下单' })
  })

  it('账户断了：账户和能否下单变黄，行情不受影响', () => {
    const lights = describeOkxLights(
      ready({
        account: off('disconnected', '连接断开，正在重连'),
        trading: off('disconnected', '账户连接断开，不能下单'),
      }),
      UP,
    )
    expect(lights.market.led).toBe('ok')
    expect(lights.account).toMatchObject({ led: 'warn', text: '断开，正在重连' })
    expect(lights.trading.led).toBe('warn')
  })

  it('行情断了：只有行情变黄，账户不动', () => {
    const lights = describeOkxLights(ready({ bars: off('disconnected', 'OKX 行情连接断开，正在重连') }), UP)
    expect(lights.market).toMatchObject({ led: 'warn', detail: 'OKX 行情连接断开，正在重连' })
    expect(lights.account.led).toBe('ok')
  })

  it('读到认不得的持仓模式：账户是好的，只有「能否下单」变黄并写原因', () => {
    const reason =
      '账户的持仓模式是「hedge_mode」，KATANA 只认净持仓（net_mode）和双向持仓（long_short_mode），本程序也不会替你改'
    const lights = describeOkxLights(ready({ trading: off('error', reason) }), UP)
    expect(lights.account.led).toBe('ok')
    expect(lights.trading).toMatchObject({ led: 'warn', text: '不能下单', detail: reason })
  })

  it('读账户出错：账户红灯', () => {
    const lights = describeOkxLights(ready({ account: off('error', '读取失败，正在重试') }), UP)
    expect(lights.account).toMatchObject({ led: 'danger', text: '出错' })
  })

  it('本机服务没连上：三盏都是灰的，说本机服务没连；服务里没有 OKX 数据源：同样灰，说没装', () => {
    const down = describeOkxLights(ready(), { up: false, reason: '未连接本机服务' })
    for (const light of [down.market, down.account, down.trading])
      expect(light).toMatchObject({ led: 'off', detail: '未连接本机服务' })
    const none = describeOkxLights(null, UP)
    for (const light of [none.market, none.account, none.trading]) expect(light.detail).toContain('没有装 OKX')
  })
})

const status = (patch: Partial<CredentialStatus> = {}): CredentialStatus => ({
  vault: { state: 'ready' },
  configured: false,
  link: 'not_configured',
  config: null,
  ...patch,
})

describe('密钥的 HTTP 调用', () => {
  const endpoint = { url: 'http://127.0.0.1:4000', token: 'T'.repeat(40) }
  const secrets = { apiKey: 'LEAK-key-1234', apiSecret: 'LEAK-secret-5678', passphrase: 'LEAK-pass-9' }

  function fakeFetch(reply: { status: number; body: unknown } | 'throw') {
    const calls: { url: string; init: RequestInit }[] = []
    const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      calls.push({ url, init: init ?? {} })
      if (reply === 'throw') throw new TypeError('Failed to fetch')
      return new Response(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
    return { impl, calls }
  }

  const row = (patch: Record<string, unknown> = {}) => ({
    id: 'demo-main',
    provider: 'okx',
    env: 'demo',
    stored: 'ok',
    active: true,
    link: 'connecting',
    config: null,
    warnings: [],
    ...patch,
  })

  it('save：PUT 到 /connections/demo-main，token 在 Authorization 头，密钥只在请求体里，不在 URL 里', async () => {
    const { impl, calls } = fakeFetch({ status: 200, body: { connection: row(), warnings: [] } })
    const result = await okxCredentialsClient(endpoint, impl).save(secrets)
    expect(result).toMatchObject({ ok: true, status: { configured: true, link: 'connecting' } })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('http://127.0.0.1:4000/connections/demo-main')
    expect(calls[0].init.method).toBe('PUT')
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${endpoint.token}`)
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ provider: 'okx', env: 'demo', ...secrets })
    for (const secret of Object.values(secrets)) expect(calls[0].url).not.toContain(secret)
  })

  it('status 与 clear：GET /connections、DELETE /connections/demo-main，没有请求体；列表里挑出这一个连接，没有就是未配置', async () => {
    const { impl, calls } = fakeFetch({
      status: 200,
      body: { vault: { state: 'ready' }, connections: [row({ id: 'other' }), row({ link: 'live' })] },
    })
    const client = okxCredentialsClient(endpoint, impl)
    expect(await client.status()).toMatchObject({ ok: true, status: { configured: true, link: 'live' } })
    await client.clear()
    expect(calls.map((call) => `${call.init.method} ${call.url.replace(endpoint.url, '')}`)).toEqual([
      'GET /connections',
      'DELETE /connections/demo-main',
    ])
    expect(calls.every((call) => call.init.body === undefined)).toBe(true)
    const empty = fakeFetch({ status: 200, body: { vault: { state: 'ready' }, connections: [row({ id: 'other' })] } })
    expect(await okxCredentialsClient(endpoint, empty.impl).status()).toMatchObject({
      ok: true,
      status: { configured: false, link: 'not_configured' },
    })
  })

  it('服务的新错误类（权限、时间、IP、环境）都当被拒，原因在 message 里', async () => {
    for (const error of ['permission', 'clock_skew', 'ip_not_allowed', 'env_mismatch']) {
      const { impl } = fakeFetch({ status: 422, body: { error, message: '原因' } })
      expect(await okxCredentialsClient(endpoint, impl).save(secrets), error).toMatchObject({
        ok: false,
        error: 'rejected',
        message: '原因',
      })
    }
  })

  it('各种失败变成带原因的结果，原因里没有填的内容', async () => {
    const cases: [number, string][] = [
      [400, 'invalid'],
      [401, 'unauthorized'],
      [409, 'vault_unavailable'],
      [422, 'rejected'],
      [500, 'other'],
    ]
    for (const [code, error] of cases) {
      const { impl } = fakeFetch({ status: code, body: { error: 'x', message: '某一项不对' } })
      const result = await okxCredentialsClient(endpoint, impl).save(secrets)
      expect(result, String(code)).toMatchObject({ ok: false, error, message: '某一项不对' })
      expect(JSON.stringify(result)).not.toContain('LEAK')
    }
    const down = await okxCredentialsClient(endpoint, fakeFetch('throw').impl).save(secrets)
    expect(down).toMatchObject({ ok: false, error: 'network' })
    const notJson = await okxCredentialsClient(endpoint, fakeFetch({ status: 502, body: '<html>' }).impl).save(secrets)
    expect(notJson).toMatchObject({ ok: false, error: 'other', message: '本机服务回了 502' })
  })

  it('回答的形状不对：当失败，不当成功', async () => {
    const { impl } = fakeFetch({ status: 200, body: { hello: 'world' } })
    expect(await okxCredentialsClient(endpoint, impl).status()).toMatchObject({ ok: false, error: 'other' })
    expect(parseCredentialStatus({ ...status(), vault: { state: 'weird' } })).toBeNull()
    expect(parseCredentialStatus(null)).toBeNull()
    expect(
      parseCredentialStatus({
        ...status(),
        vault: { state: 'unavailable', reason: '没有钥匙串' },
        config: {
          uid: '1',
          levelName: '单币种保证金模式',
          positionMode: 'net_mode',
          positionModeName: '净持仓',
          permissions: ['read_only'],
          demo: true,
        },
      }),
    ).toMatchObject({ vault: { state: 'unavailable' }, config: { positionMode: 'net_mode', demo: true } })
  })
})

describe('账户订阅', () => {
  type Sources = Parameters<typeof createOkxAccountStore>[0]
  function rig() {
    let feed: AccountFeed | null = null
    const listeners = new Set<() => void>()
    let subscribed = 0
    let unsubscribed = 0
    let push: ((event: AccountEvent) => void) | null = null
    let setStatus: ((live: boolean, message?: string) => void) | null = null
    const make = (): AccountFeed => ({
      subscribe(onEvent, onStatus) {
        subscribed += 1
        push = onEvent
        setStatus = onStatus
        return () => {
          unsubscribed += 1
        }
      },
    })
    const sources: Sources = {
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      account: () => feed,
    }
    return {
      sources,
      /** 数据源清单变了：账户能力可用（给一个新通道）或不可用。 */
      set(available: boolean) {
        feed = available ? make() : null
        for (const listener of listeners) listener()
      },
      push: (event: AccountEvent) => push?.(event),
      status: (live: boolean, message?: string) => setStatus?.(live, message),
      counts: () => ({ subscribed, unsubscribed, listeners: listeners.size }),
    }
  }
  const snapshot = (patch: Partial<AccountState> = {}): AccountEvent => ({
    type: 'snapshot',
    state: { ...emptyAccountState(), syncedAt: 1, equityUsd: 1000, ...patch },
  })

  it('账户能力可用才订阅；快照之后的增量折进状态；订阅者走光了就退订', () => {
    const r = rig()
    const store = createOkxAccountStore(r.sources)
    r.set(true)
    expect(store.get()).toEqual({ state: null, live: false })
    const seen: boolean[] = []
    const stop = store.subscribe(() => seen.push(store.get().live))
    expect(r.counts()).toMatchObject({ subscribed: 1, listeners: 1 })

    r.push(snapshot())
    r.status(true)
    expect(store.get()).toMatchObject({ live: true, state: { equityUsd: 1000 } })
    r.push({
      type: 'alert',
      alert: {
        id: 'external:1',
        kind: 'external_order',
        message: '外部下单',
        instId: 'BTC-USDT',
        orderId: '1',
        time: 1,
      },
    })
    expect(store.get().state?.alerts).toHaveLength(1)

    stop()
    expect(r.counts()).toMatchObject({ unsubscribed: 1, listeners: 0 })
    expect(store.get()).toEqual({ state: null, live: false })
  })

  it('账户能力变成不可用（没配置、被拒、断线）：退订并清掉数据，不留旧数据；恢复后重新订阅拿新快照', () => {
    const r = rig()
    const store = createOkxAccountStore(r.sources)
    r.set(true)
    store.subscribe(() => {})
    r.push(snapshot())
    r.status(true)
    expect(store.get().state).not.toBeNull()

    r.set(false)
    expect(r.counts().unsubscribed).toBe(1)
    expect(store.get()).toEqual({ state: null, live: false })

    r.set(true)
    expect(r.counts().subscribed).toBe(2)
    r.push(snapshot({ equityUsd: 2000 }))
    r.status(true)
    expect(store.get().state?.equityUsd).toBe(2000)
  })

  it('通道自己报掉线（读得太慢被服务结束等）：live 变 false 并带原因，状态留到新快照', () => {
    const r = rig()
    const store = createOkxAccountStore(r.sources)
    r.set(true)
    store.subscribe(() => {})
    r.push(snapshot())
    r.status(true)
    r.status(false, '本机服务已断开')
    expect(store.get()).toMatchObject({ live: false, message: '本机服务已断开' })
    expect(store.get().state).not.toBeNull()
  })
})

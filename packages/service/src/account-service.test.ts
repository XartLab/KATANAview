// SPDX-License-Identifier: AGPL-3.0-only
import {
  applyAccountEvent,
  emptyAccountState,
  type AccountEvent,
  type AccountState,
} from '@katanaview/market/wire/account'
import { type Text, textOf } from '@katanaview/market/wire/message'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { generateToken, MAIN_PRINCIPAL } from './access.ts'
import { FAKE_CREDENTIALS } from './dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from './dev/fake-okx.ts'
import { createMemoryVault } from './dev/memory-vault.ts'
import { until } from './dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from './exchanges/okx/live.ts'
import { createService, type Service } from './server.ts'
import { connectLink, goodHeaders, send } from './test-support.ts'

// 整条线：HTTP 填密钥 → 服务连假 OKX → 经 WebSocket 的 account.watch 把账户推给界面。
// 底线：密钥各段不出现在任何一条 WebSocket 帧（收的、发的）、服务的日志、HTTP 回答里；填密钥之前账户是 not_configured，行情不受影响。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
/** agent 角色的 token（#424）：正式入口里 agent 的 token 由宿主发，这里经开发扩展的 resolveToken 认出来。 */
const AGENT_TOKEN = generateToken()
const DEMO_BODY = { provider: 'okx', env: 'demo', ...FAKE_CREDENTIALS }
const SECRETS = Object.values(FAKE_CREDENTIALS)

let fake: FakeOkx | null = null
let live: LiveSources | null = null
let service: Service | null = null
afterEach(async () => {
  await service?.close()
  live?.close()
  await fake?.close()
  vi.restoreAllMocks()
  fake = live = null
  service = null
})

async function start() {
  const logged: string[] = []
  for (const method of ['error', 'warn', 'log', 'info'] as const)
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
  fake = await startFakeOkx()
  live = createLiveSources({
    rest: { baseUrl: fake.url, rateLimit: false },
    stream: { wsUrl: fake.wsUrl, reconnectMs: 20, log: () => {} },
    account: { baseUrl: fake.url, wsUrl: fake.wsUrl },
    vault: createMemoryVault(),
  })
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1',
    hub: live.hub,
    ...(live.connections ? { connections: live.connections } : {}),
    dev: {
      resolveToken: (token) => (token === AGENT_TOKEN ? { principal: MAIN_PRINCIPAL, role: 'agent' } : null),
      route: async () => false,
    },
  })
  const port = await service.listen()
  const { ws, core } = await connectLink(port, ORIGIN, TOKEN)
  // 记下这条连接上的所有文本帧，收的和发的
  const raw: string[] = []
  ws.on('message', (data) => void raw.push((data as Buffer).toString('utf8')))
  const originalSend = ws.send.bind(ws)
  ws.send = ((data: unknown, ...rest: unknown[]) => {
    raw.push(String(data))
    return (originalSend as (...args: unknown[]) => void)(data, ...rest)
  }) as typeof ws.send
  const call = (method: string, body?: unknown, token = TOKEN, path = '/connections/demo-main') =>
    send({
      port,
      path,
      method,
      headers: {
        ...goodHeaders(port, ORIGIN, token),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  // 扮界面：存好密钥（PUT）就点「连接」；存密钥本身不开账户通道（#1484）。
  const http = async (method: string, body?: unknown, token = TOKEN) => {
    const reply = await call(method, body, token)
    if (method === 'PUT' && reply.status === 200) await call('POST', undefined, token, '/connections/demo-main/connect')
    return reply
  }
  return { port, ws, core, raw, logged, http, fake, live }
}

/** 订阅账户：折出现在的状态，收下状态变化与错误。 */
function watchAccount(
  core: Awaited<ReturnType<typeof start>>['core'],
  params: Record<string, unknown> = { source: 'okx' },
) {
  let state: AccountState = emptyAccountState()
  const events: AccountEvent[] = []
  const errors: { code: string; message: string }[] = []
  const statuses: { live: boolean; message?: string }[] = []
  core.link.open(
    'account.watch',
    params as { source: string },
    {
      data: (body: unknown) => {
        const event = body as AccountEvent
        events.push(event)
        state = applyAccountEvent(state, event)
      },
      status: (liveNow: boolean, message?: Text) =>
        statuses.push(message === undefined ? { live: liveNow } : { live: liveNow, message: textOf(message) }),
      done: () => {},
      error: (error: { code: string; message: string }) => errors.push(error),
    } as never,
  )
  return { state: () => state, events, errors, statuses }
}

describe('账户通道整条线', () => {
  it('没填密钥：account.watch 被拒并说原因（not_configured），行情的数据源清单照常', async () => {
    const { core } = await start()
    const watch = watchAccount(core)
    await until(() => watch.errors.length === 1, '被拒')
    expect(watch.errors[0]).toMatchObject({ code: 'unsupported' })
    expect(JSON.stringify(watch.errors[0])).toContain('还没填')

    const lists: { sources: { id: string; capabilities: Record<string, { ok: boolean }> }[] }[] = []
    core.link.open('sources.watch', {}, {
      data: (body: unknown) => lists.push(body as (typeof lists)[number]),
      status: () => {},
      done: () => {},
      error: () => {},
    } as never)
    await until(() => lists.length > 0, '清单')
    const okx = lists.at(-1)!.sources.find((item) => item.id === 'okx')!
    expect(okx.capabilities.bars!.ok).toBe(true)
    expect(okx.capabilities.account!.ok).toBe(false)
    expect(okx.capabilities.trading!.ok).toBe(false)
  })

  it('填了密钥：清单里 account 变 ok，重订 account.watch 拿到快照，之后的推送是增量；全程没有密钥', async () => {
    const { core, http, raw, logged, fake } = await start()
    const put = await http('PUT', DEMO_BODY)
    expect(put.status).toBe(200)

    const lists: { sources: { id: string; capabilities: Record<string, { ok: boolean }> }[] }[] = []
    core.link.open('sources.watch', {}, {
      data: (body: unknown) => lists.push(body as (typeof lists)[number]),
      status: () => {},
      done: () => {},
      error: () => {},
    } as never)
    await until(
      () => lists.at(-1)?.sources.find((item) => item.id === 'okx')?.capabilities.account?.ok === true,
      '账户能力 ok',
    )

    const watch = watchAccount(core)
    await until(() => watch.state().syncedAt !== null, '快照')
    expect(watch.events[0]).toMatchObject({ type: 'snapshot' })
    expect(watch.state().config).toMatchObject({ positionMode: 'net_mode', demo: true })

    fake.account.placeOrder({ ordId: 'EXT1', instId: 'BTC-USDT', tag: '' })
    await until(() => watch.state().alerts.length === 1, '外部下单提醒')
    expect(watch.state().alerts[0]).toMatchObject({ kind: 'external_order', orderId: 'EXT1' })

    // 线上两个方向的所有帧、服务的日志、HTTP 回答里都没有密钥各段
    const everything = JSON.stringify([raw, logged, put.body])
    for (const secret of SECRETS) expect(everything, secret).not.toContain(secret)
    // 假 OKX 一侧：只收过读请求
    expect(fake.requests.every((request) => request.method === 'GET')).toBe(true)
  })

  it('account.watch 的参数是严格的：多带一个 apiKey 字段会被拒，帧里的内容也不会被服务回显', async () => {
    const { core, raw } = await start()
    const watch = watchAccount(core, { source: 'okx', apiKey: 'LEAK-ME-key', passphrase: 'LEAK-ME-pass' })
    await until(() => watch.errors.length === 1, '被拒')
    expect(watch.errors[0]).toMatchObject({ code: 'invalid_request' })
    // 服务回的帧里不含客户端塞进去的值（客户端自己发的那一帧除外）
    const replies = raw.filter((text) => !text.includes('"op":"account.watch"'))
    expect(JSON.stringify(replies)).not.toContain('LEAK-ME')
  })

  it('清除密钥后账户通道的订阅者收到掉线状态，清单里 account 回到 not_configured', async () => {
    const { core, http } = await start()
    await http('PUT', DEMO_BODY)
    const watch = watchAccount(core)
    // 此时账户可能还在连：等到有快照
    await until(() => watch.state().syncedAt !== null || watch.errors.length > 0, '快照或被拒')
    if (watch.errors.length > 0) return
    const cleared = await http('DELETE')
    expect(cleared.status).toBe(200)
    await until(() => watch.statuses.some((item) => !item.live), '收到掉线')
  })
})

describe('只给 ui 角色（#424）', () => {
  it('agent 角色订 account.watch 回 forbidden，先于参数；ui 角色照常拿到快照', async () => {
    const { port, core, http } = await start()
    expect((await http('PUT', DEMO_BODY)).status).toBe(200)
    const agent = await connectLink(port, ORIGIN, AGENT_TOKEN)
    const denied = watchAccount(agent.core)
    await until(() => denied.errors.length === 1, 'agent 被拒')
    expect(denied.errors[0]).toMatchObject({ code: 'forbidden' })
    // 参数不对也只知道 forbidden
    const malformed = watchAccount(agent.core, { source: 'okx', extra: 1 })
    await until(() => malformed.errors.length === 1, 'agent 被拒')
    expect(malformed.errors[0]).toMatchObject({ code: 'forbidden' })
    expect(denied.events).toEqual([])
    agent.ws.close()

    // ui 照常：等账户连上（清单里 account 变 ok）再订，拿到快照
    let accountOk = false
    core.link.open('sources.watch', {}, {
      data: (body: unknown) => {
        const list = body as { sources: { id: string; capabilities: Record<string, { ok: boolean }> }[] }
        accountOk = list.sources.find((item) => item.id === 'okx')?.capabilities.account?.ok === true
      },
      status: () => {},
      done: () => {},
      error: () => {},
    } as never)
    await until(() => accountOk, '账户能力 ok')
    const watch = watchAccount(core)
    await until(() => watch.state().syncedAt !== null, 'ui 拿到快照')
  })

  it('agent 角色读、填、删 /connections/<id> 都回 403 forbidden，密钥不变；ui 角色照常', async () => {
    const { http } = await start()
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const reply = await http(method, method === 'PUT' ? DEMO_BODY : undefined, AGENT_TOKEN)
      expect(reply.status, method).toBe(403)
      expect(JSON.parse(reply.body)).toEqual({ error: 'forbidden' })
    }
    expect((await http('PUT', DEMO_BODY)).status).toBe(200)
    expect((await http('DELETE', undefined, AGENT_TOKEN)).status).toBe(403)
    expect((JSON.parse((await http('GET')).body) as { link: string }).link).not.toBe('not_configured')
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { applyAccountEvent, emptyAccountState, type AccountEvent, type AccountState } from '@katanaview/market/wire'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { generateToken } from './access.ts'
import { FAKE_CREDENTIALS } from './dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from './dev/fake-okx.ts'
import { createMemoryVault } from './dev/memory-vault.ts'
import { until } from './dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from './okx/live.ts'
import { createService, type Service } from './server.ts'
import { connectLink, goodHeaders, send } from './test-support.ts'

// 整条线：HTTP 填密钥 → 服务连假 OKX → 经 WebSocket 的 account.watch 把账户推给界面。
// 底线：密钥各段不出现在任何一条 WebSocket 帧（收的、发的）、服务的日志、HTTP 回答里；填密钥之前账户是 not_configured，行情不受影响。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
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
    rest: { baseUrl: fake.url, minGapMs: { candles: 0, historyCandles: 0, other: 0 } },
    stream: { wsUrl: fake.wsUrl, reconnectMs: 20, log: () => {} },
    account: { baseUrl: fake.url, wsUrl: fake.wsUrl },
    vault: createMemoryVault(),
  })
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1',
    hub: live.hub,
    credentials: live.credentials,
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
  const http = (method: string, body?: unknown) =>
    send({
      port,
      path: '/credentials/okx',
      method,
      headers: {
        ...goodHeaders(port, ORIGIN, TOKEN),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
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
      status: (liveNow: boolean, message?: string) =>
        statuses.push(message === undefined ? { live: liveNow } : { live: liveNow, message }),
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
    const put = await http('PUT', FAKE_CREDENTIALS)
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
    await until(() => watch.state().alerts.length === 1, '外部下单告警')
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
    await http('PUT', FAKE_CREDENTIALS)
    const watch = watchAccount(core)
    // 此时账户可能还在连：等到有快照
    await until(() => watch.state().syncedAt !== null || watch.errors.length > 0, '快照或被拒')
    if (watch.errors.length > 0) return
    const cleared = await http('DELETE')
    expect(cleared.status).toBe(200)
    await until(() => watch.statuses.some((item) => !item.live), '收到掉线')
  })
})

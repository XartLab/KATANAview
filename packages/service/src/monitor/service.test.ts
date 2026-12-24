// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { startFakeSmtp, TEST_CERT, type FakeSmtp } from '../dev/fake-smtp.ts'
import { bridgeFrame } from '../dev/fake-engine.ts'
import { createInboxStore } from '../inbox/store.ts'
import type { SourceScope } from '../sources.ts'
import { createMonitorService, type MonitorService } from './service.ts'

// 验收的第二条在服务这一层的版本（#1991）：假 Webhook 接收端、没有任何前端；行情越线、同类合并、静默、渠道失败隔离、监控规则。
// 时间用手动钟：1 秒一拍的判定与到期由测试推进。

const SYMBOL = 'BTCUSDT.OKX'
const info: SourceInfo = {
  id: 'okx',
  venues: ['OKX'],
  name: 'OKX',
  scope: 'test',
  note: '',
  firstTime: 0,
  state: 'ready',
  capabilities: { bars: { ok: true }, quotes: { ok: true }, trades: { ok: true } },
}

function rig() {
  let now = 1_000_000
  const ticks: (() => void)[] = []
  const clock = {
    now: () => now,
    every: (_ms: number, tick: () => void) => {
      ticks.push(tick)
      return () => {}
    },
  }
  // 服务包不引图表包：测试只关心成交的价与时间，按这个形状造。
  type Trade = { time: number; price: number; size: number; side: string }
  let trades: ((batch: Trade[]) => void) | null = null
  const source = {
    feed: {
      subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
        trades = onTrades
        return () => {
          trades = null
        }
      },
    },
  } as unknown as ServedSource
  let engineListener: ((view: EngineView) => void) | null = null
  let infos: SourceInfo[] = [info]
  const listeners = new Set<() => void>()
  const scope = {
    clock,
    sources: {
      list: () => infos,
      subscribe: (listener: () => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    resolve: () => source,
    engine: {
      watch: (listener: (view: EngineView) => void) => {
        engineListener = listener
        return () => {}
      },
    },
  } as unknown as SourceScope
  return {
    scope,
    advance: (ms: number) => {
      now += ms
      for (const tick of ticks) tick()
    },
    setSources: (next: SourceInfo[]) => {
      infos = next
      for (const listener of listeners) listener()
    },
    trade: (price: number) => trades?.([{ time: now, price, size: 1, side: 'buy' }]),
    engine: (frame: Record<string, unknown> = {}) =>
      engineListener?.({
        link: 'connected',
        url: 'ws://x',
        snapshot: engineSnapshotSchema.parse(bridgeFrame(frame)),
        budgets: {},
        receivedAt: now,
      }),
  }
}

type Received = { path: string; body: Record<string, unknown> }
const servers: Server[] = []
const services: MonitorService[] = []
const mailServers: FakeSmtp[] = []

async function receiver(status = 200) {
  const received: Received[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      received.push({
        path: request.url ?? '',
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
      })
      response.writeHead(status)
      response.end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  return { received, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

async function build(vault = createMemoryVault()) {
  const fixture = rig()
  const inbox = createInboxStore()
  const service = createMonitorService({
    scope: fixture.scope,
    inbox,
    vault,
    groupWaitMs: 20,
    sendOptions: { retries: 0, timeoutMs: 1000 },
  })
  services.push(service)
  return { ...fixture, service, inbox }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function flush(service: MonitorService) {
  await wait(40)
  await service.settled()
}

afterEach(async () => {
  for (const service of services.splice(0)) service.close()
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve))
  for (const server of mailServers.splice(0)) await server.close()
})

describe('服务端判定告警', () => {
  it('行情越线：没有任何前端，接收端收到含品种与原因的推送', async () => {
    const { service, trade, advance } = await build()
    const hook = await receiver()
    expect(service.destinations.addDestination({ name: 'hook', url: `${hook.url}/x`, preset: 'json' })).toMatchObject({
      name: 'hook',
    })
    expect(service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 70_000 })).toMatchObject({
      ok: true,
    })
    advance(1000)
    trade(69_000)
    expect(hook.received).toEqual([])
    trade(70_500)
    await flush(service)
    expect(hook.received).toHaveLength(1)
    expect(hook.received[0]?.body).toMatchObject({
      code: 'alert.price',
      subject: SYMBOL,
      tier: 'action',
      needsAction: true,
    })
    expect(String(hook.received[0]?.body.text)).toContain(SYMBOL)
    expect(String(hook.received[0]?.body.text)).toContain('上穿')
  })

  it('推送后 15 分钟没人确认：告警进「已升级」并再推一次；确认后不再升级', async () => {
    const { service, trade, advance } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: `${hook.url}/x`, preset: 'json' })
    const created = service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 70_000 })
    const id = created.ok ? created.id! : ''
    advance(1000)
    trade(69_000)
    trade(70_500)
    await flush(service)
    expect(service.alertsView().escalated).toEqual([])
    advance(15 * 60_000 + 1000)
    await flush(service)
    expect(service.alertsView().escalated).toEqual([id])
    expect(hook.received).toHaveLength(2)
    expect(hook.received[1]?.body).toMatchObject({ escalated: true })
    expect(service.ack(id)).toBe(true)
    expect(service.alertsView().escalated).toEqual([])
    advance(30 * 60_000)
    await flush(service)
    expect(hook.received).toHaveLength(2)
  })

  it('同类事件窗口内触发五次，只收到一条合并通知', async () => {
    const { service, trade, advance } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    service.act({ type: 'create', symbol: SYMBOL, condition: 'cross', price: 100, repeat: 'every' })
    advance(1000)
    trade(90)
    for (const price of [110, 90, 110, 90, 110]) trade(price)
    await flush(service)
    expect(hook.received).toHaveLength(1)
    expect(hook.received[0]?.body.count).toBe(5)
    expect(service.view().events.filter((event) => event.code === 'alert.price')).toHaveLength(5)
  })

  it('静默窗口内触发：没推送，通知中心与事件流有记录', async () => {
    const { service, trade, advance, inbox } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    service.silences.addSilence({ from: 0, to: 9_000_000, note: '维护', code: 'alert.price' })
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flush(service)
    expect(hook.received).toEqual([])
    expect(inbox.read().entries[0]?.body).toContain('静默中')
    expect(service.view().events.some((event) => event.code === 'alert.price')).toBe(true)
  })

  it('一个渠道返回失败：界面读得到原因，别的渠道照发，原因里没有地址', async () => {
    const { service, trade, advance } = await build()
    const bad = await receiver(500)
    const good = await receiver()
    service.destinations.addDestination({ name: 'bad', url: `${bad.url}/secret-token`, preset: 'json' })
    service.destinations.addDestination({ name: 'good', url: good.url, preset: 'json' })
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flush(service)
    expect(good.received).toHaveLength(1)
    const failed = service.view().alerts.deliveries.find((delivery) => delivery.destination === 'bad')
    expect(failed).toMatchObject({ ok: false })
    expect(failed?.reason).toContain('HTTP 500')
    expect(JSON.stringify(service.view())).not.toContain('secret-token')
    expect(service.view().events.some((event) => event.code === 'channel.failed')).toBe(true)
  })

  it('渠道的地址不进视图，也不进存档的明文', async () => {
    const { service } = await build()
    const added = service.destinations.addDestination({
      name: 'hook',
      url: 'https://hooks.example.invalid/very-secret',
      preset: 'feishu',
    })
    expect(added).toMatchObject({ host: 'hooks.example.invalid' })
    expect(JSON.stringify(service.view().alerts.destinations)).not.toContain('very-secret')
  })

  it('保险箱写失败：回 vault_unavailable，不存半截渠道', async () => {
    const vault = createMemoryVault()
    const { service } = await build({
      ...vault,
      write: () => {
        throw new Error('disk full')
      },
    })
    expect(
      service.destinations.addDestination({ name: 'x', url: 'https://example.invalid/h', preset: 'json' }),
    ).toEqual({
      error: 'vault_unavailable',
    })
    expect(service.view().alerts.destinations).toEqual([])
  })

  it('渠道地址不合规：拒绝并给原因', async () => {
    const { service } = await build()
    expect(service.destinations.addDestination({ name: 'x', url: 'ftp://a', preset: 'json' })).toEqual({
      error: '地址要以 http:// 或 https:// 开头',
    })
  })

  it('监控规则：实例错误数到阈值，出事件并推送；读数掉回去解除', async () => {
    const { service, engine, advance } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    const strategy = (errors: string[]) => ({
      strategies: [{ ...(bridgeFrame().strategies as Record<string, unknown>[])[0], errors }],
    })
    engine(strategy([]))
    expect(
      service.rules.addRule({
        name: '实例错误率超限',
        target: 'instance:*',
        metric: 'errors',
        threshold: 3,
        tier: 'action',
      }),
    ).toMatchObject({ metric: 'errors' })
    engine(strategy(['a', 'b']))
    await flush(service)
    expect(hook.received).toEqual([])
    engine(strategy(['a', 'b', 'c']))
    await flush(service)
    expect(hook.received).toHaveLength(1)
    expect(hook.received[0]?.body).toMatchObject({ code: 'alert.health', subject: 'trend-btc' })
    expect(service.view().events.find((event) => event.code === 'alert.health')?.resolvedAt).toBeNull()
    advance(6 * 60_000)
    service.monitor.refresh()
    expect(service.view().events.find((event) => event.code === 'alert.health')?.resolvedAt).not.toBeNull()
  })

  it('签名密钥和地址一样是秘密：视图只说设了没有，不回显', async () => {
    const { service } = await build()
    const added = service.destinations.addDestination({
      name: 'hook',
      url: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc',
      preset: 'feishu',
      secret: 'very-secret-signing-key',
    })
    expect(added).toMatchObject({ signed: true })
    expect(JSON.stringify(service.view())).not.toContain('very-secret-signing-key')
    expect(
      service.destinations.addDestination({ name: 'plain', url: 'https://hooks.example.invalid/x', preset: 'slack' }),
    ).toMatchObject({ signed: false })
    expect(
      service.destinations.addDestination({
        name: 'bad',
        url: 'https://hooks.example.invalid/y',
        preset: 'slack',
        secret: 'nope',
      }),
    ).toEqual({ error: '这个渠道没有签名密钥这一项' })
  })

  it('监控规则可以只发给选定的渠道；选的渠道删光了就回到发给所有开着的', async () => {
    const { service, engine } = await build()
    const first = await receiver()
    const second = await receiver()
    const a = service.destinations.addDestination({ name: 'a', url: first.url, preset: 'json' })
    const b = service.destinations.addDestination({ name: 'b', url: second.url, preset: 'json' })
    if ('error' in a || 'error' in b) throw new Error('渠道没加上')
    const strategy = (errors: string[]) => ({
      strategies: [{ ...(bridgeFrame().strategies as Record<string, unknown>[])[0], errors }],
    })
    engine(strategy([]))
    const rule = service.rules.addRule({
      name: '只发 a',
      target: 'instance:*',
      metric: 'errors',
      threshold: 1,
      tier: 'action',
      destinations: [a.id],
    })
    expect(rule).toMatchObject({ destinations: [a.id] })
    expect(
      service.rules.addRule({
        name: '渠道不存在',
        target: 'instance:*',
        metric: 'errors',
        threshold: 1,
        tier: 'action',
        destinations: ['dffffffff'],
      }),
    ).toEqual({ error: 'invalid' })
    engine(strategy(['x']))
    await flush(service)
    expect(first.received).toHaveLength(1)
    expect(second.received).toEqual([])
    service.destinations.removeDestination(a.id)
    expect(service.view().alerts.rules[0]).not.toHaveProperty('destinations')
  })

  it('页面读的告警镜像：没变指纹不变，变了才变；数据源掉线时生效的告警标「判断不了」', async () => {
    const { service, setSources, trade, advance } = await build()
    const empty = service.alertsView()
    expect(empty).toMatchObject({ alerts: [], log: [], escalated: [], unjudged: [] })
    expect(service.alertsView().rev).toBe(empty.rev)
    const created = service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    const id = created.ok ? created.id! : ''
    const armed = service.alertsView()
    expect(armed.rev).not.toBe(empty.rev)
    expect(armed.alerts.map((alert) => alert.id)).toEqual([id])
    expect(armed.unjudged).toEqual([])
    setSources([{ ...info, state: 'unavailable' }])
    const down = service.alertsView()
    expect(down.unjudged).toEqual([id])
    expect(down.rev).not.toBe(armed.rev)
    setSources([info])
    expect(service.alertsView().unjudged).toEqual([])
    advance(1000)
    trade(90)
    trade(110)
    const fired = service.alertsView()
    expect(fired.log).toHaveLength(1)
    expect(fired.alerts[0]?.status).toBe('triggered')
    expect(fired.unjudged).toEqual([])
  })

  it('建告警时服务没有这个品种的行情源：照实回答，不建成一条永远不触发的告警', async () => {
    const { service, setSources } = await build()
    const refused = service.act({ type: 'create', symbol: 'BTCUSDT.BINANCE', condition: 'above', price: 100 })
    expect(refused).toMatchObject({ ok: false, message: { id: 'service.alerts.noSource' } })
    expect(service.alertsView().alerts).toEqual([])
    // 校验的问题先于行情源的问题说（价格不对不用先去看行情源）。
    expect(service.act({ type: 'create', symbol: 'BTCUSDT.BINANCE', condition: 'above', price: 0 })).toMatchObject({
      ok: false,
      message: { id: 'alerts.rule.priceBelowZero' },
    })
    // 恢复一条停掉的告警时来源已经没了：同样的回答，告警保持停止。
    const created = service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    const id = created.ok ? created.id! : ''
    service.act({ type: 'stop', id })
    setSources([])
    expect(service.act({ type: 'resume', id })).toMatchObject({ ok: false, message: { id: 'service.alerts.noSource' } })
    expect(service.alertsView().alerts[0]?.status).toBe('stopped')
  })

  it('没有任何数据时视图是空的，不编数', async () => {
    const { service } = await build()
    const view = service.view()
    expect(view.engine).toBeNull()
    expect(view.instances).toEqual([])
    expect(view.alerts.deliveries).toEqual([])
  })
})

describe('邮件渠道（#3089）', () => {
  const PASSWORD = 'auth-code-SECRET'
  async function withMail(security: 'ssl' | 'starttls' | 'none' = 'starttls', dataDir?: string) {
    const fixture = rig()
    const smtp = await startFakeSmtp({ security, password: PASSWORD })
    mailServers.push(smtp)
    const logs: string[] = []
    const service = createMonitorService({
      scope: fixture.scope,
      inbox: createInboxStore(),
      vault: createMemoryVault(),
      ...(dataDir ? { dataDir } : {}),
      groupWaitMs: 20,
      sendOptions: { retries: 0, timeoutMs: 1000 },
      emailOptions: { tls: { ca: TEST_CERT }, retries: 0, timeoutMs: 2000 },
      log: (message, error) => logs.push(`${message} ${String(error)}`),
    })
    services.push(service)
    const input = {
      name: '我的邮箱',
      host: 'localhost',
      port: smtp.port,
      security,
      from: 'bot@example.test',
      to: 'me@example.test；you@example.test',
      username: 'bot@example.test',
      password: PASSWORD,
    }
    return { ...fixture, service, smtp, logs, input }
  }

  it('添加：视图有服务器与收发件人，授权码只回「已设置」；alerts.json 里只有名字与预设', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-mail-'))
    const { service, input } = await withMail('starttls', dir)
    const added = service.destinations.addEmailDestination(input)
    expect(added).toMatchObject({
      preset: 'email',
      host: `localhost:${input.port}`,
      mail: { security: 'starttls', to: ['me@example.test', 'you@example.test'], passwordSet: true },
    })
    expect(JSON.stringify(service.view())).not.toContain(PASSWORD)
    const stored = readFileSync(join(dir, 'alerts.json'), 'utf8')
    expect(stored).not.toContain(PASSWORD)
    expect(stored).not.toContain('localhost')
    expect(stored).not.toContain('me@example.test')
  })

  it('测试发送：收件端收到测试邮件', async () => {
    const { service, smtp, input } = await withMail('ssl')
    const added = service.destinations.addEmailDestination(input)
    const id = 'id' in added ? added.id : ''
    expect(await service.test(id)).toEqual({ ok: true, attempts: 1 })
    expect((await smtp.waitFor(1)).subject).toBe('[KATANA] 测试邮件：通知渠道连通性测试')
  })

  it('授权码错：测试发送回认证失败的人话；原因、投递记录、事件流、日志里都没有授权码', async () => {
    const { service, input, logs, trade, advance } = await withMail('none')
    const added = service.destinations.addEmailDestination({ ...input, password: 'wrong-SECRET' })
    const id = 'id' in added ? added.id : ''
    const tested = await service.test(id)
    expect(tested).toMatchObject({ ok: false, attempts: 1 })
    expect(tested && !tested.ok && tested.reason).toContain('认证失败')
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flush(service)
    const view = JSON.stringify(service.view())
    expect(view).toContain('认证失败')
    for (const text of [view, JSON.stringify(tested), logs.join('\n')]) expect(text).not.toContain('wrong-SECRET')
  })

  it('价格告警推到邮件：上涨方向的行用涨色，跟页面同步来的涨跌约定换', async () => {
    const { service, smtp, input, trade, advance } = await withMail('starttls')
    service.destinations.addEmailDestination(input)
    service.setUpdown('cn')
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flush(service)
    const mail = await smtp.waitFor(1)
    expect(mail.subject).toBe(`[KATANA] 价格告警：${SYMBOL}`)
    expect(mail.text).toContain('仅供参考')
    expect(mail.html).toContain('color:#b3281f')
    expect(mail.to).toEqual(['me@example.test', 'you@example.test'])
  })

  it('选了邮件的监控规则也能只发给它；保险箱用不了就不存', async () => {
    const { service, input } = await withMail('none')
    const added = service.destinations.addEmailDestination(input)
    const id = 'id' in added ? added.id : ''
    expect(
      service.rules.addRule({
        name: 'r',
        target: 'engine',
        metric: 'errors',
        threshold: 1,
        tier: 'action',
        destinations: [id],
      }),
    ).toMatchObject({ destinations: [id] })
    const broken = createMonitorService({
      scope: rig().scope,
      inbox: createInboxStore(),
      vault: { ...createMemoryVault(), status: () => ({ state: 'unavailable' }) } as never,
    })
    services.push(broken)
    expect(broken.destinations.addEmailDestination(input)).toEqual({ error: 'vault_unavailable' })
  })
})

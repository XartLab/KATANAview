// SPDX-License-Identifier: AGPL-3.0-only
import { maskAddresses } from '../alerts/email'
import { listenHttp } from '../listen-http.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type Server } from 'node:http'
import { Socket, type AddressInfo } from 'node:net'
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import { type ServedSource } from '@katanaview/market/wire/source'
import type { Bar } from '@katanaview/market/datafeed'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
  let pushBar: ((bar: Bar) => void) | null = null
  let history: Bar[] = []
  const source = {
    feed: {
      subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
        trades = onTrades
        return () => {
          trades = null
        }
      },
      getBars: () => (history.length > 0 ? Promise.resolve([...history]) : Promise.reject(new Error('no bars'))),
      subscribeBars: (_request: unknown, onBar: (bar: Bar) => void) => {
        pushBar = onBar
        return () => {}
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
    setBars: (bars: Bar[]) => (history = bars),
    bar: (bar: Bar) => pushBar?.(bar),
    trade: (price: number) => trades?.([{ time: now, price, size: 1, side: 'buy' }]),
    engine: (frame: Record<string, unknown> = {}) =>
      engineListener?.({
        link: 'connected',
        url: 'ws://x',
        snapshot: engineSnapshotSchema.parse(
          // 引擎里策略号就是实例号；样例帧用的是手工计划的名字
          JSON.parse(JSON.stringify(bridgeFrame(frame)).replaceAll('Plan-demo', 'trend-btc')),
        ),
        records: {},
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
  await listenHttp(server)
  servers.push(server)
  return { received, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

async function build(vault = createMemoryVault(), dataDir?: string) {
  const fixture = rig()
  const inbox = createInboxStore()
  const service = createMonitorService({
    scope: fixture.scope,
    inbox,
    vault,
    ...(dataDir ? { dataDir } : {}),
    after: (ms, run) => {
      const timer = setTimeout(run, Math.min(ms, 20))
      return () => clearTimeout(timer)
    },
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
  it.each([
    ['worker', '工作进程仍在运行'],
    ['unknown', '状态不明，请核对'],
    ['stopped', '策略不再运行'],
  ] as const)('关面板时按工作进程的核对结果推送：%s', async (result, expected) => {
    const { service } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    await service.engineClosing(Promise.resolve(result))
    expect(hook.received).toHaveLength(1)
    const body = JSON.stringify(hook.received[0]?.body)
    expect(body).toContain(expected)
    if (result !== 'stopped') expect(body).not.toMatch(/引擎退出|策略不再运行|引擎随面板停了/)
  })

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
  const groupWaitMs = 20

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function controlMailClock(port: number) {
    const realTimeout = globalThis.setTimeout
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    // SMTP 问候的零延迟任务随真实 I/O 运行，发送期限和合并窗口只随测试推进。
    const manualTimeout = globalThis.setTimeout
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((run, ms, ...args) =>
      (ms ? manualTimeout : realTimeout)(run, ms, ...args),
    )
    // Node 的 socket 空闲计时绕过全局 setTimeout。只接管连到本例收件端的客户端。
    const setIdle = Socket.prototype.setTimeout
    const timers = new WeakMap<Socket, NodeJS.Timeout>()
    vi.spyOn(Socket.prototype, 'setTimeout').mockImplementation(function (this: Socket, ms, callback) {
      if (this.remotePort !== port) return setIdle.call(this, ms, callback)
      clearTimeout(timers.get(this)) // STARTTLS 升级前会取消明文连接的计时。
      if (callback) this.once('timeout', callback)
      if (ms) {
        const timer = setTimeout(() => this.emit('timeout'), ms)
        timers.set(this, timer)
        this.once('close', () => clearTimeout(timer))
      }
      return this
    })
  }

  async function flushMail(service: MonitorService) {
    vi.advanceTimersByTime(groupWaitMs)
    await service.settled()
  }

  async function withMail(
    security: 'ssl' | 'starttls' | 'none' = 'starttls',
    dataDir?: string,
    server: Parameters<typeof startFakeSmtp>[0] = {},
  ) {
    const fixture = rig()
    const smtp = await startFakeSmtp({ security, password: PASSWORD, ...server })
    mailServers.push(smtp)
    controlMailClock(smtp.port)
    const logs: string[] = []
    const service = createMonitorService({
      scope: fixture.scope,
      inbox: createInboxStore(),
      vault: createMemoryVault(),
      ...(dataDir ? { dataDir } : {}),
      groupWaitMs,
      sendOptions: { retries: 0, timeoutMs: 1000 },
      emailOptions: { tls: { ca: TEST_CERT }, retries: 0, timeoutMs: 2000 },
      log: (message, error) => logs.push(`${message} ${String(error)}`),
    })
    services.push(service)
    const input = {
      name: '我的邮箱',
      host: '127.0.0.1',
      port: smtp.port,
      security,
      from: 'bot@example.test',
      to: 'me@example.test；you@example.test',
      username: 'bot@example.test',
      password: PASSWORD,
    }
    /** 加一个渠道（服务先发测试邮件，假收件端会收到那一封）。 */
    const add = async (patch: Partial<typeof input> = {}) => {
      const added = await service.destinations.addEmailDestination({ ...input, ...patch })
      if (!('id' in added)) throw new Error(JSON.stringify(added))
      return added
    }
    return { ...fixture, service, smtp, logs, input, add }
  }

  it('添加：视图有服务器与收发件人，授权码只回「已设置」；alerts.json 里只有名字与预设', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-mail-'))
    const { service, input, add } = await withMail('starttls', dir)
    const added = await add()
    expect(added).toMatchObject({
      preset: 'email',
      host: `127.0.0.1:${input.port}`,
      mail: { security: 'starttls', to: ['me@example.test', 'you@example.test'], passwordSet: true },
    })
    expect(JSON.stringify(service.view())).not.toContain(PASSWORD)
    const stored = readFileSync(join(dir, 'alerts.json'), 'utf8')
    expect(stored).not.toContain(PASSWORD)
    expect(stored).not.toContain('localhost')
    expect(stored).not.toContain(input.host)
    expect(stored).not.toContain('me@example.test')
  })

  it('测试发送：收件端收到测试邮件', async () => {
    const { service, smtp, add } = await withMail('ssl')
    const { id } = await add()
    expect((await smtp.waitFor(1)).subject).toBe('[KATANA] 测试邮件：通知渠道连通性测试')
    expect(await service.test(id)).toEqual({ ok: true, attempts: 1 })
    expect((await smtp.waitFor(2)).subject).toBe('[KATANA] 测试邮件：通知渠道连通性测试')
  })

  it('授权码错：回认证失败的人话，不存渠道；返回值、视图、日志里都没有授权码', async () => {
    const { service, input, logs } = await withMail('none')
    const added = await service.destinations.addEmailDestination({ ...input, password: 'wrong-SECRET' })
    expect(added).toEqual({ failed: expect.stringMatching(/^认证失败/) })
    expect(service.view().alerts.destinations).toEqual([])
    for (const text of [JSON.stringify(added), JSON.stringify(service.view()), logs.join('\n')])
      expect(text).not.toContain('wrong-SECRET')
  })

  it('部分收件人被拒：算没通过，不存渠道，之后的告警不会发给收下的那个人', async () => {
    const { service, smtp, input, trade, advance } = await withMail('none')
    const added = await service.destinations.addEmailDestination({
      ...input,
      to: 'reject@example.test, me@example.test',
    })
    expect(added).toEqual({ failed: expect.stringContaining('部分收件人被拒') })
    expect(service.view().alerts.destinations).toEqual([])
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flushMail(service)
    expect(smtp.received).toHaveLength(1) // 只有那封测试邮件
  })

  it('测试还没回来：渠道不在列表里、告警不走它；这时服务停了也不落盘', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'katana-mail-'))
    let release = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { service, input, smtp, trade, advance } = await withMail('none', dir, { dataGate: gate })
    const pending = service.destinations.addEmailDestination(input)
    await smtp.waitFor(1)
    expect(service.view().alerts.destinations).toEqual([])
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flushMail(service)
    expect(smtp.received).toHaveLength(1)
    service.close()
    release()
    expect(await pending).toEqual({ error: 'closed' })
    expect(readFileSync(join(dir, 'alerts.json'), 'utf8')).toContain('"destinations":[]')
  })

  it('渠道名用发件邮箱（界面的默认）：地址打码、重名加序号，失败原因、投递记录、事件流里没有完整地址', async () => {
    const { service, smtp, add, trade, advance } = await withMail('none')
    const first = await add({ name: 'bot@example.test' })
    const second = await add({ name: 'bot@example.test' })
    expect([first.name, second.name]).toEqual(['b***@example.test', 'b***@example.test 2'])
    smtp.rejectPrefix = 'me'
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flushMail(service)
    // 渠道视图本身带着用户自己填的收发件人；别的部分都不该有。
    const view = service.view()
    const rest = { ...view, alerts: { ...view.alerts, destinations: [] } }
    expect(JSON.stringify(rest)).toContain('部分收件人被拒')
    expect(JSON.stringify(rest)).not.toMatch(/(bot|me|you)@example/)
  })

  it.each([
    '!!!@example.test',
    '+a@example.test',
    '，，x@example.test',
    'ops/@example.test',
    'o"p:s@example.test',
    '值班=o（二）@example.test',
  ])('地址里带少见的符号也打码：%s', (address) => {
    expect(maskAddresses(address)).toBe(`${address[0]}***@example.test`)
    expect(maskAddresses(`bot@example.test，${address}`)).toBe(`b***@example.test，${address[0]}***@example.test`)
  })

  it('随机拼的地址：每个 @ 前最多露一个字，前面隔着符号时再加一个', () => {
    const pick = (list: string, n: number) => list[n % list.length]
    let seed = 7
    const next = () => (seed = (seed * 48271) % 2147483647)
    for (let round = 0; round < 4000; round += 1) {
      const local = Array.from({ length: 2 + (next() % 6) }, () => pick('ab1!+/_-.=，；、。|', next())).join('')
      const masked = maskAddresses(`bot@example.test${pick(',;，；、。/|', next())}${local}@example.test`)
      expect(masked).toMatch(/^b\*{3}@(example\.test.)?[^*]\*{3}@example\.test$/)
    }
  })

  it.each(['，', '；', '、', ',', ' ', '。', '/'])('渠道名里写了两个地址，用「%s」隔开：两个都打码', async (gap) => {
    const { service, smtp, add, trade, advance } = await withMail('none')
    const { name } = await add({ name: `bot@example.test${gap}bob@example.test` })
    expect(name).toBe(`b***@example.test${gap}b***@example.test`)
    smtp.rejectPrefix = 'me'
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flushMail(service)
    const view = service.view()
    const rest = JSON.stringify({ ...view, alerts: { ...view.alerts, destinations: [] } })
    expect(rest).toContain('部分收件人被拒')
    expect(rest).not.toMatch(/(bot|bob|me|you)@example/)
  })

  it('价格告警推到邮件：上涨方向的行用涨色，跟页面同步来的涨跌约定换', async () => {
    const { service, smtp, add, trade, advance } = await withMail('starttls')
    await add()
    service.setUpdown('cn')
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 100 })
    advance(1000)
    trade(90)
    trade(110)
    await flushMail(service)
    const mail = await smtp.waitFor(2)
    expect(mail.subject).toBe(`[KATANA] 提醒触发：${SYMBOL}`)
    expect(mail.text).toContain('仅供参考')
    expect(mail.html).toContain('color:#b3281f')
    expect(mail.to).toEqual(['me@example.test', 'you@example.test'])
  })

  it('选了邮件的监控规则只发给它，Webhook 收不到；保险箱用不了就不存', async () => {
    const { service, input, add, engine, smtp } = await withMail('none')
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    const { id } = await add()
    const strategy = (errors: string[]) => ({
      strategies: [{ ...(bridgeFrame().strategies as Record<string, unknown>[])[0], errors }],
    })
    engine(strategy([]))
    expect(
      service.rules.addRule({
        name: 'r',
        target: 'instance:*',
        metric: 'errors',
        threshold: 1,
        tier: 'action',
        destinations: [id],
      }),
    ).toMatchObject({ destinations: [id] })
    engine(strategy(['x']))
    await flushMail(service)
    expect((await smtp.waitFor(2)).subject).not.toContain('测试邮件')
    // 规则之外的事件（实例报错本身）照旧发给所有渠道；这条规则的告警不进 Webhook。
    expect(JSON.stringify(hook.received)).not.toContain('监控告警')
    const broken = createMonitorService({
      scope: rig().scope,
      inbox: createInboxStore(),
      vault: { ...createMemoryVault(), status: () => ({ state: 'unavailable' }) } as never,
    })
    services.push(broken)
    expect(await broken.destinations.addEmailDestination(input)).toEqual({ error: 'vault_unavailable' })
  })
})

describe('按 K 线判定的提醒（指标、画线、策略信号）', () => {
  const MIN = 60_000
  const bars = (closes: readonly number[]): Bar[] =>
    closes.map((close, i) => ({ time: i * MIN, open: close, high: close, low: close, close, volume: 1 }))
  const alert = (patch: object = {}) =>
    ({
      type: 'create',
      symbol: SYMBOL,
      condition: 'above',
      price: 100,
      upper: null,
      window: null,
      repeat: 'every',
      watch: { interval: 'M1', timing: 'close', panel: 'p', left: { kind: 'price' }, label: '价格' },
      ...patch,
    }) as never

  it('收盘才推，正文写清是哪条线、哪根；页面读得到触发在哪根', async () => {
    const { service, setBars, bar, advance } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    // 钟在 1_000_000（第 16 根里）。
    setBars(bars(Array.from({ length: 17 }, () => 90)))
    expect(service.act(alert())).toMatchObject({ ok: true })
    await service.settled()
    expect(service.alertsView().faults).toEqual({})
    bar({ ...bars([110])[0]!, time: 16 * MIN })
    await flush(service)
    expect(hook.received).toEqual([])
    setBars(bars([...Array.from({ length: 16 }, () => 90), 110]))
    advance(MIN)
    await flush(service)
    expect(hook.received).toHaveLength(1)
    expect(String(hook.received[0]?.body.text)).toContain('BTCUSDT.OKX 价格 上穿 100（M1，收盘后） 提醒触发')
    expect(service.alertsView().log[0]).toMatchObject({ watch: { bar: 16 * MIN, label: '价格', value: 110 } })
    const id = service.alertsView().alerts[0]!.id
    expect(service.ack(id)).toBe(true)
  })

  it('备注含占位符（CAP-05）：服务推送按触发 K 线 OHLCV 展开模板并保留 ohlcv 快照', async () => {
    const { service, setBars, advance } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    setBars(bars(Array.from({ length: 17 }, () => 90)))
    expect(
      service.act(alert({ note: 'BUY {{ticker}}@{{exchange}} {{interval}} C={{close}} O={{open}}' })),
    ).toMatchObject({ ok: true })
    await service.settled()
    setBars(bars([...Array.from({ length: 16 }, () => 90), 110]))
    advance(MIN)
    await flush(service)
    expect(hook.received).toHaveLength(1)
    expect(String(hook.received[0]?.body.text)).toContain('BUY BTCUSDT@OKX M1 C=110 O=110')
    expect(service.alertsView().log[0]?.watch?.ohlcv).toMatchObject({ open: 110, close: 110 })
  })

  it('停机期间三条提醒都错过：重启后只推一条说明，再重启不再说', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kv-watch-'))
    try {
      const first = await build(createMemoryVault(), dir)
      first.setBars(bars(Array.from({ length: 17 }, () => 90)))
      for (const price of [100, 101, 102]) first.service.act(alert({ price }))
      await first.service.settled()
      first.service.close()
      for (const expected of [1, 0]) {
        const again = await build(createMemoryVault(), dir)
        const hook = await receiver()
        again.service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
        again.setBars(
          bars([...Array.from({ length: 18 }, () => 90), 110, 90, 110, ...Array.from({ length: 20 }, () => 90)]),
        )
        // 起来的那一刻还没有 K 线，15 秒后重试。
        again.advance(24 * MIN)
        await flush(again.service)
        await flush(again.service)
        expect(hook.received).toHaveLength(expected)
        if (expected === 1) {
          expect(hook.received[0]?.body.code).toBe('alert.missed')
          expect(String(hook.received[0]?.body.text)).toContain('3 条提醒一共发生过 6 次')
          expect(again.service.ack(again.service.alertsView().alerts[0]!.id)).toBe(true)
        }
        expect(again.service.alertsView().log).toHaveLength(3)
        again.service.close()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('数据源没了：过一分钟只推一条，两条提醒合着说；一直不好不再推，好了再说一次', async () => {
    const { service, setBars, setSources, advance } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    const all = bars(Array.from({ length: 200 }, () => 90))
    setBars(all.slice(0, 17))
    for (const price of [100, 101]) service.act(alert({ price }))
    await service.settled()
    const run = async (seconds: number) => {
      for (let i = 0; i < seconds; i++) advance(1000)
      await flush(service)
    }
    setSources([])
    await run(50)
    expect(hook.received).toEqual([])
    await run(15)
    expect(hook.received).toHaveLength(1)
    expect(hook.received[0]!.body).toMatchObject({ code: 'alert.unwatched' })
    expect(String(hook.received[0]!.body.text)).toContain('2 条提醒没在监控：没有连上的数据源')
    await run(3600)
    expect(hook.received).toHaveLength(1)
    setBars(all.slice(0, Math.floor((1_000_000 + 3665_000) / MIN) + 1))
    setSources([info])
    await service.settled()
    await run(5)
    expect(hook.received).toHaveLength(2)
    expect(hook.received[1]!.body).toMatchObject({ code: 'alert.watching' })
    expect(service.view().events.filter((event) => event.resolvedAt === null)).toEqual([])
  })

  it('推送停了、定时取数还行：不列进「没在监控」、不推送，只写明靠定时取数', async () => {
    const { service, setBars, advance } = await build()
    const all = bars(Array.from({ length: 40 }, () => 90))
    setBars(all.slice(0, 17))
    service.act(alert())
    await service.settled()
    for (let i = 1; i <= 300; i++) {
      setBars(all.slice(0, Math.floor((1_000_000 + i * 1000) / MIN) + 1))
      advance(1000)
      await service.settled()
    }
    const view = service.alertsView()
    expect(view.unjudged).toEqual([])
    expect(Object.values(view.faults)).toMatchObject([{ code: 'polling' }])
    expect(service.view().events.filter((event) => event.code.startsWith('alert.'))).toEqual([])
  })

  it('脚本坏了马上说，不等；删了提醒就算处理掉', async () => {
    const { service, setBars, advance } = await build()
    setBars(bars(Array.from({ length: 17 }, () => 90)))
    const left = { kind: 'script', layer: 's', source: '不是脚本', slots: 1, inputs: [], output: 0 }
    service.act(alert({ watch: { interval: 'M1', timing: 'close', panel: 'p', left, label: '脚本' } }))
    await service.settled()
    for (let i = 0; i < 5; i++) advance(1000)
    const open = () => service.view().events.filter((event) => event.resolvedAt === null)
    expect(open()).toMatchObject([{ code: 'alert.unwatched', detail: expect.stringContaining('脚本跑不起来') }])
    service.act({ type: 'delete', id: service.alertsView().alerts[0]!.id })
    advance(1000)
    expect(open()).toEqual([])
  })

  it('到期那一刻收的最后一根：先判完再到期', async () => {
    const { service, setBars, advance } = await build()
    setBars(bars(Array.from({ length: 17 }, () => 90)))
    service.act(alert({ expiresAt: 17 * MIN }))
    await service.settled()
    setBars(bars([...Array.from({ length: 16 }, () => 90), 110]))
    advance(17 * MIN - 1_000_000)
    await service.settled()
    expect(service.alertsView().alerts[0]!.status).toBe('active')
    advance(3000)
    await service.settled()
    advance(1000)
    const view = service.alertsView()
    expect(view.log).toMatchObject([{ watch: { bar: 16 * MIN } }])
    expect(view.alerts[0]!.status).toBe('expired')
  })

  it('均线往左平移两根的日线，收盘一分钟后到期：等后两根收了、判完才到期', async () => {
    const { service, setBars, bar, advance } = await build()
    const DAY = 86_400_000
    const days = (closes: readonly number[]): Bar[] => bars(closes).map((item, i) => ({ ...item, time: i * DAY }))
    const closes = [60, 60, 60, 60, 60, 100]
    advance(95 * 3_600_000 - 1_000_000)
    setBars(days(closes.slice(0, 4)))
    const left = { kind: 'study', layer: 'm', study: 'sma', inputs: { length: 2, offset: -2 }, plot: 'sma' }
    const watch = { interval: 'D', timing: 'close', panel: 'p', left, label: 'SMA 2' }
    service.act(alert({ price: 70, expiresAt: 4 * DAY + MIN, watch }))
    await service.settled()
    for (let hour = 96; hour <= 144; hour++) {
      setBars(days(closes.slice(0, Math.floor(hour / 24) + 1)))
      advance(3_600_000)
      await service.settled()
      if (hour === 125) {
        bar({ ...bars([60])[0]!, time: 5 * DAY })
        const { alerts, faults } = service.alertsView()
        expect(alerts[0]!.status).toBe('active')
        expect(Object.values(faults)).toMatchObject([{ code: 'settling' }])
      }
    }
    setBars(days([...closes, 100]))
    for (let i = 0; i < 40; i++) {
      advance(1000)
      await service.settled()
    }
    const view = service.alertsView()
    expect(view.log).toMatchObject([{ watch: { bar: 3 * DAY } }])
    expect(view.alerts[0]!.status).toBe('expired')
  })

  it('断了 62 秒又好了：合成一条「断过 62 秒，已恢复」', async () => {
    const { service, setBars, setSources, advance } = await build()
    setBars(bars(Array.from({ length: 17 }, () => 90)))
    service.act(alert())
    await service.settled()
    setSources([])
    for (let i = 0; i < 62; i++) advance(1000)
    setBars(bars(Array.from({ length: 18 }, () => 90)))
    setSources([info])
    await service.settled()
    for (let i = 0; i < 6; i++) advance(1000)
    const events = service.view().events.filter((event) => event.code.startsWith('alert.'))
    expect(events).toMatchObject([
      { code: 'alert.watching', detail: expect.stringMatching(/断过 6[12] 秒，已恢复/), resolvedAt: expect.anything() },
    ])
  })

  it('K 线取不到：列进「没在监控」并写明原因；价格告警不受影响', async () => {
    const { service } = await build()
    service.act(alert())
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 1 } as never)
    await service.settled()
    const view = service.alertsView()
    const watched = view.alerts.find((item) => item.watch)!
    expect(view.unjudged).toEqual([watched.id])
    expect(view.faults).toEqual({ [watched.id]: { code: 'history', detail: 'no bars', since: 1_000_000 } })
  })
})

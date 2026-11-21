// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { engineSnapshotSchema, type EngineView, type ServedSource, type SourceInfo } from '@katanaview/market/wire'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { bridgeFrame, defaultInstances } from '../dev/fake-engine.ts'
import { createInboxStore } from '../inbox/store.ts'
import type { SourceScope } from '../sources.ts'
import type { AccountConnectionInfo } from './monitor.ts'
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
  let estopListener: ((result: Record<string, unknown>) => void) | null = null
  const scope = {
    clock,
    trading: {
      onEstop: (listener: (result: Record<string, unknown>) => void) => {
        estopListener = listener
        return () => {}
      },
    },
    sources: { list: () => [info], subscribe: () => () => {} },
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
    trade: (price: number) => trades?.([{ time: now, price, size: 1, side: 'buy' }]),
    estop: () =>
      estopListener?.({ ok: true, at: now, canceled: [], requested: [], kept: [], failed: [], positions: [] }),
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

async function build(
  vault = createMemoryVault(),
  extra: { dataDir?: string; accounts?: AccountConnectionInfo[] } = {},
) {
  const fixture = rig()
  const inbox = createInboxStore()
  const service = createMonitorService({
    scope: fixture.scope,
    inbox,
    vault,
    groupWaitMs: 20,
    sendOptions: { retries: 0, timeoutMs: 1000 },
    ...(extra.dataDir ? { dataDir: extra.dataDir } : {}),
    ...(extra.accounts ? { accounts: { list: () => extra.accounts!, watch: () => () => {} } } : {}),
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
    expect(service.view().alerts.escalated).toEqual([])
    advance(15 * 60_000 + 1000)
    await flush(service)
    expect(service.view().alerts.escalated).toEqual([id])
    expect(hook.received).toHaveLength(2)
    expect(hook.received[1]?.body).toMatchObject({ escalated: true })
    expect(service.ack(id)).toBe(true)
    expect(service.view().alerts.escalated).toEqual([])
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
    // 用户在窗口前：没有人在看时（away）打断更贵，这条监控规则的 action 可能被压成汇总，测的是判定与推送，不是这个。
    service.attention.report('active')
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
    // 实例的错误报告（instance.error.report，notice）现在也由注意力路由决定推不推：只看监控规则这一条的推送。
    const health = () => hook.received.filter((item) => item.body.code === 'alert.health')
    engine(strategy(['a', 'b']))
    await flush(service)
    expect(health()).toEqual([])
    engine(strategy(['a', 'b', 'c']))
    await flush(service)
    expect(health()).toHaveLength(1)
    expect(health()[0]?.body).toMatchObject({ code: 'alert.health', subject: 'trend-btc' })
    expect(service.view().events.find((event) => event.code === 'alert.health')?.resolvedAt).toBeNull()
    advance(6 * 60_000)
    service.monitor.refresh()
    expect(service.view().events.find((event) => event.code === 'alert.health')?.resolvedAt).not.toBeNull()
  })

  it('没有任何数据时视图是空的，不编数', async () => {
    const { service } = await build()
    const view = service.view()
    expect(view.engine).toBeNull()
    expect(view.instances).toEqual([])
    expect(view.alerts.deliveries).toEqual([])
  })
})

describe('注意力路由接在服务上（#2209）', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  /** 先在线（服务起来时就断着的连接，事件在路由订阅之前就发了），再让它断。 */
  const account = (): AccountConnectionInfo[] => [{ id: 'okx-demo', link: 'live', connected: true }]
  const drop = (list: AccountConnectionInfo[]) => {
    list[0] = { id: 'okx-demo', link: 'down', connected: true, reason: 'timeout' }
  }
  const linkDown = (service: MonitorService) =>
    service.view().events.find((event) => event.code === 'link.down' && event.subject === 'account:okx-demo')

  it('急停已执行（人自己按的）：只进收件箱，不推手机，也不是安全类', async () => {
    const { service, estop, inbox } = await build()
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    estop()
    await flush(service)
    expect(hook.received).toEqual([])
    const entry = inbox.read().entries.find((item) => item.title?.includes('estop') || item.body.includes('trading'))
    expect(entry?.attention?.reason).not.toBe('safety')
    expect(entry?.attention?.channel).not.toBe('interrupt')
  })

  it('实例状态变了（用户自己暂停或停止）：只进收件箱，不推手机；实例报错照推', async () => {
    const { service, engine, inbox } = await build()
    service.attention.report('active')
    const hook = await receiver()
    service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    engine()
    const [first, ...rest] = defaultInstances()
    engine({ instances: [{ ...first!, state: 'stopped' }, ...rest] })
    await flush(service)
    expect(service.view().events.some((event) => event.code === 'instance.state')).toBe(true)
    expect(hook.received.filter((item) => item.body.code === 'instance.state')).toEqual([])
    const entry = inbox.read().entries.find((item) => item.body.includes('实例状态变了'))
    expect(entry?.attention?.channel).not.toBe('interrupt')
    expect(entry?.attention?.reason).toBe('unrelated')
    // 对照：实例报的错误（instance.error.report）跟持仓有关，照推。
    engine({ strategies: [{ ...(bridgeFrame().strategies as Record<string, unknown>[])[0], errors: ['boom'] }] })
    await flush(service)
    expect(hook.received.some((item) => item.body.code === 'instance.error.report')).toBe(true)
  })

  it('断线时有运行中的实例：算持仓相关，安全类必推；没有实例时按普通 action 算', async () => {
    const list = account()
    const withInstance = await build(createMemoryVault(), { accounts: list })
    withInstance.engine()
    drop(list)
    withInstance.service.monitor.refresh()
    expect(linkDown(withInstance.service)).toBeDefined()
    const safe = withInstance.inbox.read().entries.find((item) => item.body.includes('连接断线'))
    expect(safe?.attention).toMatchObject({ channel: 'interrupt', reason: 'safety' })

    const bareList = account()
    const bare = await build(createMemoryVault(), { accounts: bareList })
    drop(bareList)
    bare.service.monitor.refresh()
    const plain = bare.inbox.read().entries.find((item) => item.body.includes('连接断线'))
    expect(plain?.attention).toMatchObject({ channel: 'interrupt', reason: 'best' })
  })

  it('决策日志带当时的用户状态：上报了就是报的，5 分钟没报回到 away；状态落在数据目录', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'kc-attention-service-'))
    dirs.push(dataDir)
    const { service, trade, advance } = await build(createMemoryVault(), { dataDir })
    service.act({ type: 'create', symbol: SYMBOL, condition: 'cross', price: 100, repeat: 'every' })
    advance(1000)
    trade(90)
    service.attention.report('ordering')
    trade(110)
    advance(5 * 60_000 + 1000)
    trade(90)
    const rows = readFileSync(join(dataDir, 'attention', 'log.jsonl'), 'utf-8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { code: string; activity: string; session: string })
    expect(rows.map((row) => row.activity)).toEqual(['ordering', 'away'])
    expect(rows.every((row) => row.code === 'alert.price' && row.session === 'intraday')).toBe(true)
    service.close()
    expect(readFileSync(join(dataDir, 'attention', 'state.json'), 'utf-8')).toContain('"lambda"')
  })
})

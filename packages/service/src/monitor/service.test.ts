// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../dev/memory-vault.ts'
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
  const scope = {
    clock,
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
    /** ageMs：成交时间比本机时钟早多少（行情到达延迟 = 本机时钟 − 成交时间）。 */
    trade: (price: number, ageMs = 0) => trades?.([{ time: now - ageMs, price, size: 1, side: 'buy' }]),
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

  it('监控规则 lateShare：晚到占比 0.2 ≥ 0.1 出事件，0 时不出（#2415）', async () => {
    const { service, trade } = await build()
    // 价格提醒带着数据源的订阅，行情到达延迟才记得下来；价格远在线外，不触发。
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 1e9 })
    expect(
      service.rules.addRule({
        name: '行情晚到',
        target: 'source:okx',
        metric: 'lateShare',
        threshold: 0.1,
        tier: 'action',
      }),
    ).toMatchObject({ metric: 'lateShare' })
    const health = () => service.view().events.filter((event) => event.code === 'alert.health')
    const latency = () => service.view().components.find((item) => item.id === 'source:okx')?.latency
    for (let i = 0; i < 10; i++) trade(70_000, 10)
    service.monitor.refresh()
    expect(latency()).toMatchObject({ lateShare: 0 })
    expect(health()).toEqual([])
    for (let i = 0; i < 2; i++) trade(70_000, 1500)
    for (let i = 0; i < 8; i++) trade(70_000, 10)
    service.monitor.refresh()
    expect(latency()?.lateShare).toBeCloseTo(2 / 20, 5)
    expect(health()).toHaveLength(1)
  })

  it('监控规则 latencyP99：p99 ≥ 阈值出事件，掉回去解除', async () => {
    const { service, trade, advance } = await build()
    service.act({ type: 'create', symbol: SYMBOL, condition: 'above', price: 1e9 })
    service.rules.addRule({ name: 'p99', target: 'source:okx', metric: 'latencyP99', threshold: 1000, tier: 'notice' })
    const open = () =>
      service.view().events.filter((event) => event.code === 'alert.health' && event.resolvedAt === null)
    for (let i = 0; i < 10; i++) trade(70_000, 10)
    service.monitor.refresh()
    expect(open()).toEqual([])
    trade(70_000, 2000)
    service.monitor.refresh()
    expect(open()).toHaveLength(1)
    advance(6 * 60_000)
    service.monitor.refresh()
    expect(open()).toEqual([])
  })

  it('监控规则 lateShare：阈值大于 1（写成了百分数）当场拒绝，不静默收下', async () => {
    const { service } = await build()
    expect(
      service.rules.addRule({
        name: '占比写成百分数',
        target: 'engine',
        metric: 'lateShare',
        threshold: 5,
        tier: 'action',
      }),
    ).toMatchObject({ error: expect.any(String) })
  })

  it('没有任何数据时视图是空的，不编数', async () => {
    const { service } = await build()
    const view = service.view()
    expect(view.engine).toBeNull()
    expect(view.instances).toEqual([])
    expect(view.alerts.deliveries).toEqual([])
  })
})

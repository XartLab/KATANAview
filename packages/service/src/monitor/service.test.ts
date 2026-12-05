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

/** history：给了就当数据源有逐笔历史（getTrades 返回这些），分时均价类告警拿它补当天（#2725 评审）。 */
function rig(history?: { time: number; price: number; amount: number }[]) {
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
  type Trade = { time: number; price: number; size: number; amount: number; side: string }
  let trades: ((batch: Trade[]) => void) | null = null
  const source = {
    feed: {
      subscribeTrades: (_request: unknown, onTrades: (batch: Trade[]) => void) => {
        trades = onTrades
        return () => {
          trades = null
        }
      },
      ...(history
        ? {
            getTrades: (request: { start?: number; end?: number }) =>
              Promise.resolve(
                history.filter(
                  (trade) => trade.time >= (request.start ?? 0) && trade.time <= (request.end ?? Infinity),
                ),
              ),
          }
        : {}),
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
    trade: (price: number, amount = 1) => trades?.([{ time: now, price, size: amount, amount, side: 'buy' }]),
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

async function build(vault = createMemoryVault(), history?: { time: number; price: number; amount: number }[]) {
  const fixture = rig(history)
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

  // 分时均价类（#2725 评审）：开盘在 100 成交了一大笔，开始盯之前已经跌到 12；开始盯以后价从 10 落到 9。
  // 只看开始盯以来的会把 10 当均价、报一次下穿；全天的均价一直在 100 附近，价一直在它下面，不该报。
  const OPENING = [
    { time: 0, price: 100, amount: 1_000_000 },
    { time: 5 * 60_000, price: 12, amount: 1 },
  ]
  const avgEvents = (service: MonitorService) =>
    service.view().events.filter((event) => event.code === 'alert.price').length
  async function dropFromTenToNine(history?: typeof OPENING) {
    const built = await build(createMemoryVault(), history)
    built.service.act({ type: 'create', symbol: SYMBOL, condition: 'avgBelow', price: 0, repeat: 'every' })
    built.advance(1000)
    await flush(built.service)
    built.trade(10)
    built.advance(60_000)
    built.trade(9)
    built.advance(60_000)
    built.trade(9)
    await flush(built.service)
    return built
  }

  it('分时均价：用逐笔历史补齐当天后按全天均价判，开始盯以后的下跌不算下穿', async () => {
    const { service } = await dropFromTenToNine(OPENING)
    expect(avgEvents(service)).toBe(0)
  })

  it('分时均价：数据源没有逐笔历史，当天的均价不完整，不判', async () => {
    const { service } = await dropFromTenToNine()
    expect(avgEvents(service)).toBe(0)
  })

  it('分时均价：补齐当天以后真的由下到上穿过全天均价，照常报', async () => {
    const { service, trade, advance } = await build(createMemoryVault(), OPENING)
    service.act({ type: 'create', symbol: SYMBOL, condition: 'avgAbove', price: 0, repeat: 'every' })
    advance(1000)
    await flush(service)
    trade(90)
    advance(60_000)
    trade(130, 3_000_000)
    advance(60_000)
    trade(130)
    await flush(service)
    expect(avgEvents(service)).toBe(1)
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

  it('没有任何数据时视图是空的，不编数', async () => {
    const { service } = await build()
    const view = service.view()
    expect(view.engine).toBeNull()
    expect(view.instances).toEqual([])
    expect(view.alerts.deliveries).toEqual([])
  })
})

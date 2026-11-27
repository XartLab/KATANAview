// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { ServedSource } from '@katanaview/market/wire/source'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { startFakeSmtp } from '../dev/fake-smtp.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createInboxStore } from '../inbox/store.ts'
import type { SourceScope } from '../sources.ts'
import { createMonitorService, type MonitorService } from './service.ts'

// A 股监控规则的验收，在服务这一层（#2169）：没有任何前端，规则建好之后行情一变，事件进事件流、通知中心，假的 Webhook 与 SMTP 收到推送；
// 静默、冷却、规则自己点的渠道都管用。数据是假数据源按数据集给的表，时间用手动钟。

const at = (clock: string) => Date.parse(`2026-11-27T${clock}+08:00`)
const info: SourceInfo = {
  id: 'cn',
  venues: ['XSHG', 'XSHE'],
  name: 'A 股',
  scope: 'test',
  note: '',
  firstTime: 0,
  state: 'ready',
  capabilities: {},
  datasets: [{ id: 'cn.snapshot' }] as never,
}
const row = (symbol: string, extra: DatasetRow = {}): DatasetRow => ({
  symbol,
  name: `名${symbol}`,
  last: 10,
  changePercent: 1,
  ...extra,
})
const table = (dataset: string, rows: DatasetRow[]): DatasetTable =>
  ({ dataset, asOf: 0, availableAt: 0, source: { provider: 'fake', fallback: false }, rows }) as DatasetTable

const servers: Server[] = []
const closers: (() => void)[] = []
const services: MonitorService[] = []
afterEach(async () => {
  for (const service of services.splice(0)) service.close()
  for (const close of closers.splice(0)) close()
  for (const server of servers.splice(0)) await new Promise((resolve) => server.close(resolve))
})

async function receiver() {
  const received: { path: string; body: Record<string, unknown> }[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      received.push({
        path: request.url ?? '',
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
      })
      response.writeHead(200)
      response.end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  return { received, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

async function build(options: { fetch?: typeof fetch } = {}) {
  let now = at('10:00')
  const ticks: (() => void)[] = []
  const tables = new Map<string, DatasetTable>()
  const source = {
    query: async (dataset: string, params: Record<string, unknown>) => {
      const found = tables.get(dataset === 'cn.boardMembers' ? `${dataset}:${String(params.board)}` : dataset)
      if (!found) throw new Error(`no table for ${dataset}`)
      return found
    },
  } as unknown as ServedSource
  const scope = {
    clock: {
      now: () => now,
      every: (_ms: number, tick: () => void) => {
        ticks.push(tick)
        return () => {}
      },
    },
    sources: { list: () => [info], subscribe: () => () => {} },
    resolve: () => source,
  } as unknown as SourceScope
  const inbox = createInboxStore()
  const service = createMonitorService({
    scope,
    inbox,
    vault: createMemoryVault(),
    groupWaitMs: 20,
    sendOptions: { retries: 0, timeoutMs: 1000, ...(options.fetch ? { fetch: options.fetch } : {}) },
    emailOptions: { retryDelayMs: 1, sleep: async () => {}, timeoutMs: 3000 },
  })
  services.push(service)
  tables.set('cn.snapshot', table('cn.snapshot', [row('A.XSHG'), row('B.XSHG'), row('Z.XSHE')]))
  tables.set('cn.limitUp', table('cn.limitUp', [row('B.XSHG', { price: 11, sealAmount: 5e7 })]))
  tables.set('cn.broken', table('cn.broken', []))
  tables.set('cn.limitDown', table('cn.limitDown', []))
  tables.set('cn.boardMembers:new_x', table('cn.boardMembers', [row('A.XSHG'), row('B.XSHG')]))
  return {
    service,
    inbox,
    tables,
    /** 拨到这个钟点，让定时器响一次，等判定和推送都完。 */
    async advance(clock: string) {
      now = at(clock)
      for (const tick of ticks) tick()
      await service.settled()
      await new Promise((resolve) => setTimeout(resolve, 60))
      await service.settled()
    },
    /** 加完规则等它判完推完。 */
    async settle() {
      await service.settled()
      await new Promise((resolve) => setTimeout(resolve, 60))
      await service.settled()
    },
  }
}

const rule = (extra: Record<string, unknown> = {}) => ({
  name: '板块内任一只涨停',
  type: 'price',
  scope: 'sector',
  board: { code: 'new_x', name: '某板块' },
  conditions: [{ field: 'limitUp', op: 'truth' }],
  ...extra,
})
const idOf = (added: unknown) => (added as { id: string }).id

describe('A 股监控规则：页面关着也判，推到渠道', () => {
  it('板块内任一只涨停：事件进事件流，通知中心有一条，假 Webhook 收到推送', async () => {
    const { service, inbox, settle } = await build()
    const hook = await receiver()
    const dest = service.destinations.addDestination({ name: 'hook', url: `${hook.url}/a`, preset: 'json' })
    service.ashare.add(rule({ to: [idOf(dest)] }))
    await settle()
    const events = service.view().events.filter((event) => event.code === 'alert.ashare')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ tier: 'notice', subject: '板块内任一只涨停' })
    expect(events[0]!.detail).toContain('名B.XSHG（B.XSHG）')
    expect(hook.received).toHaveLength(1)
    expect(hook.received[0]!.body).toMatchObject({ code: 'alert.ashare', subject: '板块内任一只涨停' })
    expect(String(hook.received[0]!.body.text)).toContain('名B.XSHG')
    expect(inbox.read().entries.some((item) => (item.title ?? '').includes('板块内任一只涨停'))).toBe(true)
  })

  it('静默期里命中：事件与通知中心有记录，不推送', async () => {
    const { service, inbox, settle } = await build()
    const hook = await receiver()
    const dest = service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    service.silences.addSilence({ from: 0, to: at('23:00'), code: 'alert.ashare', note: '开会' })
    service.ashare.add(rule({ to: [idOf(dest)] }))
    await settle()
    expect(service.view().events.filter((event) => event.code === 'alert.ashare')).toHaveLength(1)
    expect(hook.received).toEqual([])
    expect(inbox.read().entries[0]!.body).toContain('静默中')
  })

  it('冷却期内第二次命中不推；过了冷却期再推', async () => {
    const { service, advance, settle } = await build()
    const hook = await receiver()
    const dest = service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    service.ashare.add(rule({ to: [idOf(dest)], cooldownSeconds: 600 }))
    await settle()
    await advance('10:05')
    expect(hook.received).toHaveLength(1)
    expect(service.view().events.filter((event) => event.code === 'alert.ashare')).toHaveLength(1)
    await advance('10:12')
    expect(hook.received).toHaveLength(2)
  })

  it('规则自己点了渠道：只推点的那一个', async () => {
    const { service, settle } = await build()
    const one = await receiver()
    const two = await receiver()
    const a = service.destinations.addDestination({ name: 'one', url: one.url, preset: 'json' })
    service.destinations.addDestination({ name: 'two', url: two.url, preset: 'json' })
    service.ashare.add(rule({ to: [idOf(a)] }))
    await settle()
    expect(one.received).toHaveLength(1)
    expect(two.received).toEqual([])
  })

  it('不点渠道：普通级别只进通知中心；重要级别推到所有开着的渠道', async () => {
    const { service, settle } = await build()
    const one = await receiver()
    const two = await receiver()
    service.destinations.addDestination({ name: 'one', url: one.url, preset: 'json' })
    service.destinations.addDestination({ name: 'two', url: two.url, preset: 'json' })
    service.ashare.add(rule())
    await settle()
    expect([one.received.length, two.received.length]).toEqual([0, 0])
    service.ashare.add(rule({ name: '重要的', severity: 'critical' }))
    await settle()
    expect([one.received.length, two.received.length]).toEqual([1, 1])
    expect(one.received[0]!.body).toMatchObject({ tier: 'action', needsAction: true })
  })

  it('封单额低于线才触发（炸板预警）', async () => {
    const { service, tables, advance, settle } = await build()
    const hook = await receiver()
    const dest = service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    service.ashare.add({
      name: '封单预警',
      type: 'ladder',
      scope: 'all',
      direction: 'up',
      threshold: 3e7,
      to: [idOf(dest)],
      cooldownSeconds: 0,
    })
    await settle()
    expect(hook.received).toEqual([])
    tables.set('cn.limitUp', table('cn.limitUp', [row('B.XSHG', { price: 11, sealAmount: 2e7 })]))
    await advance('10:01')
    expect(hook.received).toHaveLength(1)
    expect(String(hook.received[0]!.body.text)).toContain('炸板预警 · 封单额 2,000 万元 ≤ 3,000 万元')
  })

  it('规则改成停用后不再判；删除后事件流里的历史还在', async () => {
    const { service, advance, settle } = await build()
    const hook = await receiver()
    const dest = service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    const added = service.ashare.add(rule({ to: [idOf(dest)], cooldownSeconds: 0 }))
    await settle()
    service.ashare.edit(idOf(added), { enabled: false })
    await advance('10:01')
    expect(hook.received).toHaveLength(1)
    expect(service.ashare.remove(idOf(added))).toBe(true)
    expect(service.view().alerts.ashare).toEqual([])
    expect(service.view().events.filter((event) => event.code === 'alert.ashare')).toHaveLength(1)
  })

  it('午休不判', async () => {
    const { service, advance, settle } = await build()
    const hook = await receiver()
    const dest = service.destinations.addDestination({ name: 'hook', url: hook.url, preset: 'json' })
    service.ashare.add(rule({ to: [idOf(dest)], cooldownSeconds: 0 }))
    await settle()
    expect(hook.received).toHaveLength(1)
    await advance('12:00')
    await advance('12:30')
    expect(hook.received).toHaveLength(1)
  })
})

describe('渠道', () => {
  it('企业微信：推文本消息，errcode 为 0 算成功', async () => {
    const posts: { url: string; body: unknown }[] = []
    const fake: typeof fetch = async (url, init) => {
      posts.push({
        url: typeof url === 'string' ? url : '',
        body: JSON.parse(typeof init?.body === 'string' ? init.body : 'null'),
      })
      return new Response(JSON.stringify({ errcode: 0, errmsg: 'ok' }), { status: 200 })
    }
    const { service, settle } = await build({ fetch: fake })
    const dest = service.destinations.addDestination({
      name: '群',
      url: '12345678-1234-1234-1234-1234567890ab',
      preset: 'wecom',
    })
    service.ashare.add(rule({ to: [idOf(dest)] }))
    await settle()
    expect(posts).toHaveLength(1)
    expect(posts[0]!.url).toBe(
      'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=12345678-1234-1234-1234-1234567890ab',
    )
    expect(posts[0]!.body).toMatchObject({ msgtype: 'text', text: { content: expect.stringContaining('名B.XSHG') } })
    expect(service.view().alerts.deliveries[0]).toMatchObject({ ok: true, destination: '群' })
  })

  it('邮件：假 SMTP 收到一封，主题有标题与规则名，密码不在任何视图里', async () => {
    const smtp = await startFakeSmtp()
    closers.push(smtp.close)
    const { service, settle } = await build()
    const dest = service.destinations.addDestination({
      name: '邮箱',
      preset: 'email',
      email: {
        host: '127.0.0.1',
        port: smtp.port,
        security: 'none',
        username: 'robot@example.com',
        from: '',
        to: ['me@example.com'],
      },
      password: 'SECRET-PASSWORD',
    })
    service.ashare.add(rule({ to: [idOf(dest)] }))
    await settle()
    expect(smtp.mails).toHaveLength(1)
    expect(smtp.mails[0]!.to).toEqual(['me@example.com'])
    const subject = /Subject: =\?UTF-8\?B\?(.*?)\?=/.exec(smtp.mails[0]!.data)![1]!
    expect(Buffer.from(subject, 'base64').toString('utf8')).toBe('A 股监控：板块内任一只涨停')
    expect(JSON.stringify(service.view())).not.toContain('SECRET-PASSWORD')
    expect(await service.test(idOf(dest))).toMatchObject({ ok: true })
    expect(smtp.mails).toHaveLength(2)
  })

  it('一个渠道失败：写明原因、别的渠道照发', async () => {
    const { service, settle } = await build()
    const hook = await receiver()
    const good = service.destinations.addDestination({ name: 'good', url: hook.url, preset: 'json' })
    const bad = service.destinations.addDestination({ name: 'bad', url: 'http://127.0.0.1:9/x', preset: 'json' })
    service.ashare.add(rule({ to: [idOf(good), idOf(bad)] }))
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 100))
    await service.settled()
    expect(hook.received).toHaveLength(1)
    expect(
      service
        .view()
        .alerts.deliveries.map((item) => `${item.destination}:${item.ok}`)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(['bad:false', 'good:true'])
  })
})

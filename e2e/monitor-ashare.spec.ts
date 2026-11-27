// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { PAGE_ORIGIN, SERVICE_URL } from './local-service-support'
import { openPanel } from './support'

// A 股监控规则（#2169）：「板块内任一只涨停」页面关着也触发，事件进事件流、通知中心，假 Webhook 收到推送；静默期、冷却期、规则自己点的渠道、
// 封单额低于线都管用；再走一遍界面：在监控的设置里建规则，勾渠道，服务判定，渠道收到。
// 数据是测试车道的模拟 A 股（机器人板块里的 605990、309790 在涨停池，半导体板块里没有），时间由测试拨（2026-10-22 周四，交易日）。

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
/** 北京时间的那一刻（毫秒）。 */
const beijing = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)

const servers: Server[] = []
const made: Lane[] = []
test.afterEach(async () => {
  for (const server of servers.splice(0)) server.close()
  for (const lane of made.splice(0)) await lanes.remove(lane).catch(() => {})
})

async function receiver() {
  const bodies: { text: string; subject: string }[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text: string; subject: string })
      response.writeHead(200).end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  return { bodies, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook` }
}

/** 页面关着：直接用车道的凭据调服务的接口。 */
function api(lane: Lane) {
  const call = async (method: string, path: string, body?: unknown) => {
    const reply = await fetch(`${SERVICE_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${lane.token}`, 'Content-Type': 'application/json', Origin: PAGE_ORIGIN },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: reply.status, body: (await reply.json().catch(() => null)) as Record<string, any> }
  }
  return {
    call,
    async destination(name: string, url: string) {
      const added = await call('POST', '/monitor/destinations', { name, url, preset: 'json' })
      expect(added.status).toBe(200)
      return String(added.body.id)
    },
    async rule(rule: Record<string, unknown>) {
      const added = await call('POST', '/monitor/ashare', rule)
      expect(added.status, JSON.stringify(added.body)).toBe(200)
      return String(added.body.id)
    },
    async events() {
      const view = await call('GET', '/monitor')
      return (view.body.events as { code: string; subject: string; tier: string; detail: string }[]).filter(
        (event) => event.code === 'alert.ashare',
      )
    },
    async inbox() {
      const reply = await fetch(`${SERVICE_URL}/inbox`, {
        headers: { Authorization: `Bearer ${lane.token}`, Origin: PAGE_ORIGIN },
      })
      return (await reply.json()) as { entries: { title: string; body: string }[] }
    },
  }
}

const limitUpInRobots = (extra: Record<string, unknown> = {}) => ({
  name: '板块内任一只涨停',
  type: 'price',
  scope: 'sector',
  board: { code: '机器人', name: '机器人' },
  conditions: [{ field: 'limitUp', op: 'truth' }],
  ...extra,
})

/** 等一会儿再断言「没有收到」：服务的合并窗口（测试车道里 50 毫秒）之后。 */
const quiet = () => new Promise((resolve) => setTimeout(resolve, 1500))

test('板块内任一只涨停：页面关着也触发，事件流与通知中心有记录，假 Webhook 收到；半导体板块里没有涨停，不触发', async () => {
  const lane = await lanes.create(beijing('10:00'))
  made.push(lane)
  const service = api(lane)
  const hook = await receiver()
  const to = await service.destination('手机', hook.url)
  await service.rule(limitUpInRobots({ to: [to] }))
  await service.rule(limitUpInRobots({ name: '半导体板块涨停', board: { code: '半导体', name: '半导体' }, to: [to] }))
  // 机器人板块里 605990 与 309790 两只在涨停池，各一条事件；半导体板块里没有。
  await expect.poll(async () => (await service.events()).length, { timeout: 15_000 }).toBe(2)
  await expect.poll(() => hook.bodies.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
  await quiet()

  const events = await service.events()
  expect(events.map((event) => event.subject)).toEqual(['板块内任一只涨停', '板块内任一只涨停'])
  expect(events.map((event) => event.detail).join('\n')).toContain('605990.XSHG')
  expect(events.map((event) => event.detail).join('\n')).toContain('309790.XSHE')
  expect(events.some((event) => event.subject === '半导体板块涨停')).toBe(false)
  expect(hook.bodies.map((body) => body.text).join('\n')).not.toContain('半导体板块涨停')
  expect(hook.bodies.map((body) => body.text).join('\n')).toContain('605990.XSHG')
  const inbox = await service.inbox()
  expect(inbox.entries.some((entry) => entry.title.includes('板块内任一只涨停'))).toBe(true)
})

test('冷却期内第二次命中不推；过了冷却期再推', async () => {
  const lane = await lanes.create(beijing('10:00'))
  made.push(lane)
  const service = api(lane)
  const hook = await receiver()
  const to = await service.destination('手机', hook.url)
  await service.rule(limitUpInRobots({ to: [to], cooldownSeconds: 600 }))
  await expect.poll(() => hook.bodies.length, { timeout: 15_000 }).toBe(2)
  await lanes.setTime(lane, beijing('10:05'))
  await quiet()
  expect(hook.bodies).toHaveLength(2)
  await lanes.setTime(lane, beijing('10:11'))
  await expect.poll(() => hook.bodies.length, { timeout: 15_000 }).toBe(4)
})

test('静默期里命中：事件流与通知中心有记录，不推送', async () => {
  const lane = await lanes.create(beijing('10:00'))
  made.push(lane)
  const service = api(lane)
  const hook = await receiver()
  const to = await service.destination('手机', hook.url)
  const silenced = await service.call('POST', '/monitor/silences', {
    from: beijing('09:00'),
    to: beijing('11:00'),
    code: 'alert.ashare',
    note: '开会',
  })
  expect(silenced.status).toBe(200)
  await service.rule(limitUpInRobots({ to: [to] }))
  await expect.poll(async () => (await service.events()).length, { timeout: 15_000 }).toBe(2)
  await quiet()
  expect(hook.bodies).toEqual([])
  const inbox = await service.inbox()
  expect(inbox.entries.find((entry) => entry.title.includes('板块内任一只涨停'))?.body).toContain('静默中')
})

test('规则自己点了渠道：只推点的那一个', async () => {
  const lane = await lanes.create(beijing('10:00'))
  made.push(lane)
  const service = api(lane)
  const one = await receiver()
  const two = await receiver()
  const first = await service.destination('甲', one.url)
  await service.destination('乙', two.url)
  await service.rule(limitUpInRobots({ to: [first] }))
  await expect.poll(() => one.bodies.length, { timeout: 15_000 }).toBeGreaterThan(0)
  await quiet()
  expect(two.bodies).toEqual([])
})

test('封单额低于线才触发：线放在最小的封单额（8000 万）以下不触发，调到 1 亿以上才触发，写明封单额', async () => {
  const lane = await lanes.create(beijing('10:00'))
  made.push(lane)
  const service = api(lane)
  const hook = await receiver()
  const to = await service.destination('手机', hook.url)
  const id = await service.rule({
    name: '封单预警',
    type: 'ladder',
    scope: 'all',
    direction: 'up',
    threshold: 5e7,
    to: [to],
    cooldownSeconds: 0,
  })
  await quiet()
  expect(hook.bodies).toEqual([])
  const edited = await service.call('POST', `/monitor/ashare/${id}`, { threshold: 1e8 })
  expect(edited.status).toBe(200)
  await expect.poll(() => hook.bodies.length, { timeout: 15_000 }).toBeGreaterThan(0)
  const text = hook.bodies.map((body) => body.text).join('\n')
  // 309790 的封单额 8000 万在线以下，605990 的 3 亿不在。
  expect(text).toContain('炸板预警 · 封单额 8,000 万元 ≤ 1.00 亿元')
  expect(text).toContain('309790.XSHE')
  expect(text).not.toContain('605990.XSHE')
  expect(text).not.toContain('605990.XSHG')
})

test('界面：在监控的设置里建「板块内任一只涨停」，勾渠道，服务判定，渠道收到，规则出现在列表里', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 监控存在本机服务里：把页面里的「找服务」交给监控（桌面壳那条路），指向这条车道。
  await page.addInitScript(() => {
    const discover = () => (window as unknown as { katanaDiscover: () => Promise<unknown> }).katanaDiscover()
    Object.assign(window, { katanaDesktop: { service: discover, onServiceChanged: () => () => {} } })
  })
  await openPanel(page, { kind: 'runCenter', symbol: null, width: 900, height: 760, time: beijing('10:00') })
  const hook = await receiver()
  const shell = page.getByRole('region', { name: '监控', exact: true })
  await shell.getByRole('button', { name: '设置', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '告警与通知渠道' })

  // 渠道：JSON 预设，指向假接收端。
  const channels = settings.getByRole('group', { name: '通知渠道' })
  await channels.getByRole('textbox', { name: '渠道名称' }).fill('手机')
  await channels.getByRole('combobox', { name: '渠道类型' }).click()
  await page.getByRole('option', { name: 'JSON', exact: true }).click()
  await channels.getByRole('textbox', { name: '渠道地址' }).fill(hook.url)
  await channels.getByRole('button', { name: '保存渠道' }).click()
  await expect(channels).toContainText('127.0.0.1', { timeout: 15_000 })

  // 邮件选「不加密」又填了密码：提示密码会明文发送；换回 SSL 提示消失。
  await channels.getByRole('combobox', { name: '渠道类型' }).click()
  await page.getByRole('option', { name: '邮件', exact: true }).click()
  await channels.getByRole('combobox', { name: '连接方式' }).click()
  await page.getByRole('option', { name: '不加密', exact: true }).click()
  await channels.getByLabel('SMTP 密码').fill('x')
  await expect(channels.getByRole('status').filter({ hasText: '密码会明文发送' })).toBeVisible()
  await channels.getByRole('combobox', { name: '连接方式' }).click()
  await page.getByRole('option', { name: 'SSL（465）', exact: true }).click()
  await expect(channels.getByRole('status').filter({ hasText: '密码会明文发送' })).toHaveCount(0)

  // 规则。
  await settings.getByRole('button', { name: '建监控规则…' }).click()
  const dialog = page.getByRole('dialog', { name: '建监控规则' })
  await dialog.getByRole('textbox', { name: '规则名' }).fill('机器人板块涨停')
  await dialog.getByRole('combobox', { name: '范围' }).click()
  await page.getByRole('option', { name: '板块', exact: true }).click()
  await dialog.getByRole('textbox', { name: '板块', exact: true }).fill('机器人')
  await dialog.getByRole('checkbox', { name: '手机' }).click()
  await dialog.getByRole('button', { name: '建立' }).click()
  await expect(dialog).toBeHidden({ timeout: 15_000 })

  const list = settings.getByRole('group', { name: 'A 股监控规则' })
  await expect(list).toContainText('机器人板块涨停')
  await expect(list).toContainText('板块 机器人 · 在涨停池')
  await expect.poll(() => hook.bodies.length, { timeout: 20_000 }).toBeGreaterThan(0)
  expect(hook.bodies.map((body) => body.text).join('\n')).toContain('605990.XSHG')

  // 停用、删除。
  await list.getByRole('button', { name: '停用', exact: true }).click()
  await expect(list).toContainText('停用', { timeout: 15_000 })
  await list.getByRole('button', { name: '删除', exact: true }).click()
  await expect(list).not.toContainText('机器人板块涨停', { timeout: 15_000 })
  expect(errors).toEqual([])
})

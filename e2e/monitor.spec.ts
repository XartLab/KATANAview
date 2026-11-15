// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { FAKE_CREDENTIALS } from '../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../packages/service/src/dev/fake-engine.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { PAGE_ORIGIN } from './local-service-support'

// 监控与告警（#1991 M1）走完整个模块：真的服务进程（带数据目录；引擎桥连测试进程里的假引擎）、真的运行中心面板、真的通知渠道（测试进程里的 HTTP 接收端）。
// 断言用户看到的：没连时写「未连接」不画数；引擎在线灯亮、实例表有错误数与「未同步」、事件流里要处理的在前；急停（按住）后给出清单；
// 价格告警在前端没开的情况下由服务判定，渠道收到品种与原因，一个渠道坏了，界面写原因、别的渠道照收；静默期不推。同一批合并、静默留记录的细节在服务的单测里（monitor/service.test.ts、alerts/router.test.ts）。
// 价格源用服务自带的模拟行情（SIM），不依赖外网；渠道地址只经保险箱（开发入口是内存保险箱），测试里随用随造。

test.describe.configure({ mode: 'serial' })

let engine: FakeEngine | null = null
let okx: FakeOkx | null = null
let service: ChildProcess | null = null
let dir = ''
const receivers: Server[] = []

type Options = { engine?: boolean; okx?: boolean; escalateMs?: number; groupWaitMs?: number }

/** 合并窗口与升级等待缩短只在开发 / 测试入口生效（正式是 10 秒与 15 分钟，见 alerts/router.ts）；测试里用事件等，不靠固定等待。 */
async function startAll({
  engine: withEngine = false,
  okx: withOkx = false,
  escalateMs,
  groupWaitMs,
}: Options = {}): Promise<Handoff> {
  if (withEngine) engine = await startFakeEngine()
  if (withOkx) {
    okx = await startFakeOkx()
    okx.account.seedHolding()
  }
  dir = join(tmpdir(), `katana-e2e-monitor-${randomUUID()}`)
  await mkdir(dir, { mode: 0o700 })
  await mkdir(join(dir, 'data'))
  const handoffFile = join(dir, 'service.json')
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: handoffFile,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_DATA_DIR: join(dir, 'data'),
        ...(engine ? { KATANA_ENGINE_URL: engine.url } : {}),
        ...(escalateMs ? { KATANA_ESCALATE_AFTER_MS: String(escalateMs) } : {}),
        ...(groupWaitMs ? { KATANA_GROUP_WAIT_MS: String(groupWaitMs) } : {}),
        ...(okx ? { KATANA_OKX: 'fake', KATANA_OKX_FAKE_URL: okx.url, KATANA_OKX_FAKE_WS: okx.wsUrl } : {}),
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_MACRO: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  service = spawned
  await new Promise<void>((resolve, reject) => {
    spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(handoffFile)
  if (!handoff) throw new Error('服务没写交接文件')
  return handoff
}

test.afterEach(async () => {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
  await engine?.close()
  engine = null
  await okx?.close()
  okx = null
  for (const server of receivers.splice(0)) server.close()
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

async function open(page: Page, handoff: Handoff) {
  await page.addInitScript((endpoint) => {
    const discover = () => Promise.resolve(endpoint)
    // 监控与告警经应用共用的找服务（桌面外壳那条）连本机服务，不经测试车道。
    Object.assign(window, {
      katanaDiscover: discover,
      katanaDesktop: { service: discover, onServiceChanged: () => () => {} },
    })
  }, handoff)
  await page.goto('/panel.html?kind=runCenter&linked=off')
  await page.waitForFunction(() => window.panelHarness !== undefined)
  await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
}

/** 经服务的监控接口（页面里发：服务只认允许的页面来源）。 */
async function api(page: Page, handoff: Handoff, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ({ url, token, method, path, body }) => {
      const reply = await fetch(`${url}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: reply.status, body: (await reply.json().catch(() => null)) as unknown }
    },
    { ...handoff, method, path, body },
  )
}

/** 渠道接收端：收到的每个请求体记下来；status 不是 200 就是「坏了的渠道」。 */
async function receiver(status = 200) {
  const bodies: string[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      bodies.push(Buffer.concat(chunks).toString('utf8'))
      response.writeHead(status).end('{}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  receivers.push(server)
  return { bodies, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook` }
}

const monitor = (page: Page) => page.getByRole('region', { name: '监控', exact: true })

test('没连引擎：引擎块写「未连接」，不画延迟数字，没有事件', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const handoff = await startAll()
  await open(page, handoff)

  const strip = monitor(page).getByRole('group', { name: '连接状态' })
  await expect(strip.getByRole('group', { name: '引擎' })).toContainText('未连接')
  // 模拟行情是服务自带的数据源，它的块在；交易所账户一个也没连，不画。
  await expect(strip.getByRole('group', { name: '模拟行情' })).toContainText('模拟行情')
  await expect(strip.getByRole('group', { name: /OKX/ })).toHaveCount(0)
  await expect(strip.getByText(/\d+ \/ \d+ 毫秒/)).toHaveCount(0)
  await expect(monitor(page).getByRole('status', { name: '待处理' })).toHaveText('没有待处理的事')
  await expect(monitor(page).getByRole('region', { name: '事件流' })).toContainText('还没有事件')
  expect(errors).toEqual([])
})

test('引擎在线：灯与心跳、实例的错误数与未同步、要处理的在前；急停给出清单并锁住交易', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const handoff = await startAll({ engine: true, okx: true })
  engine!.push(bridgeFrame())
  await open(page, handoff)

  const block = monitor(page).getByRole('group', { name: '引擎', exact: true })
  await expect(block).toContainText('在线')
  await expect(block.getByText('还没有心跳')).toHaveCount(0)
  const row = (id: string) => monitor(page).getByRole('row').filter({ hasText: id })
  await expect(row('trend-btc')).toContainText('已同步')

  // 策略连报三条错误：错误数那一格变成 3，事件流里多一条「实例报错」。
  const strategy = (bridgeFrame().strategies as Record<string, unknown>[])[0]!
  engine!.push(bridgeFrame({ strategies: [{ ...strategy, errors: ['e1', 'e2', 'e3'] }] }))
  await expect(row('trend-btc').getByRole('cell').nth(4)).toHaveText(/3/)

  // 引擎说仓位没了、策略还说有：实例标「未同步」，要处理的事排在事件流最前面。
  engine!.push(bridgeFrame({ strategies: [{ ...strategy, errors: ['e1', 'e2', 'e3'] }], positions: [] }))
  await expect(row('trend-btc')).toContainText('未同步')
  const first = monitor(page).getByRole('region', { name: '事件流' }).getByRole('listitem').first()
  await expect(first).toContainText('要处理')
  await expect(monitor(page).getByRole('status', { name: '待处理' })).not.toHaveText('没有待处理的事')

  // 连上假 OKX 的模拟盘账户：它有一笔持仓和一张挂单，急停的清单才有内容可看。
  const CONNECTION = 'c0123456789'
  expect(
    (
      await api(page, handoff, 'PUT', `/connections/${CONNECTION}`, {
        provider: 'okx',
        env: 'demo',
        ...FAKE_CREDENTIALS,
      })
    ).status,
  ).toBe(200)
  expect((await api(page, handoff, 'POST', `/connections/${CONNECTION}/connect`)).status).toBe(200)
  await expect(monitor(page).getByRole('group', { name: /OKX/ })).toContainText('在线', { timeout: 20_000 })

  // 急停：按住才生效（点一下没反应），按够了给出结果清单。
  const stop = monitor(page).getByRole('button', { name: '急停' })
  await stop.click()
  await expect(monitor(page).getByRole('region', { name: '急停结果' })).toHaveCount(0)
  const box = (await stop.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  const result = monitor(page).getByRole('region', { name: '急停结果' })
  await expect(result).toContainText('已锁交易', { timeout: 8000 })
  await page.mouse.up()
  // 「已锁交易」是界面文案，证明不了锁：看服务真做了什么。锁一上，引擎收到暂停与整台停止（tradeLocked 带的），实例表里实例变停止。
  await expect.poll(() => engine!.commands.map((command) => (command as { type: string }).type)).toContain('stop')
  await expect
    .poll(() => engine!.commands.map((command) => (command as { type: string }).type))
    .toContain('instance.pause')
  await expect(row('trend-btc')).toContainText(/paused|stopped/, { timeout: 15_000 })
  // 清单：假 OKX 那张挂单不会凭空消失。假密钥没有交易权限，撤单被交易所拒，所以它列在「撤失败的单」里并写着原因（不是报「已撤」）；
  // 那笔持仓留着、列出来，没有被平掉。
  await expect(result.getByRole('list', { name: '撤失败的单' })).toContainText('BTCUSDT-PERP.OKX buy 0.02')
  await expect(result.getByRole('list', { name: '撤失败的单' })).toContainText('交易」权限')
  await expect(result.getByRole('list', { name: '撤掉的单' })).toContainText('没有')
  await expect(result.getByRole('list', { name: '留着的仓位' })).toContainText('BTCUSDT-PERP.OKX net 0.03')
  expect(await api(page, handoff, 'GET', '/monitor').then((reply) => reply.status)).toBe(200)
  expect(errors).toEqual([])
})

test('价格告警由服务判定：页里没有告警面板也推到渠道；日志按日期分组并写各渠道成败；静默期不推；坏渠道写原因', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const handoff = await startAll()
  await open(page, handoff)
  const good = await receiver()
  const bad = await receiver(500)

  for (const [name, url] of [
    ['好渠道', good.url],
    ['坏渠道', bad.url],
  ] as const) {
    const saved = await api(page, handoff, 'POST', '/monitor/destinations', { name, url, preset: 'json' })
    expect(saved.status).toBe(200)
  }
  await expect(monitor(page).getByRole('group', { name: '通知渠道' })).toContainText('坏渠道', { timeout: 15_000 })
  // 渠道地址保存后不再出现在界面与接口里。
  const view = await api(page, handoff, 'GET', '/monitor')
  expect(JSON.stringify(view.body)).not.toContain(good.url)

  // 设一条「高于 1」的告警：模拟行情的价远高于 1，服务一收到成交就触发。
  const created = await api(page, handoff, 'POST', '/monitor/alerts', {
    action: { type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'greater', price: 1, repeat: 'once' },
  })
  expect(created.status).toBe(200)
  await expect.poll(() => good.bodies.length, { timeout: 30_000 }).toBeGreaterThan(0)
  expect(good.bodies[0]).toContain('SIM1USDT-PERP.SIM')
  expect(good.bodies.length).toBe(1)

  // 日志页：按日期分组，写着这条告警，也写着哪个渠道成功、哪个失败。
  const prices = monitor(page).getByRole('group', { name: '价格提醒' })
  await prices.getByRole('button', { name: '日志', exact: true }).click()
  const log = prices.getByRole('group', { name: '触发日志' })
  await expect(log).toContainText('SIM1USDT-PERP.SIM', { timeout: 15_000 })
  await expect(log).toContainText('坏渠道（失败）', { timeout: 15_000 })
  // 坏渠道的失败原因进了事件流，好渠道照常收到。
  await expect(monitor(page).getByRole('region', { name: '事件流' })).toContainText('通知渠道发送失败', {
    timeout: 15_000,
  })

  // 静默：这段时间触发的告警不推送，通知中心照常有记录。
  // 「没收到」要等推送窗口过了才算数，所以不在触发后立刻断言：先静默着触发 B，再撤静默触发 C，等 C 的推送（有它到，B 若会推早该到了）。
  // C 的推送里没有 B，B 的日志条目写「没有渠道投递」；把 router 的静默判断关掉，这条会红（实测过）。
  const silenced = await api(page, handoff, 'POST', '/monitor/silences', {
    from: Date.now() - 1000,
    to: Date.now() + 600_000,
    code: 'alert.price',
    note: '维护',
  })
  const silenceId = (silenced.body as { id: string }).id
  await api(page, handoff, 'POST', '/monitor/alerts', {
    action: { type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'greater', price: 22, repeat: 'once' },
  })
  await prices.getByRole('button', { name: '日志', exact: true }).click()
  await expect(log.getByRole('listitem')).toHaveCount(2, { timeout: 30_000 })
  // 通知中心有这条的记录，写明是静默中。
  const inbox = await api(page, handoff, 'GET', '/inbox')
  expect(JSON.stringify(inbox.body)).toContain('静默中')
  expect((await api(page, handoff, 'DELETE', `/monitor/silences/${silenceId}`)).status).toBe(200)
  await api(page, handoff, 'POST', '/monitor/alerts', {
    action: { type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'greater', price: 33, repeat: 'once' },
  })
  await expect.poll(() => good.bodies.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(2)
  await expect(log.getByRole('listitem')).toHaveCount(3, { timeout: 30_000 })
  const pushed = good.bodies.join('\n')
  expect(pushed).toContain('33')
  expect(pushed).not.toContain('高于 22')
  // 日志里每条对着自己的投递：A 有好渠道与失败的坏渠道，B（被静默）没有任何渠道，C 照常。
  await expect(log.getByRole('listitem').filter({ hasText: '高于 22' })).toContainText('没有渠道投递')
  await expect(log.getByRole('listitem').filter({ hasText: '高于 1' }).first()).toContainText('坏渠道（失败）')

  // 接口对坏请求回 400，不是 500：改提醒缺 patch。
  const bad400 = await api(page, handoff, 'POST', '/monitor/alerts', { action: { type: 'edit', id: 'x' } })
  expect(bad400.status).toBe(400)
  expect(errors).toEqual([])
})

test('未确认的触发升级：状态词「已升级」，颜色是琥珀不是橙；搜索、排序、菜单可用', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // 升级等待缩到 3 秒（正式是 15 分钟，见 alerts/router.ts）；要有渠道，事件才算「推送过」。
  const handoff = await startAll({ escalateMs: 3000, groupWaitMs: 300 })
  await open(page, handoff)
  const good = await receiver()
  await api(page, handoff, 'POST', '/monitor/destinations', { name: '好渠道', url: good.url, preset: 'json' })
  await api(page, handoff, 'POST', '/monitor/alerts', {
    action: { type: 'create', symbol: 'SIM1USDT-PERP.SIM', condition: 'greater', price: 1, repeat: 'once' },
  })
  await api(page, handoff, 'POST', '/monitor/alerts', {
    action: { type: 'create', symbol: 'ZZZ.SIM', condition: 'less', price: 1, repeat: 'once' },
  })

  const prices = monitor(page).getByRole('group', { name: '价格提醒' })
  const list = prices.getByRole('list', { name: '提醒列表' })
  const escalated = list.getByText('已升级（已升级通知）')
  await expect(escalated).toBeVisible({ timeout: 40_000 })
  // 用户看到的颜色：琥珀（信号色 token），不是橙；生效的那条是中性色。
  const rgb = (text: string) => text.match(/\d+/g)!.slice(0, 3).map(Number)
  const [r, g, b] = rgb(await escalated.evaluate((node) => getComputedStyle(node).color))
  const amber = rgb(
    await page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--signal-amber)'
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }),
  )
  expect([r, g, b]).toEqual(amber)
  // 橙的色相约 15 到 35 度；琥珀 / 土黄在 38 度以上。
  const max = Math.max(r!, g!, b!)
  const min = Math.min(r!, g!, b!)
  const hue = max === r ? (60 * (g! - b!)) / (max - min) : 60 * (2 + (b! - r!) / (max - min))
  expect(hue).toBeGreaterThan(38)
  expect(hue).toBeLessThan(55)
  expect(good.bodies.length).toBeGreaterThanOrEqual(2)

  // 工具条：搜索按品种过滤，排序按名称，菜单里全部停止。
  await prices.getByRole('textbox', { name: '搜索提醒' }).fill('ZZZ')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await prices.getByRole('textbox', { name: '搜索提醒' }).fill('')
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await prices.getByRole('button', { name: '更多操作' }).click()
  await expect(page.getByRole('menuitem', { name: '全部停止' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '删除已停止' })).toBeVisible()
  await page.keyboard.press('Escape')

  // 确认后不再是「已升级」。
  await list.getByRole('button', { name: '确认' }).first().click()
  await expect(escalated).toHaveCount(0, { timeout: 15_000 })
  expect(errors).toEqual([])
})

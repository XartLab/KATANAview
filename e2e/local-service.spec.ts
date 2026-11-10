// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { HANDOFF_FILE, PAGE_ORIGIN } from './local-service-support'

// 本机服务的浏览器测试（#323，决策记录 0020）：真的服务进程（packages/service，Node 直接跑）、真的开发服务器插件、真的页面里的
// 找服务与健康检查。验证三件事：连上了界面显示「已连接本机服务」；服务被杀掉界面显示断开、服务回来自己连上；
// 浏览器里的网页没有 token 或来源不对，读不到服务。这些测试共用一个交接文件，只在 dpr-1 项目里串行跑一遍。

test.describe.configure({ mode: 'serial' })

let service: ChildProcess | null = null

/** 起服务进程（允许的页面来源默认是测试页的来源），等它写好交接文件。 */
async function startService(origins: string = PAGE_ORIGIN): Promise<Handoff> {
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: HANDOFF_FILE,
        KATANA_SERVICE_ORIGINS: origins,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_MACRO: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  service = spawned
  await new Promise<void>((resolve, reject) => {
    spawned.stdout.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(HANDOFF_FILE)
  if (!handoff) throw new Error('服务没写交接文件')
  return handoff
}

const stopService = async (signal: NodeJS.Signals) => {
  const running = service
  service = null
  if (!running || running.exitCode !== null) return
  const exited = new Promise((resolve) => running.once('exit', resolve))
  running.kill(signal)
  await exited
}

test.afterEach(async () => {
  await stopService('SIGKILL')
  await rm(HANDOFF_FILE, { force: true })
})

const open = async (page: Page) => {
  await page.goto('/local-service.html')
  await page.waitForFunction(() => window.localServiceHarness !== undefined)
}
const chip = (page: Page) => page.locator('.kc-status-service')

test('服务在跑：底栏 SERVICE 段的名字是「已连接本机服务」，点开弹出层带版本', async ({ page }) => {
  await startService()
  await open(page)
  await expect(chip(page)).toHaveAccessibleName('已连接本机服务')
  // 灯不单独带名字（#472 R-06）：按钮的名字只念一遍。
  await expect(chip(page)).toHaveAccessibleName('已连接本机服务')
  await expect(page.getByRole('img', { name: '已连接本机服务' })).toHaveCount(0)
  await chip(page).click()
  const pop = page.getByRole('dialog', { name: '本机服务' })
  await expect(pop.locator('dt', { hasText: '版本' })).toBeVisible()
  await expect(pop.locator('dd').nth(1)).toHaveText(/^\d+\.\d+\.\d+/)
  await page.keyboard.press('Escape')
  // 灯是绿的，是用户看得见的颜色，不只是 class 在。
  const led = chip(page).locator('.k-led')
  expect(await led.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
})

test('没有服务：「未连接本机服务」的空态，其余照旧，页面没有报错', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await open(page)
  await expect(chip(page)).toHaveAccessibleName('未连接本机服务')
  await expect(chip(page)).toHaveAttribute('title', /请用桌面版打开 KATANA/)
  expect(await page.evaluate(() => window.localServiceHarness.monitor.get().status)).toBe('absent')
  expect(errors).toEqual([])
})

test('服务被杀掉：界面显示「本机服务已断开」；服务重新起来（端口与 token 都变了）自己连上', async ({ page }) => {
  const first = await startService()
  await open(page)
  await expect(chip(page)).toHaveAccessibleName('已连接本机服务')
  await stopService('SIGKILL')
  await expect(chip(page)).toHaveAccessibleName('本机服务已断开')
  expect(await page.evaluate(() => window.localServiceHarness.monitor.get().status)).toBe('disconnected')
  const second = await startService()
  expect(second.token).not.toBe(first.token)
  await expect(chip(page)).toHaveAccessibleName('已连接本机服务')
})

test('服务正常退出：交接文件没了，界面同样显示断开，不是「未连接」', async ({ page }) => {
  await startService()
  await open(page)
  await expect(chip(page)).toHaveAccessibleName('已连接本机服务')
  await stopService('SIGTERM')
  await expect(chip(page)).toHaveAccessibleName('本机服务已断开')
})

test('服务只允许别的来源：这个页面连不上，拿着对的 token 也读不到响应', async ({ page }) => {
  const handoff = await startService('http://127.0.0.1:1')
  await open(page)
  await expect(chip(page)).toHaveAccessibleName('连不上本机服务')
  // 浏览器不让页面读来源不对的跨源响应：fetch 直接抛 TypeError，页面里拿不到任何东西。
  const outcome = await page.evaluate(
    async ([url, token]) =>
      fetch(`${url}/health`, { headers: { Authorization: `Bearer ${token}` } }).then(
        (reply) => `读到了 ${reply.status}`,
        (error: Error) => error.name,
      ),
    [handoff.url, handoff.token],
  )
  expect(outcome).toBe('TypeError')
})

test('来源对但没有 token：服务回 401，页面读得到；token 放在查询串里也不认', async ({ page }) => {
  const handoff = await startService()
  await open(page)
  const status = (path: string, headers?: Record<string, string>) =>
    page.evaluate(
      async ([url, init]) => (await fetch(url as string, { headers: init as Record<string, string> })).status,
      [`${handoff.url}${path}`, headers ?? {}] as const,
    )
  expect(await status('/health')).toBe(401)
  expect(await status(`/health?token=${handoff.token}`)).toBe(401)
  expect(await status('/health', { Authorization: 'Bearer wrong' })).toBe(401)
  expect(await status('/health', { Authorization: `Bearer ${handoff.token}` })).toBe(200)
})

test('别的来源的网页读不到开发服务器交出的 token', async ({ page }) => {
  const handoff = await startService()
  await open(page)
  // localhost 和 127.0.0.1 是两个来源（同站不同源）：从这个页面向另一个来源要，插件按 Sec-Fetch-Site 拒绝。
  const other = PAGE_ORIGIN.replace('127.0.0.1', 'localhost')
  const outcome = await page.evaluate(
    (url) =>
      fetch(url).then(
        async (reply) => ({ status: reply.status, body: await reply.text() }),
        (error: Error) => ({ status: 0, body: error.name }),
      ),
    `${other}/__katana/service`,
  )
  expect(outcome.status === 0 || outcome.status === 403).toBe(true)
  expect(outcome.body).not.toContain(handoff.token)
})

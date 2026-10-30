// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../packages/service/src/dev/fake-engine.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { PAGE_ORIGIN } from './local-service-support'

// 运行中心停止引擎时填原因、干预记录（#708）的浏览器测试：真的服务进程（开发 / 测试入口，KATANA_ENGINE_URL 指向测试进程里的假引擎桥）、
// 真的面板、真的确认框。假引擎照 k-atana #220 的桥收 {"type":"stop","reason":"…"}、把停止记成干预并随下一帧发出（dev/fake-engine.ts）。
// 验证：填的原因原样（去空白）到了引擎；表里多出那一行；不填也能停、线上不带 reason；引擎不带干预记录时写「引擎未提供」，面板不自己造行。
// 共用服务连的是默认地址的引擎桥（测试里没有），所以各自起、各自杀服务，在 dpr-1 里串行跑一遍（没有截图）。

test.describe.configure({ mode: 'serial' })

const PORT = PAGE_ORIGIN.split(':').at(-1)
const HANDOFF = join(tmpdir(), `katana-e2e-engine-${PORT}`, 'service.json')

let fake: FakeEngine | null = null
let service: ChildProcess | null = null

async function startAll(running = true): Promise<{ fake: FakeEngine; handoff: Handoff }> {
  const engine = await startFakeEngine()
  fake = engine
  // 引擎没在运行：端口刚开过、随即关上，服务连过去得到 ECONNREFUSED（跟真的没起引擎一样）。
  if (!running) await engine.close()
  const spawned = spawn(
    process.execPath,
    ['--no-warnings', '--experimental-strip-types', 'packages/service/src/standalone.ts'],
    {
      env: {
        ...process.env,
        KATANA_SERVICE_HANDOFF: HANDOFF,
        KATANA_SERVICE_ORIGINS: PAGE_ORIGIN,
        KATANA_ENGINE_URL: engine.url,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  service = spawned
  await new Promise<void>((resolve, reject) => {
    spawned.stdout!.on('data', (chunk: Buffer) => chunk.toString('utf8').includes('地址与 token 写在') && resolve())
    spawned.once('exit', (code) => reject(new Error(`服务进程退出了（${code}）`)))
  })
  const handoff = await readHandoff(HANDOFF)
  if (!handoff) throw new Error('服务没写交接文件')
  return { fake: engine, handoff }
}

test.afterEach(async () => {
  const running = service
  service = null
  if (running && running.exitCode === null) {
    const exited = new Promise((resolve) => running.once('exit', resolve))
    running.kill('SIGKILL')
    await exited
  }
  await fake?.close()
  fake = null
  await rm(HANDOFF, { force: true })
})

/** 测试台里挂运行中心，经这个服务（运行的 token）连：引擎在服务外面，不按车道分。 */
async function open(page: Page, handoff: Handoff) {
  await page.addInitScript((endpoint) => {
    Object.assign(window, { katanaDiscover: () => Promise.resolve(endpoint) })
  }, handoff)
  await page.goto('/panel.html?kind=runCenter&linked=off')
  await page.waitForFunction(() => window.panelHarness !== undefined)
  await page.waitForFunction(() => window.serviceHarness?.ready() === true, undefined, { timeout: 20_000 })
}

const interventions = (page: Page) => page.getByRole('region', { name: '干预记录' })

async function stopWith(page: Page, reason: string | null) {
  await page.getByRole('button', { name: '停止引擎' }).click()
  const dialog = page.getByRole('dialog', { name: '停止引擎' })
  await expect(dialog).toBeVisible()
  const field = dialog.getByRole('textbox', { name: '停止原因' })
  // 每次打开都是空的：上一次的原因不带到下一次。
  await expect(field).toHaveValue('')
  if (reason !== null) await field.fill(reason)
  await dialog.getByRole('button', { name: '停止', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: '引擎已确认停止' })).toBeVisible()
}

test('填了原因：引擎收到带原因的停止，干预记录多一行写着它；不填也能停，线上不带原因', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { fake, handoff } = await startAll()
  fake.push(bridgeFrame())
  await open(page, handoff)

  await expect(interventions(page)).toContainText('还没有干预')
  await stopWith(page, '  核对持仓 ')
  expect(fake.commands).toEqual([{ type: 'stop', reason: '核对持仓' }])
  // 表里的这一行来自引擎发回的快照：用户看得见的四列。
  const rows = interventions(page).locator('tbody tr')
  await expect(rows).toHaveCount(1)
  await expect(rows.first().locator('td')).toHaveText([/\d/, '停止', '面板', '核对持仓'])

  // 不填：照样能停，指令里没有 reason 键；引擎记「未填」，最近的在前。
  await stopWith(page, null)
  expect(fake.commands.at(-1)).toEqual({ type: 'stop' })
  await expect(rows).toHaveCount(2)
  await expect(rows.first().locator('td').nth(3)).toHaveText('panel stop (未填)')
  await expect(rows.nth(1).locator('td').nth(3)).toHaveText('核对持仓')
  expect(errors).toEqual([])
})

test('引擎不带干预记录：表写「引擎未提供」；停了以后也不在面板里自己造一行', async ({ page }) => {
  const { fake, handoff } = await startAll()
  // 现在的 k-atana 引擎：干预只写进它自己的 JSONL，快照里没有这个字段。
  fake.push(bridgeFrame({ interventions: undefined }))
  await open(page, handoff)

  await expect(interventions(page)).toContainText('引擎未提供')
  await stopWith(page, '收盘前减仓')
  expect(fake.commands).toEqual([{ type: 'stop', reason: '收盘前减仓' }])
  await expect(interventions(page)).toContainText('引擎未提供')
  await expect(interventions(page).locator('tbody tr')).toHaveCount(0)
})

test('引擎没在运行：写「引擎没在运行」和怎么启动、给「重试」，原始报错折在「详情」里，展开才看得到', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const { handoff } = await startAll(false)
  await open(page, handoff)

  await expect(page.getByRole('heading', { name: '引擎没在运行' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('python scripts/katana.py engine')).toBeVisible()
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible()
  // 原始报错默认折着：用户看不到 ECONNREFUSED。
  await expect(page.getByText(/ECONNREFUSED/)).toBeHidden()
  await page.getByText('详情', { exact: true }).click()
  await expect(page.getByText(/cannot reach the engine: .*ECONNREFUSED/)).toBeVisible()

  // 重试：再向服务要一次，仍是这个状态，没有报错。
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByRole('heading', { name: '引擎没在运行' })).toBeVisible()
  expect(errors).toEqual([])
})

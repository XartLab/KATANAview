// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { FAKE_CREDENTIALS } from '../packages/service/src/dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../packages/service/src/dev/fake-okx.ts'
import { readHandoff, type Handoff } from '../packages/service/src/handoff.ts'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 从空态入口绑 API（#1671）：整个应用里，账户面板没有账户 → 点「连接交易账户」→ 点 OKX 卡片 → 填密钥 → 点「连接」→ 连接窗自己关掉、
// 弹一条「已连上」提示、账户面板里出现这个账户（带「模拟」牌）。真的服务进程（KATANA_OKX=fake、带数据目录）连测试进程里的假 OKX。
// 假 OKX 只证明按这套格式读，真 OKX 要本机用模拟盘密钥实测。

test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

let fake: FakeOkx | null = null
let service: ChildProcess | null = null
let dir = ''

async function startAll(): Promise<Handoff> {
  const okx = await startFakeOkx()
  fake = okx
  dir = join(tmpdir(), `katana-e2e-empty-${randomUUID()}`)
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
        KATANA_SERVICE_ORIGINS: APP_ORIGIN,
        KATANA_DATA_DIR: join(dir, 'data'),
        KATANA_OKX: 'fake',
        KATANA_OKX_FAKE_URL: okx.url,
        KATANA_OKX_FAKE_WS: okx.wsUrl,
        KATANA_BINANCE: 'off',
        KATANA_ASHARE: 'off',
        KATANA_ALPACA: 'off',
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
  await fake?.close()
  fake = null
  if (dir) await rm(dir, { recursive: true, force: true })
})

test('账户面板空态 → 连接交易账户 → OKX 卡片 → 填密钥 → 连接：连接窗关闭、弹「已连上」、账户面板出现带「模拟」牌的账户', async ({
  page,
}) => {
  const handoff = await startAll()
  await page.addInitScript(
    (endpoint) => {
      Object.assign(window, {
        katanaDesktop: {
          service: () => Promise.resolve(endpoint),
          onServiceChanged: () => () => {},
          setAppearance: () => {},
        },
      })
    },
    { url: handoff.url, token: handoff.token },
  )
  await openApp(page)
  const main = page.getByRole('main')
  await main.getByRole('tab', { name: /^账户/ }).click()
  const accounts = main.getByRole('region', { name: /^账户/ })
  await expect(accounts.getByRole('heading', { name: '还没有连接交易账户', exact: true })).toBeVisible({
    timeout: 20_000,
  })

  await accounts.getByRole('button', { name: '连接交易账户' }).click()
  const dialog = page.getByRole('dialog', { name: '连接' })
  await dialog.getByRole('button', { name: 'OKX 实盘', exact: true }).click()
  const form = dialog.getByRole('form', { name: '添加连接' })
  const demo = form.getByRole('group', { name: '环境' }).getByRole('button', { name: '模拟盘', exact: true })
  await demo.click()
  await expect(demo).toHaveAttribute('aria-pressed', 'true')
  // 「怎么在 OKX 建 API」在表单里原地展开，不跳走、不关窗、不丢已填的内容。
  await form.getByLabel('API Key', { exact: true }).fill(FAKE_CREDENTIALS.apiKey)
  const guide = form.locator('details.kc-conn-guide')
  await expect(guide).not.toHaveAttribute('open', '')
  await guide.getByText('怎么在 OKX 建 API').click()
  await expect(guide.getByText('权限只勾「读取」')).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(form.getByLabel('API Key', { exact: true })).toHaveValue(FAKE_CREDENTIALS.apiKey)
  await form.getByLabel('Secret', { exact: true }).fill(FAKE_CREDENTIALS.apiSecret)
  await form.getByLabel('Passphrase', { exact: true }).fill(FAKE_CREDENTIALS.passphrase)
  await form.getByRole('button', { name: '连接', exact: true }).click()

  // 连上就回到账户面板：窗关了，一条提示，账户在面板里。
  await expect(dialog).toHaveCount(0, { timeout: 20_000 })
  await expect(page.locator('.kc-toast-title', { hasText: '已连上 OKX 模拟盘' })).toBeVisible()
  await expect(accounts.getByRole('combobox', { name: '切换账户' })).toContainText('OKX 模拟盘')
  await accounts.getByRole('button', { name: '账户表', exact: true }).click()
  const rows = accounts.getByRole('row').filter({ has: page.getByRole('gridcell') })
  await expect(rows).toHaveCount(1, { timeout: 20_000 })
  await expect(rows.first().locator('.kc-acc-badge')).toHaveText('模拟')
})

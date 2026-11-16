// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { startServiceFor, type TestService } from './service-feed-support'

// 扩展 SDK 的整条链（#2060，父规格 #2056 的总验收）：用 katana-pack create 在仓库外的临时目录起一个包 → 在「设置 › 扩展」里装上 →
// 「新面板」菜单的「扩展」组里看到它 → 放进工作区、读数跟着联动品种 → 卸载后数据目录里什么都不留。再装 A 股市场包，从模板新建工作区看到它的格子。
test.describe.configure({ mode: 'serial' })
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

const REPO = resolve(import.meta.dirname, '..')
const CLI = join(REPO, 'packages/service/src/packs/author-cli.ts')
const ASHARE = join(REPO, 'packages/service/example-packs/ashare-market')
const PACK = 'sdk-demo'
const TOOL_TITLE = 'Sdk Demo读数'

let service: TestService | null = null
let work = ''
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  if (work) rmSync(work, { recursive: true, force: true })
  work = ''
})

async function boot(page: import('@playwright/test').Page) {
  work = mkdtempSync(join(tmpdir(), 'katana-e2e-pack-sdk-'))
  const data = join(work, 'data')
  service = await startServiceFor(APP_ORIGIN, { KATANA_DATA_DIR: data })
  const endpoint = service.main()
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, endpoint)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  const dialog = page.getByRole('dialog')
  const openPacks = async () => {
    await page.getByRole('button', { name: /^打开菜单/ }).click()
    await page.getByRole('menuitem', { name: '设置…' }).click()
    await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '扩展' }).click()
  }
  const install = async (path: string, id: string) => {
    await openPacks()
    await dialog.getByRole('textbox', { name: '安装扩展' }).fill(path)
    await dialog.getByRole('button', { name: '安装…' }).click()
    const confirm = dialog.getByRole('region', { name: '确认权限' })
    await expect(confirm).toContainText(id, { timeout: 120_000 })
    await confirm.getByRole('button', { name: '同意并安装' }).click()
    await expect(dialog.getByRole('list', { name: '已装的扩展' })).toContainText(id, { timeout: 60_000 })
    await page.keyboard.press('Escape')
  }
  return { data, dialog, openPacks, install }
}

test('katana-pack create 起的包：装上、放进工作区有数、卸载干净', async ({ page }) => {
  test.setTimeout(300_000)
  const { data, dialog, openPacks } = await boot(page)
  // 在仓库外的临时目录起一个包（真跑命令行）。
  const dir = join(work, 'katana-pack-sdk-demo')
  execFileSync('node', ['--no-warnings', '--experimental-strip-types', CLI, 'create', dir, '--name', 'Sdk Demo'], {
    cwd: REPO,
  })
  const newPanelMenu = async (name: string) => {
    await page.getByRole('button', { name: '新建' }).first().click()
    await page.getByRole('menuitem', { name: '新面板' }).hover()
    return page.getByRole('menuitem', { name: new RegExp(name) })
  }
  const cell = page.getByRole('tabpanel', { name: /分析组件|Sdk Demo读数/ })

  await test.step('装之前：新面板菜单里没有它', async () => {
    await expect(await newPanelMenu(TOOL_TITLE)).toHaveCount(0)
    await page.keyboard.press('Escape')
  })
  await test.step('装：看到模板声明的域名与权限', async () => {
    await openPacks()
    await dialog.getByRole('textbox', { name: '安装扩展' }).fill(dir)
    await dialog.getByRole('button', { name: '安装…' }).click()
    const confirm = dialog.getByRole('region', { name: '确认权限' })
    await expect(confirm).toContainText('api.example.com', { timeout: 120_000 })
    await confirm.getByRole('button', { name: '同意并安装' }).click()
    await expect(dialog.getByRole('list', { name: '已装的扩展' })).toContainText(PACK, { timeout: 60_000 })
    await page.keyboard.press('Escape')
  })
  await test.step('新面板 › 扩展里有它；放进工作区，读数是联动品种的价', async () => {
    const item = await newPanelMenu(TOOL_TITLE)
    await expect(item).toBeVisible()
    await item.click()
    await expect(cell).toBeVisible()
    const price = async () =>
      Number(((await cell.innerText()).match(/\d[\d,]*\.\d+/g) ?? []).at(0)?.replaceAll(',', ''))
    await expect.poll(price).toBeGreaterThan(10_000)
    await page
      .getByRole('region', { name: /^自选/ })
      .getByRole('row')
      .filter({ hasText: 'SIM2USDT' })
      .click()
    await expect.poll(price).toBeLessThan(10_000)
  })
  await test.step('卸载：格子写明，菜单没有，数据目录里什么都不留', async () => {
    expect(existsSync(join(data, 'packs', 'node_modules', 'katana-pack-sdk-demo'))).toBe(true)
    await openPacks()
    await dialog
      .getByRole('list', { name: '已装的扩展' })
      .getByRole('button', { name: new RegExp(PACK) })
      .click()
    await dialog.getByRole('button', { name: '卸载' }).click()
    await dialog.getByRole('button', { name: '确定卸载' }).click()
    await expect(dialog.getByRole('button', { name: new RegExp(PACK) })).toHaveCount(0, { timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect(cell).toContainText(`扩展已卸载：${PACK}`)
    await expect(await newPanelMenu(TOOL_TITLE)).toHaveCount(0)
    await expect.poll(() => existsSync(join(data, 'packs', 'node_modules', 'katana-pack-sdk-demo'))).toBe(false)
    const profile = join(data, 'packs', 'profiles', 'default.yaml')
    expect(existsSync(profile) ? readFileSync(profile, 'utf8') : '').not.toContain(PACK)
  })
})

test('A 股市场包：装上，从模板新建的工作区里有它的格子', async ({ page }) => {
  test.setTimeout(300_000)
  const { dialog, install } = await boot(page)
  await install(ASHARE, 'ashare-market')
  await page.getByRole('button', { name: /^打开菜单/ }).click()
  await page.getByRole('menuitem', { name: '工作区' }).hover()
  await page.getByRole('menuitem', { name: '工作区管理…' }).click()
  await dialog.getByRole('button', { name: '从模板新建…' }).click()
  await page.getByRole('menuitem', { name: /竞价看板/ }).click()
  await dialog.getByRole('button', { name: '加载' }).click()
  // 模拟行情没有 A 股数据集：格子的工具在，里面写原因，不画样本数据。
  await expect(page.getByRole('button', { name: /^工具：竞价看板/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^工具：连板梯队/ })).toBeVisible()
})

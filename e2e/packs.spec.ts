// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'
import { startServiceFor, type TestService } from './service-feed-support'

// 扩展包的前端接入（#2058，决策记录 0055）：整个应用，本机服务是自己起的（带数据目录，装得了扩展）。
// 走一遍：在「设置 › 扩展」里装一个本地目录里的扩展，看到权限、人确认以后它的工具出现在「新面板」菜单的「扩展」组，
// 放进工作区；联动品种一换，格子里的读数跟着换；再卸载，格子写「扩展已卸载：<名字>」。断言的都是用户看到的字。
test.describe.configure({ mode: 'serial' })
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

const PACK = 'e2e-fixture'
const CELL = /分析组件|夹具读数/
const TOOL_TITLE = '夹具读数'

let service: TestService | null = null
let work = ''
test.afterEach(async () => {
  await service?.stop('SIGKILL')
  service = null
  if (work) rmSync(work, { recursive: true, force: true })
  work = ''
})

/** 一个只有一个分析工具的扩展：读数是联动组品种的最新价。 */
function writeFixturePack(dir: string) {
  mkdirSync(join(dir, 'tools'), { recursive: true })
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'katana-e2e-fixture',
      version: '1.0.0',
      private: true,
      katana: {
        id: PACK,
        version: '1.0.0',
        api: '1',
        markets: [],
        permissions: { network: [], runner: [] },
        contributes: { tools: [{ id: 'symbol-readout', file: './tools/symbol-readout.json' }] },
      },
    }),
  )
  writeFileSync(
    join(dir, 'tools/symbol-readout.json'),
    JSON.stringify({
      title: TOOL_TITLE,
      components: [
        { id: 'root', component: 'Column', children: ['sym'] },
        {
          id: 'sym',
          component: 'Readout',
          label: '最新价',
          format: 'price',
          value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'last' } },
        },
      ],
    }),
  )
}

test('扩展：装进来、出现在新面板菜单、跟着联动品种、卸载后写明', async ({ page }) => {
  test.setTimeout(240_000)
  work = mkdtempSync(join(tmpdir(), 'katana-e2e-packs-'))
  const fixture = join(work, 'fixture')
  writeFixturePack(fixture)
  service = await startServiceFor(APP_ORIGIN, { KATANA_DATA_DIR: join(work, 'data') })
  // 扩展包的接口只给主身份（测试车道没有，决策记录 0055）：页面连的是服务的主身份。
  const endpoint = service.main()
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, endpoint)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()

  const dialog = page.getByRole('dialog')
  const cell = page.getByRole('tabpanel', { name: CELL })
  const openPacks = async () => {
    await page.getByRole('button', { name: /^打开菜单/ }).click()
    await page.getByRole('menuitem', { name: '设置…' }).click()
    await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '扩展' }).click()
  }
  const newPanelMenu = async (name: string) => {
    await page.getByRole('button', { name: '新建' }).first().click()
    await page.getByRole('menuitem', { name: '新面板' }).hover()
    return page.getByRole('menuitem', { name: new RegExp(name) })
  }

  await test.step('装之前：「新面板」菜单里没有这个工具，设置里只有内置的经济日历包', async () => {
    await expect(await newPanelMenu(TOOL_TITLE)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await openPacks()
    await expect(dialog.getByRole('list', { name: '已装的扩展' })).toContainText('macro-calendar')
    await expect(dialog.getByRole('list', { name: '已装的扩展' })).not.toContainText(PACK)
    // 页面有样式（#2087 审阅 2）：徽标是带边框的药丸，行有内边距，不是一串裸文字。
    const badge = dialog.locator('.kc-packs-badge').first()
    await expect(badge).toHaveCSS('border-top-width', '1px')
    await expect(badge).toHaveCSS('border-top-left-radius', /^[1-9]/)
    await expect(dialog.locator('.kc-packs-row').first()).toHaveCSS('padding-top', '12px')
  })

  await test.step('装：填本地路径，看到权限，同意', async () => {
    await dialog.getByRole('textbox', { name: '安装扩展' }).fill(fixture)
    await dialog.getByRole('button', { name: '安装…' }).click()
    const confirm = dialog.getByRole('region', { name: '确认权限' })
    await expect(confirm).toContainText(PACK, { timeout: 120_000 })
    await expect(confirm).toContainText('它永远不能下单、读账户、读密钥')
    await confirm.getByRole('button', { name: '同意并安装' }).click()
    await expect(dialog.getByRole('list', { name: '已装的扩展' })).toContainText(PACK, { timeout: 60_000 })
    await page.keyboard.press('Escape')
  })

  await test.step('放进工作区：「新面板」菜单的「扩展」组里有它，标着来源', async () => {
    const item = await newPanelMenu(TOOL_TITLE)
    await expect(item).toBeVisible()
    await item.click()
    await expect(cell).toBeVisible()
  })

  await test.step('联动品种一换，格子里的读数跟着换', async () => {
    const readout = cell
    await expect(readout).toContainText('最新价')
    // 模拟行情里 SIM1 的价在九万上下、SIM2 在两千多：读数的量级跟着联动品种换。
    const price = async () =>
      Number(((await readout.innerText()).match(/\d[\d,]*\.\d+/g) ?? []).at(-1)?.replaceAll(',', ''))
    await expect.poll(price).toBeGreaterThan(10_000)
    await page
      .getByRole('region', { name: /^自选/ })
      .getByRole('row')
      .filter({ hasText: 'SIM2USDT' })
      .click()
    await expect.poll(price).toBeLessThan(10_000)
  })

  await test.step('卸载：格子写「扩展已卸载」，新面板菜单里没有了', async () => {
    await openPacks()
    await dialog
      .getByRole('list', { name: '已装的扩展' })
      .getByRole('button', { name: new RegExp(PACK) })
      .click()
    await dialog.getByRole('button', { name: '卸载' }).click()
    await dialog.getByRole('button', { name: '确定卸载' }).click()
    await expect(dialog.getByRole('list', { name: '已装的扩展' })).not.toContainText(PACK, { timeout: 60_000 })
    await page.keyboard.press('Escape')
    await expect(cell).toContainText(`扩展已卸载：${PACK}`)
    await expect(await newPanelMenu(TOOL_TITLE)).toHaveCount(0)
  })
})

test('扩展：装到一半关掉设置页就是取消，再装不会被「已有一个安装在等确认」卡住', async ({ page }) => {
  test.setTimeout(240_000)
  work = mkdtempSync(join(tmpdir(), 'katana-e2e-packs-'))
  const fixture = join(work, 'fixture')
  writeFixturePack(fixture)
  service = await startServiceFor(APP_ORIGIN, { KATANA_DATA_DIR: join(work, 'data') })
  const endpoint = service.main()
  await page.addInitScript((value) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(value), onServiceChanged: () => () => {} },
    })
  }, endpoint)
  await openApp(page)
  const dialog = page.getByRole('dialog')
  const openPacks = async () => {
    await page.getByRole('button', { name: /^打开菜单/ }).click()
    await page.getByRole('menuitem', { name: '设置…' }).click()
    await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '扩展' }).click()
  }
  await openPacks()
  await dialog.getByRole('textbox', { name: '安装扩展' }).fill(fixture)
  await dialog.getByRole('button', { name: '安装…' }).click()
  await expect(dialog.getByRole('region', { name: '确认权限' })).toContainText(PACK, { timeout: 120_000 })
  await page.keyboard.press('Escape')
  await openPacks()
  await dialog.getByRole('textbox', { name: '安装扩展' }).fill(fixture)
  await dialog.getByRole('button', { name: '安装…' }).click()
  await expect(dialog.getByRole('region', { name: '确认权限' })).toContainText(PACK, { timeout: 120_000 })
  await dialog.getByRole('button', { name: '取消安装' }).click()
  await expect(dialog.getByRole('region', { name: '确认权限' })).toHaveCount(0)
  await expect(dialog.getByRole('list', { name: '已装的扩展' })).not.toContainText(PACK)
})

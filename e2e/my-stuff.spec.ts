// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'

// 「我的」（#724）在完整界面里：个人偏好里存一个指标脚本、模板簿里存一个图表模板，菜单 › 我的 两项都在；
// 在「我的」里改脚本的名字，指标库的「我的脚本」跟着变（同一份存储）；删掉以后「已删除 · 撤销」能原样找回。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const PREFS_KEY = 'katana.console.prefs.v1'
const TEMPLATES_KEY = 'katana.console.templates.v1'

const SCRIPT = JSON.stringify({
  title: '模拟 EMA',
  overlay: true,
  outputs: [{ title: 'EMA', kind: 'line', color: '#ff8800' }],
  source:
    'export function onBar(time: f64, open: f64, high: f64, low: f64, close: f64, volume: f64): void { out(0, close) }',
})

test.beforeEach(async ({ context }) => {
  await context.addInitScript(
    ([prefsKey, prefs, templatesKey, templates]) => {
      if (location.protocol !== 'http:') return
      if (localStorage.getItem(prefsKey) === null) localStorage.setItem(prefsKey, prefs)
      if (localStorage.getItem(templatesKey) === null) localStorage.setItem(templatesKey, templates)
    },
    [
      PREFS_KEY,
      JSON.stringify({ scripts: [{ id: 's-e2e', name: '模拟 EMA', script: SCRIPT }] }),
      TEMPLATES_KEY,
      JSON.stringify({
        chart: {
          items: { 日内看盘: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [] } },
          defaultName: null,
        },
      }),
    ] as const,
  )
})

async function openMine(page: Page) {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '我的', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '我的' })
  await expect(dialog).toBeVisible()
  return dialog
}

const chart = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()

test('my-stuff', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/#\/w\//)
  const dialog = await openMine(page)

  // 脚本：个人偏好里的那一份。
  const scripts = dialog.getByRole('table', { name: '脚本' })
  await expect(scripts.getByRole('row', { name: '模拟 EMA' })).toContainText('指标 · 叠主图')

  // 图表模板：模板簿里的那一份。
  await dialog.getByRole('tab', { name: '图表模板' }).click()
  const templates = dialog.getByRole('table', { name: '图表模板' })
  await expect(templates.getByRole('row', { name: '日内看盘' })).toBeVisible()

  // 工作区：现在看着的那个在表里。
  await dialog.getByRole('tab', { name: '工作区' }).click()
  await expect(dialog.getByRole('table', { name: '工作区' }).getByRole('row')).toHaveCount(2)

  // 改脚本的名字：回车存。
  await dialog.getByRole('tab', { name: '脚本' }).click()
  const row = scripts.getByRole('row', { name: '模拟 EMA' })
  await row.hover()
  await row.getByRole('button', { name: '改名：模拟 EMA' }).click()
  await dialog.getByRole('textbox', { name: '新名字：模拟 EMA' }).fill('我的快线')
  await page.keyboard.press('Enter')
  await expect(scripts.getByRole('row', { name: '我的快线' })).toBeVisible()
  await expect(dialog.getByRole('status')).toHaveText('已改名为「我的快线」')
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(dialog).toBeHidden()

  // 指标库的「我的脚本」里名字跟着变。
  await chart(page).getByRole('button', { name: '指标', exact: true }).click()
  const library = page.getByRole('dialog', { name: '指标' })
  await library.getByRole('group', { name: '来源' }).getByRole('button', { name: '我的脚本' }).click()
  await expect(library.getByRole('option', { name: '我的快线' })).toBeVisible()
  await expect(library.getByRole('option', { name: '模拟 EMA' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(library).toBeHidden()

  // 删掉，再撤销：原样找回（同一个 id，存储里也回来）。
  const again = await openMine(page)
  const renamed = again.getByRole('table', { name: '脚本' }).getByRole('row', { name: '我的快线' })
  await renamed.hover()
  await renamed.getByRole('button', { name: '删除：我的快线' }).click()
  await expect(again.getByRole('table', { name: '脚本' }).getByRole('row', { name: '我的快线' })).toHaveCount(0)
  const status = again.getByRole('status')
  await expect(status).toContainText('已删除「我的快线」')
  const stored = () =>
    page.evaluate(
      (key) => (JSON.parse(localStorage.getItem(key) ?? '{}') as { scripts?: { id: string; name: string }[] }).scripts,
      PREFS_KEY,
    )
  expect(await stored()).toEqual([])
  await status.getByRole('button', { name: '撤销' }).click()
  await expect(again.getByRole('table', { name: '脚本' }).getByRole('row', { name: '我的快线' })).toBeVisible()
  await expect(status).toHaveText('已恢复「我的快线」')
  expect((await stored())?.map((item) => [item.id, item.name])).toEqual([['s-e2e', '我的快线']])
})

// 删正在看的那个工作区：先切到旁边那个再删，「我的」开着、「撤销」还在，撤销后它原样回来（Codex 审查 #1288）。
test('my-stuff-current-workspace', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/#\/w\//)
  await page.getByRole('button', { name: '新建' }).click()
  await page.getByRole('menuitem', { name: '新标签' }).click()
  const tabs = page.getByRole('navigation', { name: '工作区' }).getByRole('link')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'page')
  const currentHash = new URL(page.url()).hash
  const currentName = (await tabs.nth(1).innerText()).split('\n')[0]
  // 对话框开着时背后的页面对读屏隐藏（getByRole 看不见），标签栏改用 CSS 选。
  const tabLinks = page.locator('nav.kc-workspaces a')

  const dialog = await openMine(page)
  await dialog.getByRole('tab', { name: '工作区' }).click()
  const table = dialog.getByRole('table', { name: '工作区' })
  const row = table.getByRole('row', { name: currentName })
  await row.hover()
  await row.getByRole('button', { name: `删除：${currentName}` }).click()

  const status = dialog.getByRole('status')
  await expect(status).toContainText(`已删除「${currentName}」`)
  await expect(dialog).toBeVisible()
  await expect(page.getByText('工作区不存在')).toHaveCount(0)
  await expect(tabLinks).toHaveCount(1)
  expect(new URL(page.url()).hash).not.toBe(currentHash)
  await expect(table.getByRole('row', { name: currentName })).toHaveCount(0)

  // 撤销还在时再删剩下的最后一个：失败的原因要看得见，撤销入口照留。
  const last = table.getByRole('row').last()
  await last.hover()
  await last.getByRole('button', { name: /^删除：/ }).click()
  await expect(status).toContainText('至少要留一个工作区')
  await expect(status.getByRole('button', { name: '撤销' })).toBeVisible()

  await status.getByRole('button', { name: '撤销' }).click()
  await expect(status).toHaveText(`已恢复「${currentName}」`)
  await expect(table.getByRole('row', { name: currentName })).toBeVisible()
  await expect(tabLinks).toHaveCount(2)
  await expect(tabLinks.nth(1)).toContainText(currentName)
})

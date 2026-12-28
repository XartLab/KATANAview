// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'
import { expect, openAndConnect, test } from './journeys/app'
import { APP_PORT } from './local-service-support'

// 自建分析页走完整个模块：设置 › 自建页面里建一张「指标排名榜」→ 右边的预览是车道里模拟行情的真实数据 →
// 保存 → 「+ 新面板」目录里出现、打开是同一张表 → 停用后目录里没了、开着的面板不取数并写原因 → 启用又回来。
// 断言用户看得见的：预览与面板里的行与数（名次、带正负号的涨跌幅）、目录里有没有这一项、停用的说明。

const NAME = '自建涨幅榜'

const settings = async (page: Page): Promise<Locator> => {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '自建页面' }).click()
  return dialog
}

/** 「+ › 新面板」目录里按名字搜：返回搜到的那一项（可能没有）。 */
const searchCatalog = async (page: Page, text: string): Promise<Locator> => {
  const create = page.getByRole('navigation', { name: '工作区' }).getByRole('button', { name: '新建', exact: true })
  const panels = page.getByRole('menuitem', { name: '新面板' })
  // 前一步刚关掉别的浮层时，刚开的菜单偶尔被归还焦点带着关掉：没悬停上就重开。
  await expect(async () => {
    if (!(await panels.isVisible())) await create.click()
    await panels.hover({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await page.getByPlaceholder('搜索面板').fill(text)
  return page.getByRole('menuitem', { name: text, exact: true })
}

const rows = (scope: Locator) => scope.locator('.kc-an-grid [data-row]')

test('自建分析页：建排名榜、预览真实数据、保存进目录并打开、停用后从目录消失', async ({ page, lane: _lane }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openAndConnect(page)

  await test.step('1. 新建「指标排名榜」，选 A 股行情快照：预览按涨跌幅排出模拟行情的真实行。', async () => {
    const dialog = await settings(page)
    await dialog.getByRole('button', { name: '新建页面…' }).click()
    await dialog.getByRole('button', { name: /^指标排名榜/ }).click()
    await dialog.getByRole('combobox', { name: '数据集' }).click()
    await page.getByRole('option', { name: 'A 股行情快照', exact: true }).click()
    const preview = dialog.getByRole('region', { name: '预览' })
    // 排名字段默认是涨跌幅（数值字段里的百分比）；候选里没有文字字段。
    await expect(dialog.getByRole('combobox', { name: '排名字段' })).toHaveText('涨跌幅')
    await dialog.getByRole('combobox', { name: '排名字段' }).click()
    await expect(page.getByRole('option', { name: '名称', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    // 模拟 A 股六只，名次从 1 起，涨跌幅带正负号；表下写共几行、数据集与来源。
    await expect(rows(preview)).toHaveCount(6, { timeout: 30_000 })
    await expect(rows(preview).first()).toContainText(/^\s*1/)
    await expect(rows(preview).first()).toContainText(/[+−]\d+\.\d\d%/)
    await expect(preview).toContainText('共 6 行')
    await expect(preview).toContainText('模拟行情')
    // 只看前 3 行：预览即时变，表下写截掉了几行。
    await dialog.getByRole('textbox', { name: '只看前几行' }).fill('3')
    await expect(rows(preview)).toHaveCount(3)
    await expect(preview).toContainText('另有 3 行没列出')
    // 名字空着点保存：问题写在名字下面，没存。
    await dialog.getByRole('button', { name: '保存并启用' }).click()
    await expect(dialog.getByText('名字要 1 到 64 个字')).toBeVisible()
    await dialog.getByRole('textbox', { name: '页面名字' }).fill(NAME)
    await dialog.getByRole('button', { name: '保存并启用' }).click()
    const list = dialog.getByRole('list', { name: '自建页面' })
    await expect(list.getByText(NAME)).toBeVisible()
    await expect(list.getByRole('switch', { name: `启用「${NAME}」` })).toHaveAttribute('aria-checked', 'true')
    await dialog.getByRole('button', { name: '完成' }).click()
  })

  const panel = page.getByRole('region', { name: /^分析组件/ })
  await test.step('2. 「+ 新面板」目录里有它，打开是一张同样的排名表。', async () => {
    const item = await searchCatalog(page, NAME)
    await expect(item).toBeVisible()
    await item.click()
    await expect(panel.getByRole('button', { name: new RegExp(NAME) })).toBeVisible()
    await expect(rows(panel)).toHaveCount(3, { timeout: 30_000 })
    await expect(rows(panel).first()).toContainText(/[+−]\d+\.\d\d%/)
    await expect(panel).toContainText('另有 3 行没列出')
  })

  await test.step('3. 停用：目录里没了，开着的面板不取数、写清是你停的，给「启用」。', async () => {
    const dialog = await settings(page)
    const toggle = dialog.getByRole('switch', { name: `启用「${NAME}」` })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(dialog.getByText(/你在 .+ 停用/)).toBeVisible()
    await dialog.getByRole('button', { name: '完成' }).click()
    await expect(panel.locator('.kc-state-tag')).toHaveText('已停用')
    await expect(panel).toContainText(/你在 .+ 停用/)
    await expect(rows(panel)).toHaveCount(0)
    await expect(await searchCatalog(page, NAME)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    // 面板上的「启用」：目录里又有了，表也回来。
    await panel.getByRole('button', { name: '启用' }).click()
    await expect(rows(panel)).toHaveCount(3, { timeout: 30_000 })
    await expect(await searchCatalog(page, NAME)).toBeVisible()
  })
  expect(errors).toEqual([])
})

// 第四种模板 URL 嵌入页：嵌整个应用那台预览服务器自己的一页（面板那台在这一组里不起），用 localhost 这个主机名（跟应用的 127.0.0.1 不同源，不连外网）。
test('自建分析页：建 URL 嵌入页、拒非法网址、预览、保存进目录并打开、停用后从目录消失', async ({
  page,
  lane: _lane,
}) => {
  test.setTimeout(120_000)
  const name = '外部行情页'
  const url = `http://localhost:${APP_PORT}/llms.txt`
  await openAndConnect(page)

  const dialog = await settings(page)
  await dialog.getByRole('button', { name: '新建页面…' }).click()
  await dialog.getByRole('button', { name: /^URL 嵌入页/ }).click()
  await expect(dialog.getByRole('combobox', { name: '数据集' })).toHaveCount(0)
  await dialog.getByRole('textbox', { name: '页面名字' }).fill(name)
  const address = dialog.getByRole('textbox', { name: '网址' })
  await address.fill('http://example.com/')
  await dialog.getByRole('button', { name: '保存并启用' }).click()
  await expect(dialog.getByRole('alert')).toContainText('只收 https')
  await address.fill(url)
  await address.blur()
  const preview = dialog.getByRole('region', { name: '预览' })
  await expect(preview.locator('iframe')).toHaveAttribute('src', url)
  await dialog.getByRole('button', { name: '保存并启用' }).click()
  const list = dialog.getByRole('list', { name: '自建页面' })
  await expect(list.getByText(name)).toBeVisible()
  await dialog.getByRole('button', { name: '完成' }).click()

  const item = await searchCatalog(page, name)
  await item.click()
  const panel = page.getByRole('region', { name: /^分析组件/ })
  await expect(panel.locator('iframe')).toHaveAttribute('src', url)
  await expect(panel.frameLocator('iframe').locator('body')).toContainText('KATANA')

  const again = await settings(page)
  await again.getByRole('switch', { name: `启用「${name}」` }).click()
  await again.getByRole('button', { name: '完成' }).click()
  await expect(panel.locator('iframe')).toHaveCount(0)
  await expect(await searchCatalog(page, name)).toHaveCount(0)
})

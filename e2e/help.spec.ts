// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { APP_ORIGIN } from './local-service-support'
import { openApp } from './enter-app'

// 帮助面板（#1462）：用户文档随应用打包，菜单 › 学习 › 快速上手 / 菜单 › 帮助 › 帮助文档在应用里打开它，不再是指向私有仓库的外链。
// 走的是完整界面（playwright.config.ts 的第三个 webServer）；只断言用户看到的与网络上发生的，没有截图。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

const docCount = readdirSync(new URL('../docs/user/', import.meta.url)).filter((name) => name.endsWith('.md')).length

const helpPanel = (page: Page) => page.getByRole('region', { name: /^帮助（窗格/ })
const scroller = (page: Page) => helpPanel(page).locator('.kc-help-doc')

async function openFromMenu(page: Page, group: '学习' | '帮助', item: string) {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: group }).click()
  await page.getByRole('menu', { name: group }).getByRole('menuitem', { name: item }).click()
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
})

test('quick-start: 点「快速上手」在应用里打开帮助、显示上手那篇，不碰 github.com，也没有新开页面', async ({
  page,
  context,
}) => {
  const outside: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).hostname.endsWith('github.com')) outside.push(request.url())
  })
  const pagesBefore = context.pages().length

  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '学习' }).click()
  const entry = page.getByRole('menu', { name: '学习' }).getByRole('menuitem', { name: '快速上手' })
  // 不是外链：没有 href，行尾没有 ↗。
  await expect(entry).not.toHaveAttribute('href', /.+/)
  await entry.click()

  await expect(helpPanel(page)).toBeVisible()
  await expect(helpPanel(page).getByRole('heading', { level: 1, name: '上手' })).toBeVisible()
  await expect(helpPanel(page).getByRole('heading', { level: 2, name: '直接用网页版' })).toBeVisible()
  expect(context.pages()).toHaveLength(pagesBefore)
  expect(outside).toEqual([])
})

test('help-docs: 「帮助文档」打开目录，列出全部用户文档，点一篇打开它', async ({ page }) => {
  await openFromMenu(page, '帮助', '帮助文档')
  const directory = helpPanel(page).locator('.kc-help-directory')
  await expect(directory.getByRole('heading', { name: '帮助文档' })).toBeVisible()
  await expect(directory.getByRole('button')).toHaveCount(docCount)
  // 第一篇是上手，标题取文档的第一个 # 标题（不是文件名）。
  await expect(directory.getByRole('button').first()).toHaveText('上手')
  await directory.getByRole('button', { name: '经济日历' }).click()
  await expect(helpPanel(page).getByRole('heading', { level: 1, name: '经济日历' })).toBeVisible()
  // 工具条的「目录」回到目录页。
  await helpPanel(page).getByRole('button', { name: '目录' }).click()
  await expect(directory).toBeVisible()
})

test('reuse: 再点一次不开第二个帮助面板，换到新的那篇', async ({ page }) => {
  await openFromMenu(page, '学习', '快速上手')
  await expect(helpPanel(page).getByRole('heading', { level: 1, name: '上手' })).toBeVisible()
  await openFromMenu(page, '帮助', '帮助文档')
  await expect(helpPanel(page).locator('.kc-help-directory')).toBeVisible()
  await expect(helpPanel(page)).toHaveCount(1)
  // 窗格上帮助只有一个标签（新开一个会多出一个标签，只是看不见它的面板）。
  await expect(page.getByRole('tab', { name: /^帮助/ })).toHaveCount(1)
})

test('links: 文档里指到别的文档的链接在面板里跳，带锚点的滚到那一节；指到没打包文档的只留文字；外链新标签打开', async ({
  page,
  context,
}) => {
  await openFromMenu(page, '学习', '快速上手')
  const doc = helpPanel(page)
  await expect(doc.getByRole('heading', { level: 1, name: '上手' })).toBeVisible()

  // 外链：https、新标签页，不是在面板里跳。
  const releases = doc.getByRole('link', { name: 'GitHub Releases' })
  await expect(releases).toHaveAttribute('href', 'https://github.com/XartLab/KatanaConsole/releases')
  await expect(releases).toHaveAttribute('target', '_blank')

  // 到别的文档：点「Agent 权限」跳过去，停在那篇的开头。
  const pagesBefore = context.pages().length
  await doc.getByRole('link', { name: 'Agent 权限' }).first().click()
  await expect(doc.getByRole('heading', { level: 1, name: 'Agent 权限' })).toBeVisible()
  expect(context.pages()).toHaveLength(pagesBefore)

  // 带锚点的链接：从「Agent 接口」点到「Agent 权限」的一节，那个标题滚到面板顶部。
  await helpPanel(page).getByRole('button', { name: '目录' }).click()
  await helpPanel(page).locator('.kc-help-directory').getByRole('button', { name: 'Agent 接口' }).click()
  await expect(doc.getByRole('heading', { level: 1, name: 'Agent 接口' })).toBeVisible()
  await doc.locator('a[data-target="help:agent-permissions#读过外部内容以后改动一律先问"]').click()
  const section = doc.getByRole('heading', { name: '读过外部内容以后，改动一律先问' })
  await expect(section).toBeVisible()
  await expect
    .poll(async () => {
      const [view, heading] = [await scroller(page).boundingBox(), await section.boundingBox()]
      return view && heading ? Math.round(heading.y - view.y) : null
    })
    .toBeLessThan(40)
  expect(await scroller(page).evaluate((node) => node.scrollTop)).toBeGreaterThan(100)
})

test('unbundled-links: 指到开发者文档的相对链接不留死链，只留文字', async ({ page }) => {
  await openFromMenu(page, '帮助', '帮助文档')
  await helpPanel(page).locator('.kc-help-directory').getByRole('button', { name: '分析组件' }).click()
  const doc = helpPanel(page)
  await expect(doc.getByRole('heading', { level: 1, name: '分析组件' })).toBeVisible()
  await expect(doc.getByText('决策记录 0011').first()).toBeVisible()
  await expect(doc.getByRole('link', { name: '决策记录 0011' })).toHaveCount(0)
  // 面板里没有一个链接指到仓库里的 .md（打不开的死链）。
  expect(await doc.locator('a[href*=".md"]').count()).toBe(0)
})

test('reveal: 滚走以后再点菜单「快速上手」，回到那一篇的开头；带锚点的地址回到那一节', async ({ page }) => {
  await openFromMenu(page, '学习', '快速上手')
  await expect(helpPanel(page).getByRole('heading', { level: 1, name: '上手' })).toBeVisible()
  await scroller(page).evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  await expect.poll(() => scroller(page).evaluate((node) => node.scrollTop)).toBeGreaterThan(500)
  await openFromMenu(page, '学习', '快速上手')
  await expect.poll(() => scroller(page).evaluate((node) => node.scrollTop)).toBe(0)
  await expect(page.getByRole('tab', { name: /^帮助/ })).toHaveCount(1)
})

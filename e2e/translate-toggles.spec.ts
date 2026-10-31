// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// 三个翻译开关和「Agent 回复语言」（#1506，规格 #1460）在整个应用里：设置 › 外观。
// 设置窗口自己的名字和语言按钮不随界面语言变（见 language-inspect.spec.ts），其余的字（开关名、布局按钮）随语言变。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1280, height: 800 } })

async function openAppearance(page: Page) {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.getByRole('menu', { name: '设置' }).getByRole('menuitem', { name: '外观' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  return dialog
}

const closeSettings = (page: Page) => page.keyboard.press('Escape')

test('translate-tooltips: English 下关掉「提示」，悬停提示回中文、按钮文字仍是英文；再打开又是英文', async ({
  page,
}) => {
  await openApp(page)
  let dialog = await openAppearance(page)
  await dialog.getByRole('group', { name: '界面语言' }).getByRole('button', { name: 'English' }).click()
  await closeSettings(page)

  // 布局按钮：名字（界面）和悬停提示（提示）是两条文案。
  const layout = page.getByRole('button', { name: 'Layout', exact: true })
  await expect(layout).toBeVisible()
  await expect(layout).toHaveAttribute('title', 'Layout: multi-chart arrangements')

  dialog = await openAppearance(page)
  await dialog.getByRole('switch', { name: 'Translate tooltips' }).click()
  await closeSettings(page)
  await expect(layout).toHaveAttribute('title', '布局：多图排列')
  await expect(layout).toHaveAccessibleName('Layout') // 按钮文字仍是英文

  dialog = await openAppearance(page)
  await dialog.getByRole('switch', { name: 'Translate tooltips' }).click()
  await closeSettings(page)
  await expect(layout).toHaveAttribute('title', 'Layout: multi-chart arrangements')
})

test('translate-interface: 关掉「界面」，按钮名回中文、提示仍是英文', async ({ page }) => {
  await openApp(page)
  let dialog = await openAppearance(page)
  await dialog.getByRole('group', { name: '界面语言' }).getByRole('button', { name: 'English' }).click()
  await dialog.getByRole('switch', { name: 'Translate interface' }).click()
  await closeSettings(page)
  const layout = page.getByRole('button', { name: '布局', exact: true })
  await expect(layout).toBeVisible()
  await expect(layout).toHaveAttribute('title', 'Layout: multi-chart arrangements')
  // 界面这一类关着：开关自己的名字也回了中文。
  dialog = await openAppearance(page)
  await dialog.getByRole('switch', { name: '翻译界面' }).click()
  await closeSettings(page)
  await expect(page.getByRole('button', { name: 'Layout', exact: true })).toBeVisible()
})

test('translate-new-data: 新建的工作区没改过名，切语言默认名跟着变；改过名的不变；关掉「新建数据的名字」回中文', async ({
  page,
}) => {
  await openApp(page)
  const tabs = page.getByRole('navigation', { name: '工作区' })
  // 标签是一条链接，名字里还带着快捷键（⌘2），按开头认。
  const tab = (name: string) => tabs.getByRole('link', { name: new RegExp(`^${name}(?: |$)`) })
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新标签' }).click()
  await expect(tab('工作区 2')).toBeVisible()
  await page.getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '新标签' }).click()
  await expect(tab('工作区 3')).toBeVisible()
  // 把第三个改个名：右键 › 重命名标签。
  await tab('工作区 3').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '重命名标签' }).click()
  await page.getByRole('textbox', { name: '标签名称' }).fill('我的盘')
  await page.keyboard.press('Enter')
  await expect(tab('我的盘')).toBeVisible()

  let dialog = await openAppearance(page)
  await dialog.getByRole('group', { name: '界面语言' }).getByRole('button', { name: 'English' }).click()
  await closeSettings(page)
  await expect(tab('Workspace 1')).toBeVisible()
  await expect(tab('Workspace 2')).toBeVisible()
  await expect(tab('我的盘')).toBeVisible() // 用户写的不变

  dialog = await openAppearance(page)
  await dialog.getByRole('switch', { name: 'Translate new data names' }).click()
  await closeSettings(page)
  await expect(tab('工作区 2')).toBeVisible()
  await expect(tab('Workspace 2')).toHaveCount(0)
  dialog = await openAppearance(page)
  await dialog.getByRole('switch', { name: 'Translate new data names' }).click()
  await closeSettings(page)
  await expect(tab('Workspace 2')).toBeVisible()
})

test('agent-reply-language: window.katana 读得到，跟随界面时随界面语言变，固定了就不变', async ({ page }) => {
  await openApp(page)
  const read = () =>
    page.evaluate(() => {
      const agent = (window as unknown as { katana: { connect: (id: object) => { replyLanguage: () => unknown } } })
        .katana
      return agent.connect({ kind: 'script', name: 'reply-language-test' }).replyLanguage()
    })
  expect(await read()).toEqual({ setting: 'follow', language: 'zh-CN' })

  let dialog = await openAppearance(page)
  await dialog.getByRole('group', { name: '界面语言' }).getByRole('button', { name: 'English' }).click()
  await expect.poll(read).toEqual({ setting: 'follow', language: 'en' })

  await dialog.getByRole('group', { name: 'Agent reply language' }).getByRole('button', { name: '简体中文' }).click()
  await expect.poll(read).toEqual({ setting: 'zh-CN', language: 'zh-CN' })
  await closeSettings(page)

  dialog = await openAppearance(page)
  await dialog
    .getByRole('group', { name: 'Agent reply language' })
    .getByRole('button', { name: 'Follow interface' })
    .click()
  await expect.poll(read).toEqual({ setting: 'follow', language: 'en' })
})

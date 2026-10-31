// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './journeys/app'
import { interfaceLanguageGroup } from './language-support'

// 指标、画图工具、面板、快捷键的名字（#1505，规格 #1460）：名字在文案目录里，切到 English 当场变英文名，
// 检查模式的伪语言「文案 id」下显示成显式 id（⟦study.….title⟧ 这一类）。走完整界面，断言用户看到的字：
// 指标窗的行、绘图栏的提示与菜单、「新面板」菜单、设置 › 快捷键里的行；切回中文恢复。

/** 设置 › 外观（主菜单 › 设置 › 外观），返回设置窗口。菜单和设置窗口的名字不随界面语言变，英文下也照这条路走。 */
async function openAppearance(page: Page) {
  await page.getByRole('button', { name: '打开菜单' }).click()
  await page.getByRole('menuitem', { name: '设置' }).click()
  await page.getByRole('menu', { name: '设置' }).getByRole('menuitem', { name: '外观' }).click()
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  return dialog
}

async function chooseLanguage(page: Page, button: string, inspect = false) {
  const dialog = await openAppearance(page)
  if (inspect) await dialog.getByRole('switch', { name: '检查模式' }).click()
  await interfaceLanguageGroup(dialog).getByRole('button', { name: button }).click()
  await page.keyboard.press('Escape') // 关闭按钮的名字也是文案，用 Esc 关
  await expect(dialog).toHaveCount(0)
}

/** 绘图栏「线条 · 通道」组的按钮（名字是「组名：当前工具名」）。 */
const linesGroup = (page: Page) => chart(page).getByRole('button', { name: /^线条 · 通道：/ })

async function openIndicators(page: Page) {
  await chart(page).locator('.kc-chart-plot').focus()
  await page.keyboard.press('Slash')
  const dialog = page.getByRole('dialog', { name: '指标' })
  await expect(dialog).toBeVisible()
  return dialog
}

/** 打开应用、连上模拟行情、切到 English。 */
async function startInEnglish(page: Page) {
  await openAndConnect(page)
  await chooseLanguage(page, 'English')
}

test('names-english-indicators: 指标窗里行上写英文名，中文也搜得到', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await chooseLanguage(page, 'English')
  const dialog = await openIndicators(page)
  await dialog.getByRole('textbox', { name: '搜索指标' }).fill('volume profile')
  await expect(dialog.getByRole('option', { name: /Volume profile & TPO/ }).first()).toBeVisible()
  await expect(dialog.getByRole('option', { name: /成交量分布与 TPO/ })).toHaveCount(0)
  // 中文也搜得到：英文界面里中文源文是别名，行上标「匹配 …」。
  await dialog.getByRole('textbox', { name: '搜索指标' }).fill('成交量分布')
  const hit = dialog.getByRole('option', { name: /Volume profile & TPO/ }).first()
  await expect(hit).toBeVisible()
  await expect(hit).toContainText('成交量分布与 TPO')
})

test('names-english-drawings: 绘图栏按钮的名字和展开的菜单里是英文工具名，切回中文恢复', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await expect(linesGroup(page)).toHaveAccessibleName('线条 · 通道：趋势线') // 中文下的对照
  await chooseLanguage(page, 'English')
  await expect(linesGroup(page)).toHaveAccessibleName('线条 · 通道：Trend line')
  await linesGroup(page).hover()
  await expect(page.getByRole('menuitem', { name: /^Pitchfork(\s|$)/ })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /^干草叉/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await chooseLanguage(page, '简体中文')
  await expect(linesGroup(page)).toHaveAccessibleName('线条 · 通道：趋势线')
})

test('names-english-panels: 新面板菜单里的面板名是英文', async ({ page, lane }) => {
  void lane
  await startInEnglish(page)
  await page.getByRole('button', { name: /^新建|^New/ }).click()
  await page.getByRole('menuitem', { name: /^新面板|^New panel/ }).hover()
  await expect(page.getByRole('menuitem', { name: 'Heatmap', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Depth of Market', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '热力图', exact: true })).toHaveCount(0)
})

test('names-english-hotkeys: 设置 › 快捷键页里动作名是英文', async ({ page, lane }) => {
  void lane
  await startInEnglish(page)
  await chart(page).locator('.kc-chart-plot').focus()
  await page.keyboard.press('Control+Slash')
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Go to date', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Horizontal line', { exact: true }).first()).toBeVisible()
  await expect(dialog.getByText('转到日期', { exact: true })).toHaveCount(0)
})

test('names-ids: 检查模式的「文案 id」下，名字显示成显式 id', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await chooseLanguage(page, '文案 id', true)

  await test.step('指标窗', async () => {
    const dialog = await openIndicators(page)
    await dialog.getByRole('textbox', { name: /⟦.*⟧|搜索指标/ }).fill('volume-profile-tpo')
    await expect(dialog.getByText('⟦study.volume-profile-tpo.title⟧', { exact: true }).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  await test.step('绘图栏', async () => {
    await expect(linesGroup(page)).toHaveAccessibleName(/^线条 · 通道：|^⟦.*⟧：⟦drawing\.trend-line\.title⟧$/)
    await linesGroup(page).hover()
    await expect(page.getByRole('menuitem', { name: '⟦drawing.pitchfork.title⟧' })).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await test.step('快捷键页', async () => {
    await chart(page).locator('.kc-chart-plot').focus()
    await page.keyboard.press('Control+Slash')
    const dialog = page.getByRole('dialog', { name: '设置' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('⟦hotkey.chart.goToDate.name⟧', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await chooseLanguage(page, '简体中文')
  await expect(linesGroup(page)).toHaveAccessibleName('线条 · 通道：趋势线')
})

// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import type { Page } from '@playwright/test'
import { chart, expect, openAndConnect, test } from './journeys/app'
import { closeSettings, interfaceLanguageGroup, namesOf, openSettingsPage, settingsDialog } from './language-support'

// 指标、画图工具、面板、快捷键的名字（#1505，规格 #1460）：名字在文案目录里，切到 English 当场变英文名，
// 检查模式的伪语言「文案 id」下显示成显式 id（⟦study.….title⟧ 这一类）。走完整界面，断言用户看到的字：
// 指标窗的行、绘图栏的提示与菜单、「新面板」菜单、设置 › 快捷键里的行；切回中文恢复。

// 菜单、设置窗口、指标窗的名字随界面语言变（中文、英文、检查模式的 ⟦#哈希⟧）：找它们用 namesOf，三种都认。
async function chooseLanguage(page: Page, button: string, inspect = false) {
  const dialog = await openSettingsPage(page, '外观')
  if (inspect) await dialog.getByRole('switch', { name: await namesOf('检查模式', 'Inspect mode') }).click()
  await interfaceLanguageGroup(dialog).getByRole('button', { name: button }).click()
  await closeSettings(page) // 关闭按钮的名字也是文案，用 Esc 关
  await expect(dialog).toHaveCount(0)
}

// 组按钮的名字由模板「{0}：{1}」拼（组名、当前工具名）：中文「线条 · 通道：趋势线」，英文「Lines · Channels: Trend line」，
// 检查模式下整条模板变成 `⟦#哈希⟧ ` 加两个占位符的值（src/i18n/inspect.ts 的 pseudoMessage），即「⟦#哈希⟧ ⟦drawing.group.lines.title⟧ <工具名>」。
// 哈希同 src/i18n/message-id.ts：sha256(源文 + U+001F) 的 base64url 前 6 位。
const GROUP_TEMPLATE_HASH = createHash('sha256').update('{0}：{1}\u001F').digest('base64url').slice(0, 6)

/** 绘图栏「线条 · 通道」组的按钮（名字是「组名 + 当前工具名」）。 */
const linesGroup = (page: Page) =>
  chart(page).getByRole('button', {
    name: new RegExp(
      `^(线条 · 通道：|Lines · Channels: |⟦#${GROUP_TEMPLATE_HASH}⟧ ⟦drawing\\.group\\.lines\\.title⟧ )`,
    ),
  })

async function openIndicators(page: Page) {
  await chart(page).locator('.kc-chart-plot').focus()
  await page.keyboard.press('Slash')
  const dialog = page.getByRole('dialog', { name: await namesOf('指标', 'Indicators') })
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
  const searchName = await namesOf('搜索指标', 'Search indicators')
  await dialog.getByRole('textbox', { name: searchName }).fill('volume profile')
  await expect(dialog.getByRole('option', { name: /Volume profile & TPO/ }).first()).toBeVisible()
  await expect(dialog.getByRole('option', { name: /成交量分布与 TPO/ })).toHaveCount(0)
  // 中文也搜得到：英文界面里中文源文是别名，行上标「匹配 …」。
  await dialog.getByRole('textbox', { name: searchName }).fill('成交量分布')
  const hit = dialog.getByRole('option', { name: /Volume profile & TPO/ }).first()
  await expect(hit).toBeVisible()
  await expect(hit).toContainText('成交量分布与 TPO')
})

test('names-english-drawings: 绘图栏按钮的名字和展开的菜单里是英文工具名，切回中文恢复', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await expect(linesGroup(page)).toHaveAccessibleName('线条 · 通道：趋势线') // 中文下的对照
  await chooseLanguage(page, 'English')
  await expect(linesGroup(page)).toHaveAccessibleName('Lines · Channels: Trend line')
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
  const dialog = await settingsDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Go to date', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Horizontal line', { exact: true }).first()).toBeVisible()
  await expect(dialog.getByText('转到日期', { exact: true })).toHaveCount(0)
})

test('indicators-escape: 中文界面里在搜索框按一次 Esc 就关指标窗', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  const dialog = await openIndicators(page)
  await dialog.getByRole('textbox', { name: '搜索指标' }).fill('volume-profile-tpo')
  await expect(dialog.getByRole('option').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('names-ids: 检查模式的「文案 id」下，名字显示成显式 id', async ({ page, lane }) => {
  void lane
  await openAndConnect(page)
  await chooseLanguage(page, '文案 id', true)

  await test.step('指标窗', async () => {
    const dialog = await openIndicators(page)
    await dialog
      .getByRole('textbox', { name: await namesOf('搜索指标', 'Search indicators') })
      .fill('volume-profile-tpo')
    await expect(dialog.getByText('⟦study.volume-profile-tpo.title⟧', { exact: true }).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  await test.step('绘图栏', async () => {
    await expect(linesGroup(page)).toHaveAccessibleName(/ ⟦drawing\.group\.lines\.title⟧ .+$/)
    await linesGroup(page).hover()
    await expect(page.getByRole('menuitem', { name: '⟦drawing.pitchfork.title⟧' })).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await test.step('快捷键页', async () => {
    await chart(page).locator('.kc-chart-plot').focus()
    await page.keyboard.press('Control+Slash')
    const dialog = await settingsDialog(page)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('⟦hotkey.chart.goToDate.name⟧', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
  })

  await chooseLanguage(page, '简体中文')
  await expect(linesGroup(page)).toHaveAccessibleName('线条 · 通道：趋势线')
})

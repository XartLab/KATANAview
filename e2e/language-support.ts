// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator, Page } from '@playwright/test'

// 设置 › 外观里有两组都带「English」「简体中文」按钮：界面语言和「Agent 回复语言」（#1514）。两组的名字都带 language，
// 而且检查模式下名字是 ⟦#哈希⟧，按名字找会撞或找不到。界面语言那组在页面里排在回复语言前面，取第一个带语言按钮的组，
// 中文、英文、检查模式下都是它。
export function interfaceLanguageGroup(dialog: Locator): Locator {
  return dialog
    .getByRole('group')
    .filter({ has: dialog.page().getByRole('button', { name: 'English' }) }) // has 的定位器相对组本身，不能从 dialog 起
    .first()
}

// 界面里的字随语言变：同一个名字有三种写法，三种都认。
//   - 中文：源文（zh-CN，也是界面语言为中文时显示的字）；
//   - 英文：en.po 里的译文，必须和目录一字不差（改了译文要同步这里）；
//   - 检查模式的「文案 id」：⟦#哈希⟧，哈希是 messageId(源文)：sha256(源文 + U+001F) 的 base64url 前 6 位（src/i18n/message-id.ts）。
// 只认带上下文（tooltip 等）之前的普通文案。
export async function namesOf(zh: string, en: string): Promise<RegExp> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${zh}\u001F`))
  const hash = Buffer.from(digest).toString('base64url').slice(0, 6)
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  return new RegExp(`^(?:${escape(zh)}|${escape(en)}|⟦#${hash}⟧)$`)
}

/** 设置窗口（名字是「设置」）：中文「设置」、英文「Settings」、检查模式下是 ⟦#哈希⟧。 */
export async function settingsDialog(page: Page): Promise<Locator> {
  return page.getByRole('dialog', { name: await namesOf('设置', 'Settings') })
}

const SETTINGS_PAGE_EN = { 外观: 'Appearance', 翻译: 'Translation' } as const

/** 主菜单 › 设置 › 页，返回设置窗口（已等它出现）。页名取中文（SETTINGS_PAGE_EN 里有英文），三种语言都能点。 */
export async function openSettingsPage(page: Page, pageZh: keyof typeof SETTINGS_PAGE_EN): Promise<Locator> {
  await page.getByRole('button', { name: await namesOf('打开菜单', 'Open menu') }).click()
  await page.getByRole('menuitem', { name: await namesOf('设置…', 'Settings…') }).click()
  const dialog = await settingsDialog(page)
  await dialog.waitFor({ state: 'visible' })
  await dialog.getByRole('button', { name: await namesOf(pageZh, SETTINGS_PAGE_EN[pageZh]) }).click()
  return dialog
}

/** 关设置窗口：用 Esc（关闭按钮的名字也是文案，会变成 id 或英文）。调用的一方再断言窗口已经没了。 */
export async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
}

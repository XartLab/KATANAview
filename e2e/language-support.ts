// SPDX-License-Identifier: AGPL-3.0-only
import type { Locator } from '@playwright/test'

// 设置 › 外观里有两组都带「English」「简体中文」按钮：界面语言和「Agent 回复语言」（#1514）。两组的名字都带 language，
// 而且检查模式下名字是 ⟦#哈希⟧，按名字找会撞或找不到。界面语言那组在页面里排在回复语言前面，取第一个带语言按钮的组，
// 中文、英文、检查模式下都是它。
export function interfaceLanguageGroup(dialog: Locator): Locator {
  return dialog
    .getByRole('group')
    .filter({ has: dialog.page().getByRole('button', { name: 'English' }) }) // has 的定位器相对组本身，不能从 dialog 起
    .first()
}

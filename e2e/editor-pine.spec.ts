// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 脚本编辑器（#2151 第 3 步）：Worker 里的 Pine 引擎检查脚本，诊断点一下选中出错的那段；F12 跳到定义、F2 改名（撞名的拒绝）；
// 检查过的脚本「加到图上」，同一工作区的图上画出线。看用户看到的：列表里的文字、文本框里选中的那几个字、改名后的全文、图上的线有值。

const VALID = [
  '//@version=6',
  'indicator("编辑器里写的", overlay = true)',
  'slow = ta.sma(close, 10)',
  'plot(slow, "均线")',
  '',
].join('\n')

async function openEditor(page: Page, source: string) {
  await page.setViewportSize({ width: 1000, height: 900 })
  await openPanel(page, {
    kind: 'editor',
    symbol: null,
    width: 960,
    height: 400,
    settings: { source },
    peer: { kind: 'chart', symbol: SIM1 },
  })
  return page.locator('.kc-editor')
}

/** 文本框里现在选中的字。 */
const selected = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector<HTMLTextAreaElement>('.kc-editor-area')!
    return area.value.slice(area.selectionStart, area.selectionEnd)
  })

const caretAt = (page: Page, needle: string, nth = 0, shift = 1) =>
  page.evaluate(
    ({ needle, nth, shift }) => {
      const area = document.querySelector<HTMLTextAreaElement>('.kc-editor-area')!
      let at = -1
      for (let k = 0; k <= nth; k++) at = area.value.indexOf(needle, at + 1)
      area.focus()
      area.setSelectionRange(at + shift, at + shift)
    },
    { needle, nth, shift },
  )

test('editor-pine-diagnostics：写错的脚本列出第几行与原因，点一下选中出错的那段（前面有中文也对得上）', async ({
  page,
}) => {
  const editor = await openEditor(page, '//@version=6\n// 前面有中文与表情 😀\nindicator("错")\nplot(ta.nope(close))\n')
  const item = editor.getByRole('button', { name: /第 4 行/ })
  await expect(item).toBeVisible({ timeout: 30_000 })
  await expect(item).toContainText('ta.nope')
  // 检查没过，不能加到图上。
  await expect(editor.getByRole('button', { name: '加到图上' })).toBeDisabled()
  await item.click()
  await expect.poll(() => selected(page)).toContain('ta.nope')
})

test('editor-pine-symbols：F12 跳到定义；F2 改名全文替换，撞名的拒绝', async ({ page }) => {
  const source = [
    '//@version=6',
    'indicator("符号")',
    '数值 = close * 2',
    'other = 1',
    'plot(数值 + 数值 + other)',
    '',
  ].join('\n')
  const editor = await openEditor(page, source)
  await expect(editor.getByText('没有问题')).toBeVisible({ timeout: 30_000 })
  // 光标在第二处使用上，F12 选中声明那一处（第一次出现）。
  await caretAt(page, '数值', 1)
  await page.keyboard.press('F12')
  await expect.poll(() => selected(page)).toBe('数值')
  await expect
    .poll(() => page.evaluate(() => document.querySelector<HTMLTextAreaElement>('.kc-editor-area')!.selectionStart))
    .toBe(source.indexOf('数值'))

  // 撞名：改成已有的 other，拒绝，原文不变。
  await caretAt(page, '数值', 0)
  await page.keyboard.press('F2')
  const name = editor.getByRole('textbox', { name: /改名为/ })
  await name.fill('other')
  await editor.getByRole('button', { name: '改名', exact: true }).click()
  await expect(editor.getByRole('status')).toContainText('混')
  await expect(editor.getByRole('textbox', { name: 'Pine 脚本' })).toHaveValue(source)

  // 合法的新名字：三处都换了。
  await name.fill('twice')
  await editor.getByRole('button', { name: '改名', exact: true }).click()
  await expect(editor.getByRole('textbox', { name: 'Pine 脚本' })).toHaveValue(source.replaceAll('数值', 'twice'))
})

test('editor-pine-add：检查过的脚本加到图上，图上画出线', async ({ page }) => {
  const editor = await openEditor(page, VALID)
  await expect(editor.getByText('编辑器里写的 · indicator')).toBeVisible({ timeout: 30_000 })
  await expect(editor.getByText('没有问题')).toBeVisible()
  await editor.getByRole('button', { name: '加到图上' }).click()
  await expect(editor.getByRole('status')).toHaveText('已加到图上')
  // 图例里出现这个指标，并且读到了均线的值（引擎算出来了、画上了：数字，不是占位的「—」）。
  const legend = page.locator('.kc-legend').filter({ hasText: '编辑器里写的' })
  await expect(legend).toBeVisible({ timeout: 30_000 })
  await expect(legend).toContainText(/\d+\.\d+/, { timeout: 30_000 })
})

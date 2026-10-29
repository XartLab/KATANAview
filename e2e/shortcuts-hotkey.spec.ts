// SPDX-License-Identifier: AGPL-3.0-only
import { chart, expect, openAndConnect, test } from './journeys/app'

// Ctrl+/（#698）：整个应用里直接打开「设置 › 快捷键」页，不另做列表窗；图表获得焦点时也一样，且不会弹出指标窗
// （图上的裸 `/` 才是指标窗）。走的是完整界面，断言用户看到的：对话框、停在哪一页、页里有没有「水平线」。

test('shortcuts-hotkey: Ctrl+/ 打开设置窗口停在快捷键页，里面有水平线；图表聚焦时不弹指标窗', async ({
  page,
  lane,
}) => {
  void lane
  await openAndConnect(page)
  await chart(page).locator('.kc-chart-plot').focus()
  await page.keyboard.press('Control+Slash')

  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole('navigation', { name: '设置页' }).getByRole('button', { name: '快捷键' }),
  ).toHaveAttribute('aria-current', 'true')
  // 趋势线没有默认键（Alt+T 让给了足迹 Trades），不在快捷键页里；用有键的「水平线」（Alt+H）证明列表在。
  await expect(dialog.getByText('水平线', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('dialog', { name: '指标' })).toHaveCount(0)

  // 对照：裸 `/` 仍然是图上的指标窗。
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await chart(page).locator('.kc-chart-plot').focus()
  await page.keyboard.press('Slash')
  await expect(page.getByRole('dialog', { name: '指标' })).toBeVisible()
})

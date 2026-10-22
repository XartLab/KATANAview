// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 工具条的方向键（#476 O-09，照 WAI-ARIA APG Toolbar）：整条一个 Tab 站，← → 在按钮间移动，Home / End 到头尾。
// 断言真实按键之后焦点落在哪个元素上，以及 Tab 一下是否离开工具条。

async function openChart(page: Page) {
  await page.setViewportSize({ width: 1540, height: 520 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 1500,
    height: 440,
    settings: { favoriteTimeframes: ['M5', 'H1', 'D'] },
    toolbar: true,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

const toolbar = (page: Page) => page.getByRole('toolbar', { name: '面板工具条' })

/** 工具条里当前聚焦的按钮在可聚焦按钮中的序号；焦点不在工具条里是 -1。 */
const focusedIndex = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector('[role="toolbar"][aria-label="面板工具条"]')!
    const items = [...bar.querySelectorAll<HTMLElement>('button')].filter(
      (node) => !node.matches(':disabled') && getComputedStyle(node).visibility !== 'hidden',
    )
    return items.indexOf(document.activeElement as HTMLElement)
  })

test('toolbar-roving: 整条只占一个 Tab 站，← → 移动，Home / End 到头尾，Tab 离开工具条', async ({ page }) => {
  await openChart(page)

  // 只有一个按钮可以被 Tab 到。
  const stops = await toolbar(page).evaluate(
    (bar) =>
      [...bar.querySelectorAll<HTMLElement>('button')].filter(
        (node) => !node.matches(':disabled') && getComputedStyle(node).visibility !== 'hidden' && node.tabIndex >= 0,
      ).length,
  )
  expect(stops).toBe(1)

  // 从第一个 Tab 站进入，→ 到下一个按钮。
  await toolbar(page).locator('button[tabindex="0"]').focus()
  expect(await focusedIndex(page)).toBe(0)
  await page.keyboard.press('ArrowRight')
  expect(await focusedIndex(page)).toBe(1)
  await page.keyboard.press('ArrowRight')
  expect(await focusedIndex(page)).toBe(2)
  await page.keyboard.press('ArrowLeft')
  expect(await focusedIndex(page)).toBe(1)

  // 到头不环绕。
  await page.keyboard.press('Home')
  expect(await focusedIndex(page)).toBe(0)
  await page.keyboard.press('ArrowLeft')
  expect(await focusedIndex(page)).toBe(0)
  await page.keyboard.press('End')
  const last = await focusedIndex(page)
  expect(last).toBeGreaterThan(3)
  await page.keyboard.press('ArrowRight')
  expect(await focusedIndex(page)).toBe(last)

  // 上次聚焦的按钮成为这条的 Tab 站；Tab 一下就离开工具条。
  await expect(toolbar(page).locator('button[tabindex="0"]')).toHaveCount(1)
  await page.keyboard.press('Tab')
  expect(await focusedIndex(page)).toBe(-1)
})

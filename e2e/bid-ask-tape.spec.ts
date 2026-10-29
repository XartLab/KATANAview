// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { paneHits } from './pane-pixels'
import { openPanel, setTime } from './support'

// Bid/Ask Tape：固定时刻最近的 2000 笔模拟成交按买一卖一切段。2026-10-08 03:03:01 UTC 这一刻，看得见的十几行里
// 有打在价差里的、有高于卖一和低于买一的扫穿，买、卖、价差内、价差外四种颜色都在画面里。

const AT = Date.UTC(2026, 9, 8, 3, 3, 1)

test('bid-ask-tape', async ({ page }) => {
  await openPanel(page, { kind: 'bidAskTape', time: AT, width: 640 })
  await expect(page.locator('.kc-canvas-table-status')).toContainText(' 段')
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
  await page.evaluate(() => window.panelHarness.settle())
  // 四种颜色：买（绿）、卖（红）、价差内（蓝）、高于卖一的扫穿（琥珀）。
  await expect.poll(() => paneHits(page, 'up')).toBeGreaterThan(800)
  expect(await paneHits(page, 'down')).toBeGreaterThan(300)
  expect(await paneHits(page, 'blue')).toBeGreaterThan(50)
  expect(await paneHits(page, 'amber')).toBeGreaterThan(50)
})

test('bid-ask-tape-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'bidAskTape', connect: false })
  await expect(page.getByText('没有行情')).toBeVisible()
})

test('bid-ask-tape-freeze-and-clear', async ({ page }) => {
  await openPanel(page, { kind: 'bidAskTape', time: AT, width: 640 })
  const status = page.locator('.kc-canvas-table-status')
  const canvas = page.locator('#pane canvas')
  await expect(status).toContainText(' 段')
  await page.evaluate(() => window.panelHarness.settle())
  // 冻结（右键菜单）：时间往前走五秒、成交照收，画面不动。
  await page.locator('.kc-canvas-table-rows').click({ button: 'right', position: { x: 100, y: 40 } })
  await page.getByRole('menuitemcheckbox', { name: '冻结' }).click()
  await expect(status).toContainText('已冻结')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.mouse.move(0, 0)
  await page.evaluate(() => window.panelHarness.settle())
  const rows = await status.textContent()
  const frozen = await canvas.screenshot()
  await setTime(page, AT + 5000)
  await page.waitForTimeout(500)
  expect((await canvas.screenshot()).equals(frozen)).toBe(true)
  await expect(status).toHaveText(rows!)
  // 解冻：接上这五秒里的成交。
  await page.locator('.kc-canvas-table-rows').click({ button: 'right', position: { x: 100, y: 40 } })
  await page.getByRole('menuitemcheckbox', { name: '冻结' }).click()
  await expect(status).not.toContainText('已冻结')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.evaluate(() => window.panelHarness.settle())
  expect((await canvas.screenshot()).equals(frozen)).toBe(false)
  // Ctrl+R 清空，页面不刷新。
  await page.evaluate(() => {
    ;(window as unknown as { marker: boolean }).marker = true
  })
  await page.getByRole('group', { name: /Bid\/Ask Tape/ }).focus()
  await page.keyboard.press('Control+r')
  await expect(status).toHaveText('0 段')
  expect(await page.evaluate(() => (window as unknown as { marker?: boolean }).marker)).toBe(true)
})

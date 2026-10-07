import { expect, test } from '@playwright/test'
import { expectPanel, openPanel } from './support'

// 逐笔成交带：固定时刻最近的 500 笔模拟成交，看行的画法（价格按方向上色、强度条、大单加粗、右对齐的数量与时间）。

test('tape', async ({ page }) => {
  await openPanel(page, { kind: 'smartTape' })
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒')
  await expect(page.locator('#pane .kc-panel-state')).toHaveCount(0)
  await expectPanel(page, 'tape.png')
})

test('tape-disconnected', async ({ page }) => {
  await openPanel(page, { kind: 'smartTape', connect: false })
  await expect(page.getByText('未连接')).toBeVisible()
  await expectPanel(page, 'tape-disconnected.png')
})

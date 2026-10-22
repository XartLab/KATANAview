// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { openPanel } from './support'

// 面板出错只坏它自己（#128）：测试台照应用一样把主体包在错误边界里，让主体渲染时抛错。面板显示错误与「重新加载」，
// 页面没有没接住的错误；不再抛以后点「重新加载」，面板照常出数据。

test('panel-boundary', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    Object.assign(window, { harnessCrash: true })
  })
  await openPanel(page, { kind: 'smartTape' })
  const state = page.locator('#pane .kc-panel-state')
  await expect(state).toContainText('这个面板出错了')
  await expect(state).toContainText('测试台让面板抛的错')
  expect(errors).toEqual([])
  await page.evaluate(() => {
    Object.assign(window, { harnessCrash: false })
  })
  await state.getByRole('button', { name: '重新加载' }).click()
  await expect(page.locator('.kc-canvas-table-status')).toContainText('笔/秒')
  await expect(state).toHaveCount(0)
})

test('panel-boundary-logs', async ({ page }) => {
  // 错误边界接住的错误也记进日志（#235）：来源是面板，级别是错误，带出错的信息。
  await page.addInitScript(() => {
    Object.assign(window, { harnessCrash: true })
  })
  await openPanel(page, { kind: 'smartTape' })
  await expect(page.locator('#pane .kc-panel-state')).toContainText('这个面板出错了')
  const entries = await page.evaluate(() =>
    window.panelHarness.log.entries().map((entry) => [entry.level, entry.source, entry.message]),
  )
  expect(entries).toContainEqual(['error', 'panel', '面板出错：测试台让面板抛的错'])
})

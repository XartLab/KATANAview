// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// 联动组的品种框主窗口与浮窗合起来只有一个（#2357 决定 1，#2365 审查）：最大化挡住主窗口的别的格子时，浮窗仍看得见。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const slot = (page: Page, kind: string) => page.locator(`.kc-pane-slot[data-panel-kind="${kind}"]`)

test('图表与市场深度都移到浮窗、主窗口最大化品种详情：只有图表画品种框；停靠回来照旧', async ({ page }) => {
  await openApp(page)
  const float = async (kind: string) => {
    const opened = page.waitForEvent('popup')
    // 单图时图的格头按钮在顶栏里
    const head = kind === 'chart' ? page.locator('.kc-lifted-tools') : slot(page, kind)
    await head.getByRole('button', { name: '移到浮窗', exact: true }).click()
    return opened
  }
  const chart = await float('chart')
  // 浮窗跟主窗口同一种排版模式：没有 doctype 时图例的数字和标签错位
  await expect.poll(() => chart.evaluate(() => document.compatMode)).toBe('CSS1Compat')
  // 浮出去的格子不留空位，关掉浮窗再回来（下面）
  await expect(slot(page, 'chart')).toBeHidden()
  const dom = await float('dom')
  const boxes = (target: Page | Locator) => target.locator('[data-tool="symbol"]')
  await expect(boxes(chart)).toHaveCount(1)
  await expect(boxes(dom)).toHaveCount(0)

  await slot(page, 'symbolDetails').locator('.kc-panel-header').dblclick()
  await expect(slot(page, 'symbolDetails')).toHaveClass(/is-expanded/)
  await expect(boxes(chart)).toHaveCount(1)
  await expect(boxes(dom)).toHaveCount(0)

  // 图表的浮窗关掉（停靠回被最大化挡住的主窗口）：看得见的浮窗里只剩市场深度，品种框交给它。
  await chart.close()
  await expect(boxes(dom)).toHaveCount(1)
  await dom.close()
  await slot(page, 'symbolDetails').getByRole('button', { name: '还原', exact: true }).click()
  await expect(boxes(page.locator('.kc-lifted-tools'))).toHaveCount(1)
  await expect(boxes(slot(page, 'dom'))).toHaveCount(0)
  await expect(slot(page, 'chart')).toBeVisible()
  await expect(slot(page, 'dom')).toBeVisible()
})

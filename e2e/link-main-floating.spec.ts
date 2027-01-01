// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openApp } from './enter-app'
import { APP_ORIGIN } from './local-service-support'

// 联动组的品种框主窗口与浮窗合起来只有一个（#2357 决定 1，#2365 审查）：最大化挡住主窗口的别的格子时，浮窗仍看得见。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1600, height: 900 } })

const slot = (page: Page, kind: string) => page.locator(`.kc-pane-slot[data-panel-kind="${kind}"]`)

test('图表与市场深度都移到浮窗、主窗口最大化品种详情：只有图表画品种框；停靠回来照旧', async ({ page }) => {
  await openApp(page)
  // 浮窗是页内的一扇小窗。
  const float = async (kind: string, title: string) => {
    const head = slot(page, kind)
    await head.getByRole('button', { name: '移到浮窗', exact: true }).click()
    const pane = page.getByRole('dialog', { name: title, exact: true })
    await expect(pane).toBeVisible()
    return pane
  }
  const dock = (pane: Locator) => pane.getByRole('button', { name: '停靠回工作区', exact: true }).first().click()
  const chart = await float('chart', '图表')
  // 浮出去的格子不留空位，关掉浮窗再回来（下面）
  await expect(slot(page, 'chart')).toBeHidden()
  // 页内小窗都停在右下角，会盖住市场深度的按钮：先拖到左边。
  const grip = (await chart.getByRole('button', { name: '移动浮窗' }).boundingBox())!
  await page.mouse.move(grip.x + 40, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(60, grip.y + grip.height / 2, { steps: 8 })
  await page.mouse.up()
  const dom = await float('dom', '市场深度')
  const boxes = (target: Locator) => target.locator('[data-tool="symbol"]')
  await expect(boxes(chart)).toHaveCount(1)
  await expect(boxes(dom)).toHaveCount(0)

  await slot(page, 'symbolDetails').locator('.kc-panel-header').dblclick()
  await expect(slot(page, 'symbolDetails')).toHaveClass(/is-expanded/)
  await expect(boxes(chart)).toHaveCount(1)
  await expect(boxes(dom)).toHaveCount(0)

  // 图表的浮窗关掉（停靠回被最大化挡住的主窗口）：看得见的浮窗里只剩市场深度，品种框交给它。
  await dock(chart)
  await expect(boxes(dom)).toHaveCount(1)
  await dock(dom)
  await slot(page, 'symbolDetails').getByRole('button', { name: '还原', exact: true }).click()
  await expect(boxes(slot(page, 'chart'))).toHaveCount(1)
  await expect(boxes(slot(page, 'dom'))).toHaveCount(0)
  await expect(slot(page, 'chart')).toBeVisible()
  await expect(slot(page, 'dom')).toBeVisible()
})

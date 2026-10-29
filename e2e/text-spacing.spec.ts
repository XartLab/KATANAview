// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { laneClient, type Lane } from './lanes'
import { APP_ORIGIN, SERVICE_URL } from './local-service-support'
import { FIXED_TIME } from './support'
import { findClippedText, hoverHasFullText, injectTextSpacing } from './text-spacing'
import { openApp } from './enter-app'

// 文字间距（#572，来自 #470 的 P-10，WCAG 1.4.12）：加大行高、字距、词距后，被省略号或行数截掉的文字要有全文途径（悬停提示）。
test.use({ baseURL: APP_ORIGIN, viewport: { width: 1440, height: 900 } })

const lanes = laneClient(SERVICE_URL, process.env.KATANA_TEST_ADMIN_TOKEN ?? '')
const made = new WeakMap<Page, Lane>()

test.afterEach(async ({ page }) => {
  const lane = made.get(page)
  if (lane) await lanes.remove(lane).catch(() => {})
})

const chart = (page: Page) => page.locator('.kc-panel', { has: page.locator('.kc-chart-plot') }).first()

async function openWorkspace(page: Page) {
  const lane = await lanes.create(FIXED_TIME)
  made.set(page, lane)
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      katanaDesktop: { service: () => Promise.resolve(endpoint), onServiceChanged: () => () => {} },
    })
  }, lane.endpoint)
  await page.clock.setFixedTime(FIXED_TIME)
  await openApp(page)
  await page.getByRole('button', { name: '连接模拟行情' }).click()
  await expect(chart(page).getByRole('button', { name: /^品种：/ })).toBeVisible({ timeout: 20_000 })
  // 默认工作区（账户首屏，#492）里自选是图表后面的页签，不在首屏：这里等账户和运行中心画上。
  await expect(page.getByRole('region', { name: /^账户/ })).toBeVisible()
  await expect(page.getByRole('region', { name: /^运行中心/ })).toBeVisible()
}

/** 注入间距后，逐个悬停被截断的元素；返回仍没有全文途径的那些。 */
async function missingFullText(page: Page, root: string) {
  await injectTextSpacing(page)
  const missing: string[] = []
  for (const item of await findClippedText(page, root)) {
    if (!(await hoverHasFullText(page, item))) missing.push(`${item.tag}.${item.className}「${item.text}」`)
  }
  return missing
}

const scenes: [string, string, (page: Page) => Promise<void>][] = [
  ['默认工作区', 'body', async () => {}],
  [
    '主菜单',
    '[role="menu"]',
    async (page) => {
      await page.getByRole('button', { name: '打开菜单' }).click()
      await expect(page.getByRole('menu', { name: '打开菜单' })).toBeVisible()
    },
  ],
  [
    '连接窗口',
    '[role="dialog"]',
    async (page) => {
      await page.getByRole('button', { name: '打开菜单' }).click()
      await page.getByRole('menuitem', { name: '连接', exact: true }).click()
      await expect(page.getByRole('dialog').getByRole('listitem').first()).toBeVisible()
    },
  ],
  [
    '设置窗口',
    '[role="dialog"]',
    async (page) => {
      await page.getByRole('button', { name: '打开菜单' }).click()
      await page.getByRole('menuitem', { name: /^设置/ }).click()
      await page.getByRole('menu', { name: '设置' }).getByRole('menuitem').first().click()
      await expect(page.getByRole('dialog')).toBeVisible()
    },
  ],
  [
    '品种选择器',
    '[role="dialog"]',
    async (page) => {
      await chart(page)
        .getByRole('button', { name: /^品种：/ })
        .click()
      await expect(page.getByRole('dialog', { name: /品种/ })).toBeVisible()
      await expect(page.getByRole('grid', { name: '资产' }).getByRole('row').first()).toBeVisible()
    },
  ],
]

for (const [name, root, open] of scenes) {
  test(`text-spacing: ${name}，加大文字间距后被截断的文字都有全文途径`, async ({ page }) => {
    await openWorkspace(page)
    await open(page)
    expect(await missingFullText(page, root)).toEqual([])
  })
}

// 工具条的品种块高度固定时，行高加大后第二行（交易所名）被压扁剪掉：块要随内容长高，两行字都完整露出。
test('text-spacing: 工具条品种块的交易所名与代码两行都完整，没有被压扁剪掉', async ({ page }) => {
  await openWorkspace(page)
  await injectTextSpacing(page)
  const block = chart(page).getByRole('button', { name: /^品种：/ })
  for (const part of ['.kc-symbol-block-venue', '.kc-symbol-block-code']) {
    const el = block.locator(part)
    await expect(el).toBeVisible()
    expect(await el.evaluate((node) => node.scrollHeight <= node.clientHeight + 1), part).toBe(true)
  }
  const [outer, venue, code] = await Promise.all([
    block.boundingBox(),
    block.locator('.kc-symbol-block-venue').boundingBox(),
    block.locator('.kc-symbol-block-code').boundingBox(),
  ])
  expect(venue!.y).toBeGreaterThanOrEqual(outer!.y)
  expect(code!.y + code!.height).toBeLessThanOrEqual(outer!.y + outer!.height + 1)
})

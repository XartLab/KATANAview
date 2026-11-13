// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 绘图栏里有子菜单的组（#352 第 13 条）：平时右下角只有一个小三角；鼠标移到这一格上，按钮右边淡入一个展开箭头，点它直接展开子菜单。
// 断言用户看到的：算出来的透明度、非零的尺寸、那个点上真正接事件的是不是它（没被别的盖住）、真点之后菜单出现。没有截图对比。

async function openChart(page: Page) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 560, height: 300, settings: { timeframe: 'M1' } })
  await page.waitForFunction(() => (window.panelHarness.chart('harness')?.mainSeries().bars().length ?? 0) > 40, null, {
    timeout: 20_000,
  })
}

const GROUP = '线条 · 通道'
const group = (page: Page) => page.locator('.kc-rail-group', { has: page.locator(`button[aria-label^="${GROUP}"]`) })

test('鼠标移到有子菜单的组上，右边出现展开箭头；点它展开菜单（不靠悬停等候）', async ({ page }) => {
  await openChart(page)
  const rail = group(page)
  const expand = rail.getByRole('button', { name: `展开${GROUP}` })

  // 平时：小三角在，展开箭头看不见、也不接事件。
  await page.mouse.move(400, 200)
  await expect(rail.locator('.kc-rail-corner')).toHaveCount(1)
  await expect(expand).toHaveCSS('opacity', '0')
  await expect(expand).toHaveCSS('pointer-events', 'none')

  // 指针直接落到按钮右缘（展开箭头的位置、按钮本身之外）：箭头淡入，有大小，那个点上接事件的就是它。
  const box = (await expand.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(12)
  expect(box.height).toBeGreaterThanOrEqual(28)
  const point = { x: box.x + box.width - 2, y: box.y + box.height / 2 }
  await page.mouse.move(point.x, point.y)
  await expect(expand).toHaveCSS('opacity', '1')
  const hit = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('.kc-rail-expand')?.getAttribute('aria-label') ?? null,
    point,
  )
  expect(hit).toBe(`展开${GROUP}`)
  // 指针没在按钮上，悬停展开不会触发：等过了悬停的延迟，菜单还没开。
  // browser-practice-allow fixed-wait: 证明过了悬停展开的延迟菜单仍没开（负向断言；延迟是组件里的定时器），没有「没发生」的状态可等
  await page.waitForTimeout(500)
  await expect(page.getByRole('menu', { name: GROUP })).toHaveCount(0)

  // 点箭头：菜单开出来，有这一组的工具。
  await page.mouse.click(point.x, point.y)
  const menu = page.getByRole('menu', { name: GROUP })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /趋势线/ })).toBeVisible()
  await expect(expand).toHaveAttribute('aria-expanded', 'true')

  // 指针走开、菜单关掉、焦点也离开后箭头收回去（Esc 关菜单会把焦点还给按钮，键盘焦点在时箭头留着，下一条用例测这个）。
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await page.mouse.move(400, 200)
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await expect(expand).toHaveCSS('opacity', '0')
})

test('键盘焦点（Tab 到的、:focus-visible）在组按钮上时展开箭头也在（点它也能开菜单）；没有子菜单的按钮没有箭头', async ({
  page,
}) => {
  await openChart(page)
  const rail = group(page)
  const expand = rail.getByRole('button', { name: `展开${GROUP}` })
  await page.mouse.move(400, 200)
  await expect(expand).toHaveCSS('opacity', '0')
  // 用键盘走到它（先聚焦再 Shift+Tab / Tab 走一遍，焦点就是键盘引起的）。
  await rail.locator(`button[aria-label^="${GROUP}"]`).focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(rail.locator(`button[aria-label^="${GROUP}"]`)).toBeFocused()
  await expect(expand).toHaveCSS('opacity', '1')
  await expand.click()
  await expect(page.getByRole('menu', { name: GROUP })).toBeVisible()
  // 绘图栏上不带子菜单的按钮（锁定、保持绘图……）不在组容器里，也没有展开箭头。
  await expect(page.locator('.kc-drawing-rail > .kc-rail-tool[aria-label="锁定全部绘图"]')).toHaveCount(1)
  // 有小三角（有子菜单）的才有展开箭头，一一对应。
  await expect(page.locator('.kc-rail-expand')).toHaveCount(await page.locator('.kc-rail-corner').count())
})

// 每个工具一个自己的图标（#721）：浮层里趋势线和水平线的图标画的不一样；选了水平线，组按钮的图标换成水平线的。
test('浮层里每个工具有自己的图标，组按钮显示当前选中工具的图标', async ({ page }) => {
  await openChart(page)
  const rail = group(page)
  const button = rail.locator(`button[aria-label^="${GROUP}"]`)
  const shape = (scope: ReturnType<Page['locator']>) =>
    scope
      .locator('svg')
      .first()
      .evaluate((svg) => svg.innerHTML)
  const before = await shape(button)

  // 照上一条用例用键盘走到组按钮再点展开箭头：不经过按钮本身，悬停展开不插手。
  await page.mouse.move(400, 200)
  await button.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await rail.getByRole('button', { name: `展开${GROUP}` }).click()
  const menu = page.getByRole('menu', { name: GROUP })
  await expect(menu).toBeVisible()
  const trend = menu.getByRole('menuitem', { name: /^趋势线/ })
  const horizontal = menu.getByRole('menuitem', { name: /^水平线/ })
  const trendShape = await shape(trend)
  const horizontalShape = await shape(horizontal)
  // 图标真画出来了（有大小），两行画的不一样。
  expect((await horizontal.locator('svg').boundingBox())!.width).toBeGreaterThan(0)
  expect(horizontalShape).not.toBe(trendShape)
  // 组按钮平时是这一组第一个工具（趋势线）的图标。
  expect(before).toBe(trendShape)

  await horizontal.click()
  await expect(menu).toHaveCount(0)
  await expect(button).toHaveAttribute('aria-label', `${GROUP}：水平线`)
  expect(await shape(button)).toBe(horizontalShape)
  expect(await shape(button)).not.toBe(before)
})

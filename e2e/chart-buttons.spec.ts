// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openPanel } from './support'

// 图上的按钮（#210）在图表面板里：设置映射成显示方式，点按钮改的折叠 / 最大化 / 先后经 panelAction 存进图层与设置，
// 存着的再整份放回图上。不含截图：断言透明度、引擎的窗格、发出的动作与图例的位置。测试台默认不挂按钮，各用例自己打开。

const NAV = '[aria-label="图表导航"]'
const pane = (id: string) => `[data-pane="${id}"]`
const SUBS = [
  { id: 'l1', ref: 'rsi', hidden: false },
  { id: 'l2', ref: 'macd', hidden: false },
]

async function openButtons(page: Page, settings: Record<string, unknown> = {}, layers: object[] = SUBS) {
  await openPanel(page, {
    kind: 'chart',
    width: 640,
    height: 340,
    layers: layers as Parameters<typeof openPanel>[1]['layers'],
    settings: { navButtons: 'always', paneButtons: 'always', ...settings },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

const panes = (page: Page) =>
  page.evaluate(() =>
    window.panelHarness
      .chart()!
      .panes()
      .map((item) => ({ ...item })),
  )
const actions = (page: Page) => page.evaluate(() => window.panelHarness.actions)
/** 副图图例（贴在每个副图左上角）的位置，按名字找。 */
const legendOf = (page: Page, name: string) => page.locator('.kc-legend.is-pane').filter({ hasText: name })

test('设置里的显示方式映射到图上：总是 / 隐藏 / 悬停', async ({ page }) => {
  await openButtons(page)
  await expect(page.locator(NAV)).toHaveCSS('opacity', '1')
  await expect(page.locator(pane('l1'))).toHaveCSS('opacity', '1')
  await expect(page.locator(pane('l2'))).toHaveCSS('opacity', '1')
  await page.evaluate(() => window.panelHarness.settings({ navButtons: 'hidden', paneButtons: 'hidden' }))
  await expect(page.locator(NAV)).toHaveCount(0)
  await expect(page.locator('[data-pane]')).toHaveCount(0)
  // 悬停：按钮在 DOM 里但看不见；指针进了图才出现，只出现所在那一格的窗格按钮。
  await page.evaluate(() => window.panelHarness.settings({ navButtons: 'hover', paneButtons: 'hover' }))
  await page.mouse.move(665, 350)
  await expect(page.locator(NAV)).toHaveCount(1)
  await expect(page.locator(NAV)).toHaveCSS('opacity', '0')
  const list = await panes(page)
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.move(box.x + 200, box.y + list[2].top + list[2].height / 2)
  await expect(page.locator(NAV)).toHaveCSS('opacity', '1')
  await expect(page.locator(pane('l2'))).toHaveCSS('opacity', '1')
  await expect(page.locator(pane('l1'))).toHaveCSS('opacity', '0')
})

test('悬停方式下键盘焦点落在图上（Tab 到图表区）导航按钮也显示，焦点走开后收起', async ({ page }) => {
  await openButtons(page, { navButtons: 'hover', paneButtons: 'hover' }, [])
  await page.mouse.move(665, 350)
  await expect(page.locator(NAV)).toHaveCSS('opacity', '0')
  const plot = page.locator('.kc-chart-plot')
  // 左边的绘图工具条在 Tab 顺序里排在图前面：先聚焦图再 Shift+Tab / Tab 走一遍，焦点就是键盘引起的。
  await plot.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(plot).toBeFocused()
  await expect(page.locator(NAV)).toHaveCSS('opacity', '1')
  await plot.evaluate((element) => (element as HTMLElement).blur())
  await expect(page.locator(NAV)).toHaveCSS('opacity', '0')
})

test('点折叠：图上收成细条、图例留在细条里，存成图层的 collapsed；点展开存回去；放回图上不把它弹回去', async ({
  page,
}) => {
  await openButtons(page)
  const before = await panes(page)
  await page.locator(pane('l1')).getByRole('button', { name: '折叠窗格' }).click()
  await expect.poll(async () => (await panes(page))[1].collapsed).toBe(true)
  expect(await actions(page)).toEqual([{ type: 'layer', id: 'l1', collapsed: true }])
  // 存下来的整份放回图上（setPaneLayout）之后还是折叠的，不是被空布局冲掉。
  // browser-practice-allow fixed-wait: 证明整份布局放回图上之后折叠没有被冲掉（负向断言，放回是异步 effect），没有「没发生」的状态可等
  await page.waitForTimeout(300)
  const folded = await panes(page)
  expect(folded[1].collapsed).toBe(true)
  expect(folded[1].height).toBe(28)
  expect(folded[0].height).toBeGreaterThan(before[0].height)
  const chart = (await page.locator('.kc-live-chart').boundingBox())!
  const legend = (await legendOf(page, 'RSI').boundingBox())!
  expect(legend.y).toBeGreaterThanOrEqual(chart.y + folded[1].top)
  expect(legend.y + legend.height).toBeLessThanOrEqual(chart.y + folded[1].top + 28)
  await page.locator(pane('l1')).getByRole('button', { name: '展开窗格' }).click()
  await expect.poll(async () => (await panes(page))[1].collapsed).toBe(false)
  expect((await actions(page)).at(-1)).toEqual({ type: 'layer', id: 'l1', collapsed: false })
  expect((await panes(page)).map((item) => item.height)).toEqual(before.map((item) => item.height))
})

test('存着的折叠与最大化挂上就生效；还原只清最大化，各格自己的折叠还在', async ({ page }) => {
  await openButtons(page, { maximizedPane: 'l2' }, [{ ...SUBS[0], collapsed: true }, SUBS[1]])
  expect((await panes(page)).map((item) => item.collapsed)).toEqual([true, true, false])
  expect((await panes(page))[2].maximized).toBe(true)
  await page.locator(pane('l2')).getByRole('button', { name: '还原窗格' }).click()
  await expect.poll(async () => (await panes(page)).map((item) => item.collapsed)).toEqual([false, true, false])
  expect(await actions(page)).toEqual([{ type: 'set', key: 'maximizedPane', value: '' }])
  await page.locator(pane('l2')).getByRole('button', { name: '最大化窗格' }).click()
  await expect.poll(async () => (await panes(page)).map((item) => item.collapsed)).toEqual([true, true, false])
  expect((await actions(page)).at(-1)).toEqual({ type: 'set', key: 'maximizedPane', value: 'l2' })
})

test('上移：存成图层先后，图上与图例的先后一致，放回图上不弹回去', async ({ page }) => {
  await openButtons(page)
  await page.locator(pane('l2')).getByRole('button', { name: '上移窗格' }).click()
  await expect.poll(async () => (await panes(page)).map((item) => item.id)).toEqual(['main', 'l2', 'l1'])
  expect(await actions(page)).toEqual([{ type: 'moveLayer', id: 'l2', to: 0 }])
  // browser-practice-allow fixed-wait: 证明放回图上之后先后没有弹回去（负向断言，放回是异步 effect），没有「没发生」的状态可等
  await page.waitForTimeout(300)
  expect((await panes(page)).map((item) => item.id)).toEqual(['main', 'l2', 'l1'])
  const macd = (await legendOf(page, 'MACD').boundingBox())!
  const rsi = (await legendOf(page, 'RSI').boundingBox())!
  expect(macd.y).toBeLessThan(rsi.y)
  // 按钮跟着格走：现在 l2 在第一格、不能再上移。
  await expect(page.locator(pane('l2')).getByRole('button', { name: '上移窗格' })).toBeDisabled()
  // 先后真存下来了：隐藏全部指标再显示，副图从存着的图层顺序重新建出来，还是 l2 在前。
  await page.evaluate(() => window.panelHarness.settings({ hideIndicators: true }))
  await expect.poll(async () => (await panes(page)).map((item) => item.id)).toEqual(['main'])
  await page.evaluate(() => window.panelHarness.settings({ hideIndicators: false }))
  await expect.poll(async () => (await panes(page)).map((item) => item.id)).toEqual(['main', 'l2', 'l1'])
})

test('别的格最大化时主图收成细条，主图例只留品种行', async ({ page }) => {
  const layers = [{ id: 'l0', ref: 'ema', hidden: false }, ...SUBS]
  await openButtons(page, {}, layers)
  const main = page.locator('.kc-legend:not(.is-pane)')
  expect(await main.locator('.kc-legend-row').count()).toBeGreaterThan(1)
  await page.locator(pane('l2')).getByRole('button', { name: '最大化窗格' }).click()
  await expect.poll(async () => (await panes(page))[0].collapsed).toBe(true)
  await expect(main.locator('.kc-legend-row')).toHaveCount(1)
  const strip = (await panes(page))[0]
  const chart = (await page.locator('.kc-live-chart').boundingBox())!
  const legend = (await main.boundingBox())!
  expect(legend.y + legend.height).toBeLessThanOrEqual(chart.y + strip.top + strip.height)
  await page.locator(pane('l2')).getByRole('button', { name: '还原窗格' }).click()
  await expect.poll(async () => main.locator('.kc-legend-row').count()).toBeGreaterThan(1)
})

test('按钮的名字跟界面语言：中文下是「图表导航」「折叠窗格」，切到英文当场变 Chart navigation、Collapse pane，不重建图', async ({
  page,
}) => {
  await openButtons(page)
  const collapse = page.locator(pane('l1')).getByRole('button', { name: '折叠窗格' })
  await expect(collapse).toHaveCount(1)
  await expect(page.getByRole('toolbar', { name: '图表导航' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: '放大' })).toHaveAttribute('title', '放大')
  await page.evaluate(() => Object.assign(window, { keptChart: window.panelHarness.chart() }))
  const range = () => page.evaluate(() => window.panelHarness.chart()!.visibleLogicalRange())
  const before = await range()
  expect(before).not.toBeNull()
  await page.evaluate(() => window.panelHarness.setLanguage('en'))
  await expect(page.locator(pane('l1')).getByRole('button', { name: 'Collapse pane' })).toHaveCount(1)
  await expect(page.getByRole('toolbar', { name: 'Chart navigation' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveAttribute('title', 'Zoom in')
  await expect(page.getByRole('button', { name: '折叠窗格' })).toHaveCount(0)
  expect(
    await page.evaluate(() => window.panelHarness.chart() === (window as never as { keptChart: unknown }).keptChart),
  ).toBe(true)
  await page.evaluate(() => window.panelHarness.setLanguage('zh-CN'))
  await expect(page.locator(pane('l1')).getByRole('button', { name: '折叠窗格' })).toHaveCount(1)
  // 切语言不能动用户的视口：可见范围前后一模一样。
  expect(await range()).toEqual(before)
})

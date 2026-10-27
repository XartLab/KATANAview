// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图表顶部工具条（#352）：收起的「»」与面板的「⋮」分开、成交量轨迹设置只在 Footprint 图型出现、周期下拉不重复写周期、
// 头上的最新价就是图上最后一根的收盘。测试台挂上工具条，模拟行情；断言的都是用户看到的：按钮、菜单项、字、真实的点击与右键。

async function openChart(page: Page, settings: Record<string, unknown> = {}, width = 1500) {
  await page.setViewportSize({ width: width + 40, height: 520 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width,
    height: 440,
    settings: { favoriteTimeframes: ['M5', 'H1', 'D'], ...settings },
    toolbar: true,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
}

const toolbar = (page: Page) => page.getByRole('toolbar', { name: '面板工具条' })
const chevron = (page: Page) => toolbar(page).getByRole('button', { name: '更多工具', exact: true })
const panelMenu = (page: Page) => toolbar(page).getByRole('button', { name: '面板菜单', exact: true })

test('toolbar-chevron: 放得下时没有「»」，只有最右的面板 ⋮；窄到放不下才出现「»」，两个按钮长得不一样', async ({
  page,
}) => {
  await openChart(page)
  await expect(chevron(page)).toHaveCount(0)
  await expect(panelMenu(page)).toBeVisible()
  await expect(panelMenu(page)).toHaveText('⋮')

  await openChart(page, {}, 420)
  await expect(chevron(page)).toBeVisible()
  // 「»」是图标不是 ⋮，两个按钮看上去不一样。
  await expect(chevron(page)).not.toHaveText('⋮')
  await expect(chevron(page).locator('svg')).toBeVisible()
  await expect(panelMenu(page)).toHaveText('⋮')
})

test('toolbar-panel-menu: 面板 ⋮ 里是设置与自定义工具条；「»」里只有收起的工具，没有自定义工具条', async ({ page }) => {
  await openChart(page, {}, 420)
  await panelMenu(page).click()
  await expect(page.getByRole('menuitem', { name: '设置…' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '自定义工具条…' })).toBeVisible()
  await page.keyboard.press('Escape')

  await chevron(page).click()
  await expect(page.getByRole('menu', { name: '更多工具' }).getByRole('menuitem').first()).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '自定义工具条…' })).toHaveCount(0)
})

test('toolbar-context-menu: 在工具条上右键打开「自定义工具条…」', async ({ page }) => {
  await openChart(page)
  await toolbar(page).click({ button: 'right', position: { x: 4, y: 4 } })
  await expect(
    page.getByRole('menu', { name: '工具条菜单' }).getByRole('menuitem', { name: '自定义工具条…' }),
  ).toBeVisible()
})

test('toolbar-footprint-tool: 成交量轨迹设置只在图型是 Footprint 时出现，工具条与「»」里都一样', async ({ page }) => {
  await openChart(page, {}, 420)
  await expect(toolbar(page).getByRole('button', { name: '成交量轨迹设置' })).toHaveCount(0)
  await chevron(page).click()
  await expect(page.getByRole('menuitem', { name: '成交量轨迹设置' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await openChart(page, { chartType: 'footprint' })
  await expect(toolbar(page).getByRole('button', { name: '成交量轨迹设置' })).toBeVisible()
})

test('toolbar-interval: 当前周期在收藏里时下拉只画 ▾，不在收藏里才写周期名；名字照 TradingView 写 5m', async ({
  page,
}) => {
  await openChart(page)
  const dropdown = page.getByRole('button', { name: /^时间框架：/ })
  await expect(dropdown).toHaveAttribute('aria-label', '时间框架：5m')
  await expect(dropdown).toHaveText('▾')
  await expect(page.getByRole('group', { name: '收藏的时间框架' }).getByRole('button')).toHaveText(['5m', '1h', 'D'])

  await openChart(page, { timeframe: 'M7' })
  await expect(page.getByRole('button', { name: /^时间框架：/ })).toHaveText('7m▾')
})

test('toolbar-price: 头上的最新价就是图上最后一根的收盘（跟价格轴、图例同一个数）', async ({ page }) => {
  await openChart(page)
  const last = page.locator('.kc-quote-last')
  await expect(last).toBeVisible()
  const close = await page.evaluate(() => {
    const bars = window.panelHarness.chart()!.mainSeries().bars()
    return bars[bars.length - 1].close
  })
  const text = (await last.textContent()) ?? ''
  expect(Number(text.replaceAll(',', ''))).toBeCloseTo(close, 6)
})

test('toolbar-volume24h: 工具条上的 24H 成交量等于图上最近 24 小时的柱的成交量之和', async ({ page }) => {
  await openChart(page)
  const block = page.locator('.kc-stat').filter({ hasText: /成交量/ })
  await expect(block).toBeVisible()
  // 在页面里按柱自己加一遍：最后一根结束往前 24 小时，开盘落在里面的柱。
  const sum = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const step = chart.options().intervalMs!
    const start = bars[bars.length - 1].time + step - 86_400_000
    return bars.filter((bar) => bar.time >= start).reduce((total, bar) => total + bar.volume, 0)
  })
  expect(sum).toBeGreaterThan(0)
  const text = (await block.locator('.kc-stat-value').textContent()) ?? ''
  const unit = { K: 1e3, M: 1e6, B: 1e9 }[text.slice(-1) as 'K' | 'M' | 'B'] ?? 1
  // 读数缩写到一位小数，所以按缩写的精度比。
  expect(Math.abs(parseFloat(text) * unit - sum)).toBeLessThanOrEqual(unit * 0.05 + 1e-6)
  const label = (await block.locator('.kc-stat-label').textContent()) ?? ''
  expect(label).toMatch(/成交量$/)
})

test('toolbar-single-overflow: 任何宽度下「»」最多一个；左右两组收起的工具在同一个菜单里，按工具条顺序排', async ({
  page,
}) => {
  // 七个宽度各开一次面板，每次都要等行情到图上：默认的 30 秒不够，不是哪一步卡住。
  test.setTimeout(90_000)
  const anyMore = toolbar(page).getByRole('button', { name: /^更多/ })
  let sawBothSides = false
  for (const width of [300, 420, 600, 800, 1000, 1200, 1500]) {
    await openChart(page, {}, width)
    expect(await anyMore.count(), `宽 ${width}：「更多…」按钮的个数`).toBeLessThanOrEqual(1)
    await expect(toolbar(page).getByRole('button', { name: '更多视图工具' })).toHaveCount(0)
    if ((await chevron(page).count()) === 0) continue
    // 「»」在右组最前面、⋮ 的左边。
    const [more, panel] = await Promise.all([chevron(page).boundingBox(), panelMenu(page).boundingBox()])
    expect(more!.x + more!.width, `宽 ${width}：» 在 ⋮ 的左边`).toBeLessThanOrEqual(panel!.x + 1)
    await chevron(page).click()
    // evaluateAll 不等待：菜单项画出来之前读会读到空表
    // 开关类工具（盘口交易…）在菜单里是 menuitemcheckbox，跟普通项一起数
    const items = page.getByRole('menu', { name: '更多工具' }).locator('[role="menuitem"], [role="menuitemcheckbox"]')
    await expect(items.first()).toBeVisible()
    const names = await items.evaluateAll((items) => items.map((item) => item.textContent ?? ''))
    const left = names.findIndex((name) => name.startsWith('图表模板') || name.startsWith('盘口交易'))
    const right = names.findIndex((name) => name.startsWith('链接价格轴') || name.startsWith('截图'))
    if (left >= 0 && right >= 0) {
      sawBothSides = true
      expect(left, `宽 ${width}：左组的工具排在右组前面`).toBeLessThan(right)
      // 组之间一条分隔线（左组「交易 / 视图」与右组「比例 / 截图」不是同一组）。
      expect(await page.getByRole('menu', { name: '更多工具' }).getByRole('separator').count()).toBeGreaterThan(0)
    }
    await page.keyboard.press('Escape')
  }
  expect(sawBothSides, '总有一个宽度左右两组都有工具收进这一个菜单').toBe(true)
})

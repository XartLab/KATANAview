// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { change, count, frames, near, scan } from './chart-pixels'
import { SIM1, openPanel } from './support'

// 时间轴右键菜单（#294）：照 TradingView，时间轴上右键有自己的菜单——重置时间坐标、时区 ▸、交易日间隔（勾选）、更多设置…
// （出处：#294 那条实测评论，2026-10-15）。断言用户看到的：真实右键点开的菜单里每一行的字与勾、点了以后图上的竖线真的出现 / 消失、
// 时区真的换了、设置栏真的打开并落在「坐标轴」页的时间轴一组、图里与价格轴上右键仍是原来的菜单。
// 一天按 UTC 0 点切（页面时区也是 UTC）；模拟行情，时间固定在 2026-10-08 03:00 UTC。

/** 时段分隔线的颜色压在背景上的样子：主题蓝 #4fa3ff 压 50% 在 #141311 上（同 chart-settings-parity.spec.ts）。 */
const BREAK = near('#335b88')

async function openChart(page: Page, settings: Record<string, unknown> = {}, displayZone?: string) {
  await openPanel(page, {
    displayZone,
    kind: 'chart',
    symbol: SIM1,
    settings: { timeframe: 'M5', ...settings },
    layers: [{ id: 'rsi', ref: 'rsi', hidden: false }],
    width: 900,
    height: 500,
    settingsWindow: true,
  })
  await page.setViewportSize({ width: 1300, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 30, undefined, {
    timeout: 20_000,
  })
  await frames(page)
}

const timeMenu = (page: Page) => page.getByRole('menu', { name: '时间轴菜单' })
const priceMenu = (page: Page) => page.getByRole('menu', { name: '价格轴菜单' })
const chartMenu = (page: Page) => page.getByRole('menu', { name: '图表菜单' })
const entry = (page: Page, name: string | RegExp) =>
  timeMenu(page).getByRole('menuitem', { name }).or(timeMenu(page).getByRole('menuitemcheckbox', { name }))

/** 图表引擎的外框与绘图区右缘（页面坐标）：时间轴是最下面那一行，价格轴在右边。 */
const geometry = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const box = chart.element.getBoundingClientRect()
    return { left: box.left, top: box.top, width: box.width, height: box.height, plotRight: chart.panes()[0].left }
  })

/** 在时间轴（图最下面那一行，绘图区中间）上右键。 */
async function openTimeMenu(page: Page) {
  const box = await geometry(page)
  await page.mouse.click(box.left + 300, box.top + box.height - 8, { button: 'right' })
  await expect(timeMenu(page)).toBeVisible()
}

const outline = (page: Page) =>
  timeMenu(page).evaluate((element) =>
    [...element.children].map((child) =>
      child.classList.contains('k-pop-sep') ? '——' : (child.querySelector('.k-pop-label')?.textContent ?? '').trim(),
    ),
  )

const lastSets = (page: Page, key: string) =>
  page.evaluate(
    (want) => window.panelHarness.actions.flatMap((a) => (a.type === 'set' && a.key === want ? [a.value] : [])),
    key,
  )

test('chart-time-axis-menu: 时间轴上右键出时间轴菜单，四项与顺序照 TradingView', async ({ page }) => {
  await openChart(page)
  await openTimeMenu(page)
  expect(await outline(page)).toEqual(['重置时间坐标', '时区', '交易日间隔', '更多设置…'])
  await expect(entry(page, /^重置时间坐标/)).toContainText('Q')
  await expect(entry(page, '交易日间隔')).toHaveAttribute('aria-checked', 'false')
  await expect(chartMenu(page)).toHaveCount(0)
  await expect(priceMenu(page)).toHaveCount(0)
})

test('chart-time-axis-menu: 交易日间隔——点了图上出现时段分隔线（主图和副图），勾上；再点消失', async ({ page }) => {
  await openChart(page)
  const panes = await page.evaluate(() => window.panelHarness.chart()!.panes())
  const mainBox = { x0: 0, y0: panes[0].top, x1: 700, y1: panes[0].top + panes[0].height }
  expect(await count(page, 0, null, BREAK)).toBe(0)
  await openTimeMenu(page)
  await entry(page, '交易日间隔').click()
  await expect.poll(async () => (await scan(page, 0, mainBox, BREAK)).hits).toBeGreaterThan(panes[0].height / 6)
  expect(await lastSets(page, 'sessionBreaks')).toEqual([true])
  // 再右键：勾着；点掉，竖线没了。
  await openTimeMenu(page)
  await expect(entry(page, '交易日间隔')).toHaveAttribute('aria-checked', 'true')
  await entry(page, '交易日间隔').click()
  await expect.poll(() => count(page, 0, null, BREAK)).toBe(0)
  expect(await lastSets(page, 'sessionBreaks')).toEqual([true, false])
})

test('chart-time-axis-menu: 时区 ▸ 跟随全局、交易所、UTC、本地，勾当前那个；选了设置与时间轴的时区真的换了', async ({
  page,
}) => {
  // 测试台把全局显示时区固定在 Asia/Shanghai，图表设置默认「跟随全局」
  await openChart(page, {}, 'Asia/Shanghai')
  const zone = () => page.evaluate(() => window.panelHarness.chart()!.options().timeZone)
  expect(await zone()).toBe('Asia/Shanghai')
  await openTimeMenu(page)
  await entry(page, '时区').hover()
  const sub = (name: string) =>
    page.getByRole('menu', { name: '时区' }).getByRole('menuitemcheckbox', { name: new RegExp(`^(✓)?${name}`) })
  const menuitems = page.getByRole('menu', { name: '时区' }).getByRole('menuitemcheckbox')
  // 「跟随全局」「交易所」后面的灰字写出现在解析成哪个时区（全局是上海；模拟市场的交易所是 UTC）
  await expect(menuitems).toHaveText([/^(✓)?跟随全局上海 UTC\+8$/, /^(✓)?交易所UTC$/, /^(✓)?UTC$/, /^(✓)?本地$/])
  await expect(sub('跟随全局')).toHaveAttribute('aria-checked', 'true')
  await expect(sub('UTC')).toHaveAttribute('aria-checked', 'false')
  await sub('UTC').click()
  await expect.poll(zone).toBe('utc')
  expect(await lastSets(page, 'timezone')).toEqual(['utc'])
  // 再开：勾在 UTC 上；选「交易所」（模拟市场是 UTC），再选「跟随全局」回到全局的时区。
  await openTimeMenu(page)
  await entry(page, '时区').hover()
  await expect(sub('UTC')).toHaveAttribute('aria-checked', 'true')
  await sub('交易所').click()
  await expect.poll(zone).toBe('utc')
  await openTimeMenu(page)
  await entry(page, '时区').hover()
  await sub('跟随全局').click()
  await expect.poll(zone).toBe('Asia/Shanghai')
  expect(await lastSets(page, 'timezone')).toEqual(['utc', 'exchange', 'global'])
})

test('chart-time-axis-menu: 重置时间坐标——只复位间距与右侧留白，价格轴不回自动；Ctrl+Alt+Q 同效', async ({ page }) => {
  await openChart(page)
  const state = () =>
    page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      const range = chart.visibleTimeRange()!
      return { span: range.to - range.from, auto: chart.autoScale() }
    })
  const fitted = (await state()).span
  const zoomedAndManual = async () => {
    await page.evaluate(() => {
      const chart = window.panelHarness.chart()!
      chart.zoom(3)
      const range = chart.visiblePriceRange()!
      chart.setVisiblePriceRange({ low: range.low, high: range.high - (range.high - range.low) / 4 })
    })
    await expect.poll(async () => (await state()).span).toBeLessThan(fitted * 0.6)
    expect((await state()).auto).toBe(false)
  }
  await zoomedAndManual()
  await openTimeMenu(page)
  await entry(page, /^重置时间坐标/).click()
  await expect.poll(async () => (await state()).span).toBeGreaterThan(fitted * 0.9)
  expect((await state()).auto).toBe(false)
  // 快捷键：图上先点一下拿到焦点。
  await zoomedAndManual()
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Control+Alt+q')
  await expect.poll(async () => (await state()).span).toBeGreaterThan(fitted * 0.9)
  expect((await state()).auto).toBe(false)
})

test('chart-time-axis-menu: 更多设置…——打开设置栏并落在「坐标轴」页的时间轴一组', async ({ page }) => {
  await openChart(page)
  await openTimeMenu(page)
  await entry(page, '更多设置…').click()
  await expect(page.locator('.kc-setwin')).toBeVisible()
  await expect(page.getByRole('tab', { name: '坐标轴', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.kc-setwin [data-section="scales:时间轴"]')).toBeVisible()
  await expect(page.getByRole('tab', { name: '面板', exact: true })).toHaveCount(0)
})

test('chart-time-axis-menu: 图里右键仍是图表菜单，价格轴上右键仍是价格轴菜单', async ({ page }) => {
  await openChart(page)
  const box = await geometry(page)
  await page.mouse.click(box.left + 300, box.top + 120, { button: 'right' })
  await expect(chartMenu(page)).toBeVisible()
  await expect(timeMenu(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.mouse.click(box.left + box.width - 30, box.top + 120, { button: 'right' })
  await expect(priceMenu(page)).toBeVisible()
  await expect(timeMenu(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await change(page, { timezone: 'utc' })
  await openTimeMenu(page)
  await expect(chartMenu(page)).toHaveCount(0)
})

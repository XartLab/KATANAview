// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 主题（#370）：Graphite 是默认（#1775）；Console 不变，面板测试台从它起步。断言用户看到的算出来的样式，不拍截图：
// 切换只换根节点上的 data-theme 与 CSS 变量，图表的画布元素与引擎都还是原来那个，颜色经 applyOptions 换了；
// Graphite 下浮层与条是毛玻璃（backdrop-filter），内容层（画布）不是；减少透明度下玻璃变实色；Console 一行样式没变。

const root = (page: Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)

async function openChart(page: Page) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width: 1400, height: 600, toolbar: true })
  await page.setViewportSize({ width: 1500, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

const setTheme = async (page: Page, patch: { theme?: 'console' | 'graphite'; reduceTransparency?: boolean }) => {
  await page.evaluate((next) => window.panelHarness.setAppearance(next), patch)
}

const backdrop = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).backdropFilter || 'none')

/** 右键点开图表菜单（现价上方），返回菜单的定位器。 */
async function openMenu(page: Page) {
  const y = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    return chart.priceToCoordinate(chart.mainSeries().bars().at(-1)!.close)!
  })
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + 200, box.y + y - 50, { button: 'right' })
  const menu = page.getByRole('menu', { name: '图表菜单' })
  await expect(menu).toBeVisible()
  return menu
}

test('theme-switch: 切换只换变量与图表颜色，画布元素与引擎还是原来那个', async ({ page }) => {
  await openChart(page)
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined()
  // 记下画布元素与引擎：切换后还得是它们（给画布元素打个记号，重建了记号就没了）。
  await page.evaluate(() => {
    const canvases = [...document.querySelectorAll('.kc-live-chart canvas')]
    canvases.forEach((canvas, i) => canvas.setAttribute('data-keep', String(i)))
    Object.assign(window, { keptChart: window.panelHarness.chart(), keptCount: canvases.length })
  })
  const consoleColors = await page.evaluate(() => {
    const { colors } = window.panelHarness.chart()!.options()
    return { background: colors.background, up: colors.up, down: colors.down }
  })
  expect(consoleColors).toEqual({ background: '#141311', up: '#5bd36b', down: '#ff5a5a' })
  expect(await root(page, '--bg-100')).toBe('#141311')

  await setTheme(page, { theme: 'graphite' })
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('graphite')
  expect(await root(page, '--bg-100')).toBe('#070707')
  expect(await root(page, '--ink-100')).toBe('#ffffff')
  expect(await root(page, '--signal-green')).toBe('#5fae8c')
  // 强调橙只在 Graphite 里换成 #d97757（Claude 的橙，OpenMarket 的强调色实测也是它），Console 的橙不动。
  expect(await root(page, '--signal-orange')).toBe('#d97757')
  // 图表的颜色经 applyOptions 换了。
  await expect.poll(() => page.evaluate(() => window.panelHarness.chart()!.options().colors.background)).toBe('#070707')
  const graphiteColors = await page.evaluate(() => {
    const { colors } = window.panelHarness.chart()!.options()
    return { up: colors.up, down: colors.down }
  })
  expect(graphiteColors).toEqual({ up: '#5fae8c', down: '#f2607c' })
  // 没有重建：同一个引擎、同样数量的画布、记号还在原来的元素上、元素还在页面里。
  const kept = await page.evaluate(() => {
    const w = window as unknown as { keptChart: unknown; keptCount: number }
    const canvases = [...document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')]
    return {
      sameChart: w.keptChart === window.panelHarness.chart(),
      count: canvases.length === w.keptCount,
      marks: canvases.map((canvas) => canvas.dataset.keep),
    }
  })
  expect(kept.sameChart).toBe(true)
  expect(kept.count).toBe(true)
  expect(kept.marks).toEqual(kept.marks.map((_, i) => String(i)))

  // 换回 Console：变量与图表颜色都回到原来的值。
  await setTheme(page, { theme: 'console' })
  await expect.poll(() => root(page, '--bg-100')).toBe('#141311')
  await expect.poll(() => page.evaluate(() => window.panelHarness.chart()!.options().colors.up)).toBe('#5bd36b')
})

test('theme-radius: 圆角是主题里的 token；Graphite 面板仍是方角，只有浮层与控件小圆角；菜单行比 Console 松', async ({
  page,
}) => {
  await openChart(page)
  const tiers = () =>
    Promise.all(['panel', 'overlay', 'control', 'inner'].map((tier) => root(page, `--radius-${tier}`)))
  expect(await tiers()).toEqual(['0px', '10px', '7px', '5px'])
  // Console 下元素的真实值没变：工具条上的钮圆角 6px，菜单圆角 10px、菜单项高 30px。
  const tool = page.locator('.kc-tool').first()
  expect(await tool.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('6px')
  let menu = await openMenu(page)
  expect(await menu.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('10px')
  const item = (m: typeof menu) =>
    m
      .locator('.k-pop-item')
      .first()
      .evaluate((el) => el.getBoundingClientRect().height)
  const consoleItem = await item(menu)
  expect(consoleItem).toBeLessThan(31)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await setTheme(page, { theme: 'graphite' })
  // 面板 0（方角，跟 Console 一样）· 浮层 8 · 控件 6 · 内层 4。
  expect(await tiers()).toEqual(['0px', '8px', '6px', '4px'])
  expect(await tool.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('6px')
  menu = await openMenu(page)
  expect(await menu.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe('8px')
  // Apple 的排版：菜单行比 Console 高（32 对 30，菜单里被挤时略小），左右 12。
  expect(await item(menu)).toBeGreaterThan(consoleItem + 1)
  expect(
    await menu
      .locator('.k-pop-item')
      .first()
      .evaluate((el) => getComputedStyle(el).paddingLeft),
  ).toBe('12px')
})

test('theme-glass: Graphite 的菜单、条是毛玻璃，内容层（画布）不是；Console 没有玻璃', async ({ page }) => {
  await openChart(page)
  // Console：菜单没有模糊。
  let menu = await openMenu(page)
  expect(await menu.evaluate((el) => getComputedStyle(el).backdropFilter)).toBe('none')
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()

  await setTheme(page, { theme: 'graphite' })
  menu = await openMenu(page)
  const filter = await menu.evaluate((el) => getComputedStyle(el).backdropFilter)
  expect(filter).toMatch(/blur\(24px\)/)
  expect(filter).toMatch(/saturate\(1\.7\)/)
  // 半透明底（alpha < 1）。
  const alpha = await menu.evaluate((el) => {
    const match = /rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/.exec(getComputedStyle(el).backgroundColor)
    return match ? Number(match[4]) : 1
  })
  expect(alpha).toBeGreaterThan(0.5)
  expect(alpha).toBeLessThan(1)
  // 工具条所在的头是玻璃条；内容层（图的容器与每一层画布）不用玻璃。
  expect(await backdrop(page, '.kc-panel-header')).toMatch(/blur/)
  expect(await backdrop(page, '.kc-live-chart')).toBe('none')
  const canvasFilters = await page.evaluate(() =>
    [...document.querySelectorAll('.kc-live-chart canvas')].map((el) => getComputedStyle(el).backdropFilter),
  )
  expect(canvasFilters.length).toBeGreaterThan(0)
  expect(new Set(canvasFilters)).toEqual(new Set(['none']))
  await page.keyboard.press('Escape')
})

test('theme-reduced: 减少透明度下玻璃变实色（bg-400、没有模糊），关掉又回来', async ({ page }) => {
  await openChart(page)
  await setTheme(page, { theme: 'graphite', reduceTransparency: true })
  expect(await page.evaluate(() => document.documentElement.dataset.transparency)).toBe('reduced')
  const menu = await openMenu(page)
  expect(await menu.evaluate((el) => getComputedStyle(el).backdropFilter)).toBe('none')
  // 实色 bg-400 = #202020。
  expect(await menu.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(32, 32, 32)')
  expect(await backdrop(page, '.kc-panel-header')).toBe('none')
  await page.keyboard.press('Escape')
  await setTheme(page, { reduceTransparency: false })
  expect(await page.evaluate(() => document.documentElement.dataset.transparency)).toBeUndefined()
  const again = await openMenu(page)
  expect(await again.evaluate((el) => getComputedStyle(el).backdropFilter)).toMatch(/blur/)
})

test('theme-console-unchanged: Console 的颜色、圆角、玻璃 token 逐项如旧', async ({ page }) => {
  await openChart(page)
  const expected: Record<string, string> = {
    '--bg-000': '#0b0b09',
    '--bg-100': '#141311',
    '--bg-300': '#1d1b18',
    '--bg-400': '#26231e',
    '--ink-100': '#ede6d6',
    '--ink-300': '#8f887a',
    '--signal-orange': '#ff6a1f',
    '--signal-green': '#5bd36b',
    '--signal-red': '#ff5a5a',
    '--glass-blur': 'none',
    '--glass-highlight': 'rgba(255,255,255,0)',
    '--group-bg': 'rgba(255,255,255,0)',
  }
  for (const [name, value] of Object.entries(expected)) expect(await root(page, name), name).toBe(value)
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe('rgb(4, 5, 7)')
})

test('theme-dialog: 设置 › 外观里点 Graphite 就换主题，减少透明度的开关管玻璃', async ({ page }) => {
  await page.goto('/agents.html?appearance')
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  const html = page.locator('html')
  // 默认就是 Graphite（#1775）：对话框是毛玻璃。先切到 Console（没有玻璃），再切回来。
  await expect(html).toHaveAttribute('data-theme', 'graphite')
  expect(await backdrop(page, '.k-dlg')).toMatch(/blur/)
  await dialog.getByRole('button', { name: 'Console' }).click()
  await expect(html).toHaveAttribute('data-theme', 'console')
  expect(await backdrop(page, '.k-dlg')).toBe('none')
  await dialog.getByRole('button', { name: 'Graphite' }).click()
  await expect(html).toHaveAttribute('data-theme', 'graphite')
  expect(await backdrop(page, '.k-dlg')).toMatch(/blur/)
  await dialog.getByRole('switch', { name: '减少透明度' }).click()
  await expect(html).toHaveAttribute('data-transparency', 'reduced')
  expect(await backdrop(page, '.k-dlg')).toBe('none')
  await dialog.getByRole('switch', { name: '减少透明度' }).click()
  await expect(html).not.toHaveAttribute('data-transparency', /.*/)
  await dialog.getByRole('button', { name: 'Console' }).click()
  await expect(html).toHaveAttribute('data-theme', 'console')
})

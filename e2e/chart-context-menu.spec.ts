// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图上右键菜单（#224，#1832 收拢）：结构照 TradingView。真实右键点开的菜单，断言用户看到的：从上到下每一行的字与分隔线、
// 复制价格后剪贴板里的字、低频项（图型 / 鼠标 / 转到日期 / 克隆 / 回放模板 / 品种信息）不在右键里、删除后指标没了。

const layers = [
  { id: 'r1', ref: 'rsi', hidden: false },
  { id: 'b1', ref: 'bollinger', hidden: false },
]

async function openChart(page: Page, { settings = {}, withLayers = false } = {}) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    group: 'A',
    width: 640,
    height: 360,
    settings: { timeframe: 'M5', ...settings },
    layers: withLayers ? layers : undefined,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  // 等到图表第一次贴合价格轴再动鼠标：页面的帧由假时钟驱动，只等几帧会赶在图表就绪之前右键 / 悬停（见 harness 的 settle）
  await page.evaluate(() => window.panelHarness.settle())
}

const menu = (page: Page) => page.getByRole('menu', { name: '图表菜单' })
/** 菜单里一行（普通项、勾选项、子菜单项都算）。 */
const entry = (page: Page, name: string | RegExp) =>
  menu(page).getByRole('menuitem', { name }).or(menu(page).getByRole('menuitemcheckbox', { name }))

/** 在现价的高度往下（正）、往上（负）dy 像素的地方右键，打开图表菜单（用像素不用价格差：一个价位不到一个像素）。 */
async function openMenu(page: Page, dy = 20) {
  const y = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    return chart.priceToCoordinate(chart.mainSeries().bars().at(-1)!.close)!
  })
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + 200, box.y + y + dy, { button: 'right' })
  await expect(menu(page)).toBeVisible()
}

/** 菜单从上到下的字（价格换成 ‹价›），分隔线写「——」；子菜单项只写它自己那行。 */
const outline = async (page: Page) =>
  (
    await menu(page).evaluate((element) =>
      [...element.children].map((child) =>
        child.classList.contains('k-pop-sep') ? '——' : (child.querySelector('.k-pop-label')?.textContent ?? '').trim(),
      ),
    )
  ).map((text) => text.replace(/\d[\d,]*\.\d+|\d{3,}[\d,]*/g, '‹价›'))

test('chart-context-menu: 从上到下的项与分组（指标有两个、没有账户）', async ({ page }) => {
  await openChart(page, { withLayers: true })
  // 现价上方（指标的副图把主图压矮了，下方可能已经出了主图）：卖出限价、买入止损。
  await openMenu(page, -50)
  expect(await outline(page)).toEqual([
    '重置图表视图',
    '——',
    '复制价格 ‹价›',
    '——',
    '在 ‹价› 添加提醒…',
    '卖出 1 @ ‹价› 限价',
    '买入 1 @ ‹价› 止损',
    '在 ‹价› 下单…',
    '——',
    '问 Agent',
    '——',
    '锁定纵向光标',
    '——',
    '对象树…',
    '模板',
    '导出图表数据',
    '——',
    '删除 2 个指标',
    '——',
    '设置…',
  ])
  // 照 TradingView 拿掉的项（#1832 又拿掉六项）：工具条、⋮、图例与格子标题右键里还有，右键菜单里没有。
  for (const gone of [
    '添加指标…',
    '数据窗口',
    '隐藏',
    '比例',
    '交易',
    '图型',
    '鼠标',
    '转到日期…',
    '存成回放模板…',
    '品种信息…',
    '克隆图表',
  ])
    await expect(entry(page, gone)).toHaveCount(0)
  // 交易项一律灰着，写原因：没有账户。
  for (const name of [/^卖出 1 @ .* 限价/, /^买入 1 @ .* 止损/, /^在 .* 下单…/]) {
    await expect(entry(page, name)).toHaveAttribute('aria-disabled', 'true')
    await expect(entry(page, name)).toContainText('没有账户')
  }
})

test('chart-context-menu: 菜单里所有带价的项写同一个价（千分位写法一致）', async ({ page }) => {
  await openChart(page)
  await openMenu(page, -50)
  const names = (
    await page
      .getByRole('menu', { name: '图表菜单' })
      .getByRole('menuitem')
      .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ''))
  ).map((text) => text.trim())
  const copy = names.find((name) => name.startsWith('复制价格 '))
  const price = copy?.replace(/^复制价格 /, '')
  expect(price).toMatch(/^\d[\d,]*\.\d+$|^\d[\d,]*$/)
  const withPrice = names.filter((name) => /^(在 \S+ (添加提醒|下单)…|(买入|卖出) \d+ @ \S+ (限价|止损))/.test(name))
  expect(withPrice).toHaveLength(4)
  for (const name of withPrice) expect(name, name).toContain(` ${price}`)
})

test('chart-context-menu: 勾选项（锁定纵向光标）的文字与普通项左缘对齐，没勾、勾上都一样', async ({ page }) => {
  const labelLeft = (name: string) =>
    // 文字本身的左缘（label 盒子带着左内边距，量盒子会量到空白）。
    entry(page, name).evaluate((item) => {
      const range = document.createRange()
      range.selectNodeContents(item.querySelector('.k-pop-label')!)
      return range.getBoundingClientRect().left
    })
  await openChart(page)
  for (const checked of [false, true]) {
    await openMenu(page)
    await expect(entry(page, '锁定纵向光标')).toHaveAttribute('aria-checked', String(checked))
    const plain = await labelLeft('重置图表视图')
    // 差在 1 像素内算对齐：dpr 1.75 下两条文字的左缘差过 0.51（toBeCloseTo(.., 0) 的容差是 0.5）。
    expect(Math.abs((await labelLeft('锁定纵向光标')) - plain)).toBeLessThan(1)
    // 勾本身在文字左边，没有压到文字。
    const mark = await entry(page, '锁定纵向光标').evaluate((item) => {
      const box = item.querySelector('.k-pop-check')!.getBoundingClientRect()
      return { left: box.left, right: box.right }
    })
    expect(mark.right).toBeLessThanOrEqual(plain)
    if (!checked) await entry(page, '锁定纵向光标').click()
  }
})

test('chart-context-menu: 没有指标时没有「删除」一组，菜单里也没有连着的两条分隔线', async ({ page }) => {
  await openChart(page)
  await openMenu(page)
  const lines = await outline(page)
  expect(lines.some((line) => line.startsWith('删除'))).toBe(false)
  expect(lines.join('|')).not.toContain('——|——')
  expect(lines.at(-1)).toBe('设置…')
})

test('chart-context-menu: 买卖两项随价：现价上方是卖出限价 / 买入止损，下方是买入限价 / 卖出止损', async ({ page }) => {
  await openChart(page)
  await openMenu(page, 20)
  await expect(entry(page, /^买入 1 @ .* 限价/)).toBeVisible()
  await expect(entry(page, /^卖出 1 @ .* 止损/)).toBeVisible()
  await expect(entry(page, /^卖出 1 @ .* 限价/)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await openMenu(page, -50)
  await expect(entry(page, /^卖出 1 @ .* 限价/)).toBeVisible()
  await expect(entry(page, /^买入 1 @ .* 止损/)).toBeVisible()
  await expect(entry(page, /^买入 1 @ .* 限价/)).toHaveCount(0)
})

test('chart-context-menu: 复制价格——剪贴板里是指针那一价，按品种精度补足位数', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openChart(page)
  const y = 150
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  const expected = await page.evaluate((at) => {
    const chart = window.panelHarness.chart()!
    return Number(chart.coordinateToPrice(at)!.toFixed(chart.options().precision ?? 1)).toFixed(
      chart.options().precision ?? 1,
    )
  }, y)
  await page.mouse.click(box.x + 200, box.y + y, { button: 'right' })
  await entry(page, /^复制价格 /).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected)
  expect(expected).toMatch(/^\d+\.\d+$/)
})

test('chart-context-menu: 剪贴板拒绝时图上写原因，不静默失败', async ({ page }) => {
  await openChart(page)
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async () => {
        throw new DOMException('denied', 'NotAllowedError')
      },
    })
  })
  await expect(page.locator('.kc-chart-badges')).toHaveCount(0)
  await openMenu(page)
  await entry(page, /^复制价格 /).click()
  await expect(page.locator('.kc-chart-badges')).toContainText('价格没复制：浏览器没有给剪贴板权限')
})

test('chart-context-menu: 低频项不在右键里（图型 / 鼠标 / 转到日期 / 克隆 / 回放模板 / 品种信息），菜单最多一层子菜单', async ({
  page,
}) => {
  await openChart(page)
  await openMenu(page)
  for (const gone of ['图型', '鼠标', '转到日期…', '克隆图表', '存成回放模板…', '品种信息…'])
    await expect(entry(page, gone)).toHaveCount(0)
  // 只剩「模板」一个子菜单项：悬停后的子菜单里没有再往下一层的箭头。
  await entry(page, '模板').hover()
  await expect(page.getByRole('menu', { name: '模板' })).toBeVisible()
  await expect(page.getByRole('menu', { name: '模板' }).locator('.k-pop-more')).toHaveCount(0)
})

test('chart-context-menu: 删除 N 个指标——指标都没了，菜单里这一项也没了', async ({ page }) => {
  await openChart(page, { withLayers: true })
  await expect(page.locator('.kc-legend-row', { hasText: 'BB' })).toHaveCount(1)
  await openMenu(page)
  await entry(page, '删除 2 个指标').click()
  const removed = await page.evaluate(() =>
    window.panelHarness.actions.filter((action) => action.type === 'layer').map((action) => [action.id, action.remove]),
  )
  expect(removed).toEqual([
    ['r1', true],
    ['b1', true],
  ])
  await expect(page.locator('.kc-legend-row', { hasText: 'BB' })).toHaveCount(0)
  await openMenu(page)
  await expect(entry(page, /^删除/)).toHaveCount(0)
})

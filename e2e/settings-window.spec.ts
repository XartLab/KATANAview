// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 设置窗（#1745，取代 #352 的设置栏）：居中的非模态窗，可拖，取消 / × / Esc 改回打开时的样子，确定保留；改动实时看得见。
// 每一项断言用户看得到的：量出来的盒子（boundingBox）、图表接口读回来的选项、焦点落在哪、开关的 aria-checked 与它画出来的槽和旋钮。不比截图基线。

const gear = (page: Page) => page.locator('.kc-tool[aria-label="设置"]')
const dock = (page: Page) => page.locator('.kc-setwin')
const tab = (page: Page, name: string) => dock(page).getByRole('tab', { name, exact: true })
/** 窗升起的动画结束后再量位置：连续两次量到的盒子一样。 */
async function settled(target: Locator) {
  let last = ''
  for (let same = 0; same < 3;) {
    const box = JSON.stringify(await target.boundingBox())
    same = box === last ? same + 1 : 0
    last = box
    await target.page().waitForTimeout(60)
  }
  return (await target.boundingBox())!
}
const chartBox = async (page: Page) => (await page.locator('.kc-live-chart').boundingBox())!

async function openChart(
  page: Page,
  size: { width?: number; height?: number } = {},
  viewport = 1500,
  layers?: { id: string; ref: string; hidden: boolean }[],
  settings?: Record<string, unknown>,
) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: size.width ?? 1400,
    height: size.height ?? 700,
    toolbar: true,
    settingsWindow: true,
    layers,
    settings,
  })
  await page.setViewportSize({ width: viewport, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
}

const volumeHeight = (page: Page) =>
  page.evaluate(() => (window.panelHarness.chart()!.options() as { volume?: { height?: number } }).volume?.height)

const SHOWN = [
  '品种',
  '状态行',
  '坐标轴',
  '画布',
  '交易',
  '提醒',
  '事件',
  '足迹图',
  '时间价格机会（TPO）',
  'Order Flow',
  '绘图',
]

test('设置窗: 居中、不挤图；十一个分类全在左边看得见，没有「全部页签」菜单；再点入口关掉', async ({ page }) => {
  await openChart(page)
  const before = await chartBox(page)
  await gear(page).click()
  await expect(dock(page)).toBeVisible()
  const box = await settled(dock(page))
  const view = page.viewportSize()!
  // 居中：左右、上下的空隙各自相等（±2px）；窗约 920×700。
  expect(Math.abs(box.x - (view.width - box.x - box.width))).toBeLessThanOrEqual(2)
  expect(Math.abs(box.y - (view.height - box.y - box.height))).toBeLessThanOrEqual(2)
  expect(Math.round(box.width)).toBe(920)
  expect(Math.round(box.height)).toBe(700)
  // 图不变窄（窗浮在上面，不是停靠）。
  expect(Math.round((await chartBox(page)).width)).toBe(Math.round(before.width))
  for (const name of SHOWN) await expect(tab(page, name), name).toBeVisible()
  expect(await dock(page).locator('.kc-setwin-nav [role="tab"]').count()).toBe(SHOWN.length)
  await expect(page.getByRole('button', { name: '全部页签' })).toHaveCount(0)
  await expect(tab(page, '面板')).toHaveCount(0)
  await expect(tab(page, '来源')).toHaveCount(0)
  // 每个分类整个落在左边栏里，没有被切。
  const nav = (await dock(page).locator('.kc-setwin-nav').boundingBox())!
  for (const name of SHOWN) {
    const at = (await tab(page, name).boundingBox())!
    expect(at.y, name).toBeGreaterThanOrEqual(nav.y - 0.5)
    expect(at.y + at.height, name).toBeLessThanOrEqual(nav.y + nav.height + 0.5)
  }
  await gear(page).click()
  await expect(dock(page)).toHaveCount(0)
})

test('设置窗: 标题写品种与周期，不带 @ 的内部名；没选品种写「图表设置」', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  const title = page.locator('.kc-setwin-title h2')
  await expect(title).toHaveText('SIM1USDT.P · 5m')
  expect(await title.innerText()).not.toContain('@')

  await openPanel(page, { kind: 'chart', symbol: null, width: 1400, height: 700, toolbar: true, settingsWindow: true })
  await gear(page).click()
  await expect(page.locator('.kc-setwin-title h2')).toHaveText('图表设置')
})

test('设置窗: 分类是中文：足迹图、时间价格机会（TPO）；Order Flow 保持英文', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  const names = (await dock(page).locator('.kc-setwin-cat span').allInnerTexts()).map((text) => text.trim())
  for (const name of SHOWN) expect(names).toContain(name)
  expect(names).not.toContain('Footprint')
  expect(names).not.toContain('TPO')
})

test('设置窗: 取消、× 和 Esc 把改过的设置改回打开时的样子，确定留着；焦点回到入口', async ({ page }) => {
  await openChart(page)
  const field = () => dock(page).getByRole('spinbutton', { name: '成交量高度' })
  const change = async () => {
    await gear(page).focus()
    await gear(page).click()
    await tab(page, '品种').click()
    await field().fill('35')
    await field().blur()
    await expect.poll(() => volumeHeight(page)).toBeCloseTo(0.35, 5)
    // 改了几项，底栏的计数跟着。
    await expect(dock(page).locator('.kc-setwin-dirty')).toHaveText('已改 1 项')
  }
  await change()
  await dock(page).getByRole('button', { name: '取消' }).click()
  await expect(dock(page)).toHaveCount(0)
  await expect.poll(() => volumeHeight(page)).toBeCloseTo(0.2, 5)
  await expect(gear(page)).toBeFocused()

  await change()
  await dock(page).getByRole('button', { name: '关闭设置' }).click()
  await expect(dock(page)).toHaveCount(0)
  await expect.poll(() => volumeHeight(page)).toBeCloseTo(0.2, 5)

  await change()
  // Esc 认的是窗里发出的按键：焦点在窗里（改完值焦点还在窗里的控件上）。
  await tab(page, '品种').focus()
  await page.keyboard.press('Escape')
  await expect(dock(page)).toHaveCount(0)
  await expect.poll(() => volumeHeight(page)).toBeCloseTo(0.2, 5)
  await expect(gear(page)).toBeFocused()

  await change()
  await dock(page).getByRole('button', { name: '确定' }).click()
  await expect(dock(page)).toHaveCount(0)
  await expect.poll(() => volumeHeight(page)).toBeCloseTo(0.35, 5)
  await expect(gear(page)).toBeFocused()
})

test('设置窗: 是非模态的：点窗外不关；拖标题栏能把窗挪走，夹在屏内', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  const start = await settled(dock(page))
  // 点窗外（图上）：窗还在。
  await page.mouse.click(8, 8)
  await expect(dock(page)).toBeVisible()
  const head = (await page.locator('.kc-setwin-head').boundingBox())!
  const from = { x: head.x + 200, y: head.y + head.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 6 })
  await page.mouse.up()
  const moved = await settled(dock(page))
  expect(Math.round(moved.x - start.x)).toBe(60)
  expect(Math.round(moved.y - start.y)).toBe(40)
  // 往屏外拖拖不出去：窗始终有一部分留在屏内，标题栏不出上沿。
  const headMoved = (await page.locator('.kc-setwin-head').boundingBox())!
  await page.mouse.move(headMoved.x + 200, headMoved.y + headMoved.height / 2)
  await page.mouse.down()
  await page.mouse.move(-2000, -2000, { steps: 8 })
  await page.mouse.up()
  const edge = await settled(dock(page))
  expect(edge.x + edge.width).toBeGreaterThan(0)
  expect(edge.y).toBeGreaterThanOrEqual(0)
})

test('设置窗: 品种页：K 线的实体、边框、影线各一行带涨跌两个色块；线图只出线的样式', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  await tab(page, '品种').click()
  for (const row of ['实体', '边框', '影线'])
    await expect(
      dock(page)
        .locator('.kc-field', { has: page.locator('.is-pair') })
        .filter({ hasText: row }),
      row,
    ).toHaveCount(1)
  await expect(dock(page).getByText('线类图颜色', { exact: true })).toHaveCount(0)

  await openChart(page, {}, 1500, undefined, { chartType: 'line' })
  await gear(page).click()
  await tab(page, '品种').click()
  await expect(dock(page).getByText('线类图颜色', { exact: true })).toBeVisible()
  await expect(
    dock(page)
      .locator('.kc-field', { has: page.locator('.is-pair') })
      .filter({ hasText: '实体' }),
  ).toHaveCount(0)
})

test('设置窗: 搜索「网格」只留名字带网格的行，跨分类显示；没有的写「没有…」', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  const search = dock(page).getByRole('textbox', { name: '搜索设置项' })
  await search.fill('网格')
  const rows = dock(page).locator('.kc-setwin-content .kc-field')
  await expect(rows.first()).toBeVisible()
  expect(await rows.count()).toBeGreaterThan(0)
  for (const text of await rows.allInnerTexts()) expect(text).toContain('网格')
  await search.fill('不存在的设置项甲乙')
  await expect(dock(page).locator('.kc-setwin-none')).toBeVisible()
  await expect(rows).toHaveCount(0)
})

test('设置窗: 底部说明区写悬停那一项的名字和说明', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  await tab(page, '状态行').click()
  const hint = dock(page).locator('.kc-setwin-hint')
  const logo = dock(page).locator('.kc-field[data-field="legendLogo"]').first()
  await logo.hover()
  await expect(hint.locator('b')).toHaveText('交易所 logo')
  await expect(hint).not.toContainText('把指针移到一项上')
})

test('设置窗: 开关是拨动开关：点一下 aria-checked 变、槽换色、旋钮右移，图例里的东西实时跟着变', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  await tab(page, '状态行').click()
  const logo = dock(page).getByRole('switch', { name: '交易所 logo' })
  await expect(logo).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.kc-legend-venue')).toHaveCount(1)

  const look = (control: Locator) =>
    control.evaluate((element) => {
      const thumb = element.querySelector('.k-sw-thumb')!.getBoundingClientRect()
      return {
        track: getComputedStyle(element, '::before').backgroundColor,
        thumb: thumb.left - element.getBoundingClientRect().left,
      }
    })
  const on = await look(logo)
  await logo.click()
  await expect(logo).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('.kc-legend-venue')).toHaveCount(0)
  // 旋钮左移 16px（有过渡动画，等它走完）。
  await expect.poll(async () => on.thumb - (await look(logo)).thumb).toBeGreaterThanOrEqual(15)
  expect((await look(logo)).track).not.toBe(on.track)
  // 开态的槽不是警示色：橙暗色（signal-orange-dim）是「拨杆开态的槽」，不是红 / 绿 / 琥珀。
  const [red, green, blue] = on.track.match(/\d+/g)!.map(Number)
  expect(red).toBeGreaterThan(green)
  expect(green).toBeGreaterThan(blue)
  // 键盘上空格也能拨。
  await logo.focus()
  await page.keyboard.press('Space')
  await expect(logo).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.kc-legend-venue')).toHaveCount(1)
})

test('设置窗: 数字框左右拖改值，图立刻变；Shift 粗调、Alt 精调；方向键步进；打字越界夹进范围', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  await tab(page, '品种').click()
  const field = dock(page).getByRole('spinbutton', { name: '成交量高度' })
  await field.scrollIntoViewIfNeeded()
  const box = await settled(field)
  const y = box.y + box.height / 2
  const x = box.x + box.width / 2
  expect(await volumeHeight(page)).toBeCloseTo(0.2, 5)
  await expect(field).toHaveValue('20')
  // 是 spinbutton，带当前值与范围；没有滑块、没有 −/+ 按钮。
  await expect(field).toHaveAttribute('aria-valuenow', '20')
  await expect(field).toHaveAttribute('aria-valuemin', '5')
  await expect(field).toHaveAttribute('aria-valuemax', '50')
  await expect(field).toHaveAttribute('aria-valuetext', '20 %')
  await expect(dock(page).getByRole('slider')).toHaveCount(0)
  await expect(dock(page).getByRole('button', { name: /成交量高度[加减]/ })).toHaveCount(0)

  const drag = async (dx: number, key?: 'Shift' | 'Alt') => {
    if (key) await page.keyboard.down(key)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx / 2, y, { steps: 4 })
    await page.mouse.move(x + dx, y, { steps: 4 })
    await page.mouse.up()
    if (key) await page.keyboard.up(key)
  }
  // 常速：4px 一档。向右 +40px 是 +10。
  await drag(40)
  await expect(field).toHaveValue('30')
  await expect.poll(() => volumeHeight(page)).toBeCloseTo(0.3, 5)
  // 向左 -20px 是 -5。
  await drag(-20)
  await expect(field).toHaveValue('25')
  // Shift 粗调：一格十档，+8px 是两格 = +20。
  await drag(8, 'Shift')
  await expect(field).toHaveValue('45')
  // Alt 精调：整数框仍按整数走、慢十倍（40px 一档），+80px 是 +2；常速的 +80px 本来是 +20。
  await drag(80, 'Alt')
  await expect(field).toHaveValue('47')
  // 拖动没有把输入框拖进编辑状态。
  await expect(field).not.toBeFocused()
  // 方向键步进：一档；Shift 十档；打字越界夹进范围。
  await field.focus()
  await page.keyboard.press('ArrowDown')
  await expect(field).toHaveValue('46')
  await page.keyboard.press('Shift+ArrowUp')
  await expect(field).toHaveValue('50')
  await field.fill('999')
  await expect.poll(() => volumeHeight(page)).toBeCloseTo(0.5, 5)
  await field.blur()
  await expect(field).toHaveValue('50')
  await field.fill('1')
  await expect.poll(() => volumeHeight(page)).toBeCloseTo(0.05, 5)
  await field.blur()
  await expect(field).toHaveValue('5')
})

test('设置窗: 图上的指标列在分类下面：点了右边显示它的参数；色点取指标第一条线的颜色', async ({ page }) => {
  await openChart(page, {}, 1500, [{ id: 'rsi', ref: 'rsi', hidden: false }])
  await gear(page).click()
  const layer = dock(page).locator('.kc-setwin-nav .kc-setwin-seg').last().getByRole('tab')
  await expect(layer).toHaveCount(1)
  await expect(layer).toContainText('RSI')
  // 色点取指标第一条线的颜色（RSI 是紫线），不是橙色的「开着」灯。
  const lineColor = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = '#9a6fe0'
    document.body.append(probe)
    const rgb = getComputedStyle(probe).color
    probe.remove()
    return rgb
  })
  const dot = layer.locator('.kc-setwin-dot')
  await expect.poll(() => dot.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(lineColor)
  expect((await dot.boundingBox())!.width).toBeGreaterThan(6)
  await layer.click()
  await expect(layer).toHaveAttribute('aria-selected', 'true')
  await expect(
    dock(page).locator('.kc-setwin-content').getByRole('spinbutton', { name: '长度', exact: true }),
  ).toBeVisible()
  // 没有指标时左边没有这一段。
  await openChart(page)
  await gear(page).click()
  await expect(dock(page).locator('.kc-setwin-nav [role="tab"]')).toHaveCount(SHOWN.length)
})

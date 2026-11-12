// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Locator, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 设置栏（#352）：停靠在面板右边，图表相应变窄而不是被盖住；改动实时看得见。每一项断言用户看得到的：量出来的盒子（boundingBox）、
// 图表接口读回来的选项、焦点落在哪、开关的 aria-checked 与它画出来的槽和旋钮。没有截图基线（这台机器生成不了官方镜像里的基线）。

const gear = (page: Page) => page.locator('.kc-tool[aria-label="设置"]')
const dock = (page: Page) => page.locator('.kc-dock')
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
/** ⌄ 菜单里的全部页签。菜单弹出要一帧，count / allInnerTexts 不等待：先等第一项出现再读。 */
const allTabs = (page: Page) => page.getByRole('menu', { name: '全部页签' }).locator('[role^="menuitem"]')
/** 栏升起的动画结束后再量位置：连续两次量到的盒子一样。 */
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
) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: size.width ?? 1400,
    height: size.height ?? 700,
    toolbar: true,
    settingsDock: true,
    layers,
  })
  await page.setViewportSize({ width: viewport, height: 800 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
}

const volumeHeight = (page: Page) =>
  page.evaluate(() => (window.panelHarness.chart()!.options() as { volume?: { height?: number } }).volume?.height)

test('settings-dock: 打开后图表变窄、栏贴在图右边不盖住它；再点一次入口关掉，图回到原宽', async ({ page }) => {
  await openChart(page)
  const before = await chartBox(page)
  await gear(page).click()
  await expect(dock(page)).toBeVisible()
  await expect(dock(page)).toHaveAttribute('data-dock-mode', 'docked')
  await expect.poll(async () => (await chartBox(page)).width).toBeLessThan(before.width - 200)
  const chart = await chartBox(page)
  const side = (await dock(page).boundingBox())!
  // 不重叠：栏的左边在图的右边之后；宽度是默认的 280。
  expect(side.x).toBeGreaterThanOrEqual(chart.x + chart.width - 1)
  expect(Math.round(side.width)).toBe(280)
  expect(Math.round(chart.width + side.width)).toBe(Math.round(before.width))
  // 入口是开关：再点一次关掉。
  await gear(page).click()
  await expect(dock(page)).toHaveCount(0)
  await expect.poll(async () => Math.round((await chartBox(page)).width)).toBe(Math.round(before.width))
})

test('settings-dock: 标题只写品种与周期，不带 @ 的内部名；没选品种写「图表设置」', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  const title = page.locator('.kc-dock-title')
  await expect(title).toHaveText('SIM1USDT.P · 5m')
  expect(await title.innerText()).not.toContain('@')
  await expect(page.locator('.kc-dock-object')).toHaveText('主图')

  await openPanel(page, { kind: 'chart', symbol: null, width: 1400, height: 700, toolbar: true, settingsDock: true })
  await gear(page).click()
  await expect(page.locator('.kc-dock-title')).toHaveText('图表设置')
})

test('settings-dock: 页签是中文：足迹图、时间价格机会（TPO）；Order Flow 保持英文', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  // 放不下的页签收在 ⌄ 菜单里，菜单列的是全部页签。
  await page.getByRole('button', { name: '全部页签' }).click()
  await expect(allTabs(page).first()).toBeVisible()
  const names = (await allTabs(page).allInnerTexts()).map((text) => text.replace(/^✓\s*/, '').trim())
  for (const name of ['面板', '样式', '状态栏', '价格轴', '足迹图', '时间价格机会（TPO）', 'Order Flow'])
    expect(names).toContain(name)
  expect(names).not.toContain('Footprint')
  expect(names).not.toContain('TPO')
})

test('settings-dock: 开关是拨动开关：点一下 aria-checked 变、槽换色、旋钮右移，图例里的东西实时跟着变', async ({
  page,
}) => {
  await openChart(page)
  await gear(page).click()
  await tab(page, '状态栏').click()
  const logo = dock(page).getByRole('switch', { name: '交易所 logo' })
  await expect(logo).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.kc-legend-venue')).toHaveCount(1)

  const look = (control: Locator) =>
    control.evaluate((element) => {
      const thumb = element.querySelector('[data-slot="switch-thumb"]')!.getBoundingClientRect()
      return {
        track: getComputedStyle(element).backgroundColor,
        thumb: thumb.left - element.getBoundingClientRect().left,
        /** 旋钮能走的距离：槽的内宽（不含两边的透明边）减旋钮宽。 */
        travel: element.clientWidth - thumb.width,
      }
    })
  /** 旋钮的过渡（带过冲）走完了没有：过冲的那一下会多走两三像素，要等它停稳再量。 */
  const settled = (control: Locator) =>
    control.evaluate((element) => element.querySelector('[data-slot="switch-thumb"]')!.getAnimations().length === 0)
  const on = await look(logo)
  await logo.click()
  await expect(logo).toHaveAttribute('aria-checked', 'false')
  await expect(page.locator('.kc-legend-venue')).toHaveCount(0)
  // 旋钮从槽的一头走到另一头（新组件层的开关是 32 宽的槽、16 的钮、两边 1px 透明边，走 14px，#1774）。
  // 原来断言「至少 15」是按旧开关的 16px 写的，碰上过冲那一帧才过，CI 上停稳后量到 14 就红了（#1804）。
  await expect.poll(() => settled(logo)).toBe(true)
  expect(on.travel).toBeGreaterThan(0)
  expect(Math.abs(on.thumb - (await look(logo)).thumb - on.travel)).toBeLessThan(1)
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

test('settings-dock: 数字框左右拖改值，图立刻变；Shift 粗调、Alt 精调；方向键步进；打字越界夹进范围', async ({
  page,
}) => {
  await openChart(page)
  await gear(page).click()
  await tab(page, '样式').click()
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

test('settings-dock: Esc 与 × 关栏，焦点回到打开它的入口；开栏时焦点进到栏里第一个控件', async ({ page }) => {
  await openChart(page)
  await gear(page).focus()
  await gear(page).click()
  await expect(dock(page)).toBeVisible()
  await expect(dock(page).locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(dock(page)).toHaveCount(0)
  await expect(gear(page)).toBeFocused()

  await gear(page).click()
  await expect(dock(page)).toBeVisible()
  await dock(page).getByRole('button', { name: '关闭设置' }).click()
  await expect(dock(page)).toHaveCount(0)
  await expect(gear(page)).toBeFocused()
})

test('settings-dock: 面板窄到栏放不下时变成浮在图上的抽屉：图不再变窄，Esc 照样关', async ({ page }) => {
  await openChart(page, { width: 560, height: 500 }, 900)
  const before = await chartBox(page)
  // 入口走面板自己的 ⋮ 菜单（任何宽度下都在最右）里的「设置…」。
  const panelMenu = page
    .getByRole('toolbar', { name: '面板工具条' })
    .getByRole('button', { name: '面板菜单', exact: true })
  await panelMenu.click()
  await page.getByRole('menuitem', { name: '设置…' }).click()
  await expect(dock(page)).toHaveAttribute('data-dock-mode', 'drawer')
  const side = (await dock(page).boundingBox())!
  const chart = await chartBox(page)
  expect(Math.round(chart.width)).toBe(Math.round(before.width))
  // 抽屉盖在图的右边缘上（跟图重叠），而不是排在图外。
  expect(side.x).toBeLessThan(chart.x + chart.width - 100)
  await page.keyboard.press('Escape')
  await expect(dock(page)).toHaveCount(0)
  await expect(panelMenu).toBeFocused()
})

test('settings-dock: 拖左边缘调宽，宽度存进面板：关掉再开还是这个宽度', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  const grip = dock(page).getByRole('separator', { name: '调整设置栏宽度' })
  const at = await settled(grip)
  const y = at.y + at.height / 2
  const middle = at.x + at.width / 2
  await page.mouse.move(middle, y)
  await page.mouse.down()
  await page.mouse.move(middle - 30, y, { steps: 5 })
  await page.mouse.move(middle - 60, y, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await dock(page).boundingBox())!.width)).toBe(340)
  await expect(grip).toHaveAttribute('aria-valuenow', '340')
  // 键盘：← 变宽 16px。
  await grip.focus()
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => Math.round((await dock(page).boundingBox())!.width)).toBe(356)
  await gear(page).click()
  await expect(dock(page)).toHaveCount(0)
  await gear(page).click()
  expect(Math.round((await dock(page).boundingBox())!.width)).toBe(356)
  // 拖到头也不超出范围（480）。
  const wide = await settled(dock(page).getByRole('separator'))
  await page.mouse.move(wide.x + wide.width / 2, wide.y + 20)
  await page.mouse.down()
  await page.mouse.move(wide.x - 400, wide.y + 20, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await dock(page).boundingBox())!.width)).toBe(480)
})

test('settings-dock: 页签放不下时整个收进 ⌄ 菜单：每个看得见的页签完整落在页签条里，当前页签永远完整可见', async ({
  page,
}) => {
  await openChart(page)
  await gear(page).click()
  await expect(dock(page)).toBeVisible()
  const strip = page.locator('.kc-dock-tablist')
  const inside = async () => {
    const bar = (await settled(strip))!
    const tabs = page.locator('.kc-dock-tab')
    const count = await tabs.count()
    expect(count).toBeGreaterThan(0)
    for (let i = 0; i < count; i++) {
      const box = (await tabs.nth(i).boundingBox())!
      const name = await tabs.nth(i).innerText()
      expect(box.x, `页签「${name}」左边被切`).toBeGreaterThanOrEqual(bar.x - 0.5)
      expect(box.x + box.width, `页签「${name}」右边被切`).toBeLessThanOrEqual(bar.x + bar.width + 0.5)
    }
    return count
  }
  const more = page.getByRole('button', { name: '全部页签' })
  // 图表有十几个页签，280 宽放不下：一部分收进 ⌄，⌄ 菜单里是全部。
  const shown = await inside()
  await expect(more).toBeVisible()
  await more.click()
  await expect(allTabs(page).first()).toBeVisible()
  const all = await allTabs(page).count()
  expect(all).toBeGreaterThan(shown)
  // 选排在最后的页签：它换进条里、完整可见，被选中；条里放得下的仍然都是完整的。
  await page.getByRole('menu', { name: '全部页签' }).locator('[role^="menuitem"]').last().click()
  const last = page.locator('.kc-dock-tab[aria-selected="true"]')
  await expect(last).toBeVisible()
  await expect(last).toHaveText('工具条')
  await inside()
  // 再换一个中间的：也一样。
  await more.click()
  await page.getByRole('menu', { name: '全部页签' }).locator('[role^="menuitem"]').nth(7).click()
  await expect(page.locator('.kc-dock-tab[aria-selected="true"]')).toBeVisible()
  await inside()
  // 拖宽到最大之后收起的页签变少（仍然没有被切一半的）。
  const grip = dock(page).getByRole('separator')
  await grip.focus()
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowLeft')
  await expect(grip).toHaveAttribute('aria-valuenow', '480')
  expect(await inside()).toBeGreaterThan(shown)
})

test('settings-dock: 标题下的「主图 ⌄」是对象下拉：有 ⌄、悬停有底色，点开列出主图与每个指标', async ({ page }) => {
  await openChart(page, {}, 1500, [{ id: 'rsi', ref: 'rsi', hidden: false }])
  await gear(page).click()
  const object = page.locator('.kc-dock-object.is-menu')
  await expect(object).toBeVisible()
  await expect(object).toContainText('主图')
  await expect(object.locator('svg')).toBeVisible()
  const fill = () => object.evaluate((element) => getComputedStyle(element).backgroundColor)
  const idle = await fill()
  await object.hover()
  await expect.poll(fill).not.toBe(idle)
  await object.click()
  const items = page.getByRole('menu', { name: '设置对象' }).locator('[role^="menuitem"]')
  await expect(items).toHaveCount(2)
  await expect(items.first()).toContainText('主图')
  // 色点取指标第一条线的颜色（RSI 是紫线），不是橙色的「开着」灯；主图那项不放点。
  const lineColor = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = '#9a6fe0'
    document.body.append(probe)
    const rgb = getComputedStyle(probe).color
    probe.remove()
    return rgb
  })
  await expect(items.first().locator('.kc-dock-dot')).toHaveCount(0)
  const dot = items.nth(1).locator('.kc-dock-dot')
  await expect.poll(() => dot.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(lineColor)
  expect((await dot.boundingBox())!.width).toBeGreaterThan(6)
  await items.nth(1).click()
  // 选中后标题里的点同色。
  await expect(object.locator('.kc-dock-dot')).toHaveCount(1)
  await expect
    .poll(() => object.locator('.kc-dock-dot').evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe(lineColor)
  await expect(object).not.toContainText('主图')
  // 只有主图一个对象时（没有指标）不是下拉。
  await gear(page).click()
  await openChart(page)
  await gear(page).click()
  await expect(page.locator('.kc-dock-object')).toHaveText('主图')
  await expect(page.locator('.kc-dock-object.is-menu')).toHaveCount(0)
})

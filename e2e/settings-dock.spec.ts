import { expect, test, type Locator, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 设置栏（#352）：停靠在面板右边，图表相应变窄而不是被盖住；改动实时看得见。每一项断言用户看得到的：量出来的盒子（boundingBox）、
// 图表接口读回来的选项、焦点落在哪、开关的 aria-checked 与它画出来的槽和旋钮。没有截图基线（这台机器生成不了官方镜像里的基线）。

const gear = (page: Page) => page.locator('.kc-tool[aria-label="设置"]')
const dock = (page: Page) => page.locator('.kc-dock')
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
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

async function openChart(page: Page, size: { width?: number; height?: number } = {}, viewport = 1500) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: size.width ?? 1400,
    height: size.height ?? 700,
    toolbar: true,
    settingsDock: true,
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
  await expect(title).toHaveText('SIM1USDT.P · M5')
  expect(await title.innerText()).not.toContain('@')
  await expect(page.locator('.kc-dock-object')).toHaveText('主图')

  await openPanel(page, { kind: 'chart', symbol: null, width: 1400, height: 700, toolbar: true, settingsDock: true })
  await gear(page).click()
  await expect(page.locator('.kc-dock-title')).toHaveText('图表设置')
})

test('settings-dock: 页签是中文：成交量轨迹、时间价格机会（TPO）；Order Flow 保持英文', async ({ page }) => {
  await openChart(page)
  await gear(page).click()
  for (const name of ['面板', '样式', '状态栏', '价格轴', '成交量轨迹', '时间价格机会（TPO）', 'Order Flow'])
    await expect(tab(page, name)).toBeAttached()
  await expect(tab(page, 'Footprint')).toHaveCount(0)
  await expect(tab(page, 'TPO')).toHaveCount(0)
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

test('settings-dock: 数字框左右拖改值，图立刻变；Shift 精细、Alt 粗调；方向键步进；打字越界夹进范围', async ({
  page,
}) => {
  await openChart(page)
  await gear(page).click()
  await tab(page, '样式').click()
  const field = dock(page).getByRole('textbox', { name: '成交量高度' })
  await field.scrollIntoViewIfNeeded()
  const box = await settled(field)
  const y = box.y + box.height / 2
  const x = box.x + box.width / 2
  expect(await volumeHeight(page)).toBeCloseTo(0.2, 5)
  await expect(field).toHaveValue('20')
  // 没有滑块、没有 −/+ 按钮。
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
  // Shift 精细：16px 一档，+32px 是 +2。
  await drag(32, 'Shift')
  await expect(field).toHaveValue('27')
  // Alt 粗调：一格十档，+8px 是两格 = +20，夹在最大 50。
  await drag(8, 'Alt')
  await expect(field).toHaveValue('47')
  // 拖动没有把输入框拖进编辑状态。
  await expect(field).not.toBeFocused()
  // 方向键步进，打字越界夹进范围。
  await field.focus()
  await page.keyboard.press('ArrowUp')
  await expect(field).toHaveValue('48')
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
  // 面板窄，工具条放不下的按钮收进「更多视图工具」，设置在那里面。
  await expect(gear(page)).toBeHidden()
  await page.getByRole('button', { name: '更多视图工具' }).click()
  await page.getByRole('menuitem', { name: /^设置(?!…)/ }).click()
  await expect(dock(page)).toHaveAttribute('data-dock-mode', 'drawer')
  const side = (await dock(page).boundingBox())!
  const chart = await chartBox(page)
  expect(Math.round(chart.width)).toBe(Math.round(before.width))
  // 抽屉盖在图的右边缘上（跟图重叠），而不是排在图外。
  expect(side.x).toBeLessThan(chart.x + chart.width - 100)
  await page.keyboard.press('Escape')
  await expect(dock(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: '更多视图工具' })).toBeFocused()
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

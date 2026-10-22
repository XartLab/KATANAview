// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图表上的告警（#40）：右键菜单在指针那个价建告警、Alt+A 在现价建；生效的告警画成能拖的线，拖了改价、双击打开编辑。
// 通道告警（#535）上下沿各一条线。
// 建告警窗是外壳的，测试台只记下面板要打开它（panelHarness.dialogs）；告警走跟应用同一个告警纯函数（panelHarness.alert / alerts）。

type Harness = Window['panelHarness']

async function openChart(page: Page) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, group: 'A', width: 640, height: 360 })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0)
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
}

/** 主图里价格 → 页面坐标。 */
async function pagePoint(page: Page, price: number, x = 200) {
  const y = await page.evaluate((value) => window.panelHarness.chart()!.priceToCoordinate(value)!, price)
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  return { x: box.x + x, y: box.y + y }
}

const close = (page: Page) => page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars().at(-1)!.close)
// 读一次不等待：按键、点击之后面板记下要开的窗在下一轮事件里，读要轮询
const dialogs = (page: Page) => page.evaluate(() => (window.panelHarness as Harness).dialogs)

test('chart-alert-menu', async ({ page }) => {
  // 右键：菜单写「在 某价 添加告警…」，价是指针那里的价（按图的精度取整）；点了打开建告警窗，带上品种与价。
  await openChart(page)
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  const y = 150
  const expected = await page.evaluate((at) => {
    const chart = window.panelHarness.chart()!
    return Number(chart.coordinateToPrice(at)!.toFixed(chart.options().precision ?? 1))
  }, y)
  await page.mouse.click(box.x + 200, box.y + y, { button: 'right' })
  const item = page.getByRole('menuitem', {
    name: new RegExp(`^在 ${expected.toLocaleString('en-US', { maximumFractionDigits: 10 })} 添加告警…`),
  })
  await expect(item).toBeVisible()
  await item.click()
  await expect.poll(() => dialogs(page)).toEqual([{ type: 'alert', symbol: SIM1, price: expected }])
})

test('chart-alert-hotkey', async ({ page }) => {
  // Alt+A：在现价（最新一根的收盘价）建告警，照 TradingView。
  await openChart(page)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+KeyA')
  const price = await close(page)
  await expect.poll(() => dialogs(page)).toEqual([{ type: 'alert', symbol: SIM1, price }])
})

test('chart-alert-line', async ({ page }) => {
  // 生效的告警画成能拖的线：往上拖 40px，告警的价改成拖到的价（走编辑）；双击线打开编辑窗。停了的告警不画（那里不能拖）。
  await openChart(page)
  const level = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    return Number(chart.coordinateToPrice(180)!.toFixed(chart.options().precision ?? 1))
  })
  const stopped = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    return Number(chart.coordinateToPrice(260)!.toFixed(chart.options().precision ?? 1))
  })
  const ids = await page.evaluate(
    ([above, other]) => {
      const a = window.panelHarness.alert({
        type: 'create',
        symbol: 'SIM1USDT.P@sim',
        condition: 'above',
        price: above,
      })
      const b = window.panelHarness.alert({
        type: 'create',
        symbol: 'SIM1USDT.P@sim',
        condition: 'above',
        price: other,
      })
      const id = (result: { ok: boolean; id?: string }) => result.id!
      window.panelHarness.alert({ type: 'stop', id: id(b) })
      return [id(a), id(b)]
    },
    [level, stopped],
  )
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  const overlay = page.locator('.kc-live-chart canvas').nth(1)
  const off = await pagePoint(page, stopped)
  await page.mouse.move(off.x, off.y)
  await expect(overlay).not.toHaveCSS('cursor', 'ns-resize')
  const start = await pagePoint(page, level)
  await page.mouse.move(start.x, start.y)
  await expect(overlay).toHaveCSS('cursor', 'ns-resize')
  await page.mouse.down()
  await page.mouse.move(start.x, start.y - 20, { steps: 4 })
  await page.mouse.move(start.x, start.y - 40, { steps: 4 })
  await page.mouse.up()
  const moved = await page.evaluate(() => window.panelHarness.alerts().alerts)
  const price = moved.find((item) => item.id === ids[0])!.price
  expect(price).toBeGreaterThan(level)
  expect(moved.find((item) => item.id === ids[1])!.price).toBe(stopped)
  const now = await pagePoint(page, price)
  await page.mouse.dblclick(now.x, now.y)
  await expect.poll(() => dialogs(page)).toEqual([{ type: 'alert', id: ids[0] }])
})

test('chart-alert-channel', async ({ page }) => {
  // 通道告警（#535）上下沿各一条能拖的线：拖上沿改的是上沿（下沿不动）；双击上沿打开的是这条告警的编辑窗。
  await openChart(page)
  const [lower, upper] = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const round = (y: number) => Number(chart.coordinateToPrice(y)!.toFixed(chart.options().precision ?? 1))
    return [round(240), round(140)]
  })
  const id = await page.evaluate(
    ([low, high]) =>
      (
        window.panelHarness.alert({
          type: 'create',
          symbol: 'SIM1USDT.P@sim',
          condition: 'inside',
          price: low,
          upper: high,
        }) as { id?: string }
      ).id!,
    [lower, upper],
  )
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  const overlay = page.locator('.kc-live-chart canvas').nth(1)
  const start = await pagePoint(page, upper)
  await page.mouse.move(start.x, start.y)
  await expect(overlay).toHaveCSS('cursor', 'ns-resize')
  await page.mouse.down()
  await page.mouse.move(start.x, start.y - 15, { steps: 4 })
  await page.mouse.move(start.x, start.y - 30, { steps: 4 })
  await page.mouse.up()
  const alert = await page.evaluate((key) => window.panelHarness.alerts().alerts.find((item) => item.id === key)!, id)
  expect(alert.upper).toBeGreaterThan(upper)
  expect(alert.price).toBe(lower)
  const now = await pagePoint(page, alert.upper!)
  await page.mouse.dblclick(now.x, now.y)
  await expect.poll(() => dialogs(page)).toEqual([{ type: 'alert', id }])
})

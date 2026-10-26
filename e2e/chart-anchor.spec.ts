// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { openChart, steady } from './chart-pixels'

// 锚定文字（#689，对齐表 3.85、3.87）：照 TradingView 的 Anchor drawing，选中的文字从编辑条或右键菜单锚定后跟窗格位置走，
// 平移图表它留在原地；没锚定的文字跟着 K 线走。
// 字是画布画的：页面起来前把 fillText 包一层，记下每段字最后一次画在页面上的位置（页面坐标，按画布的变换换算，只读，不改画法）。

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const at = new Map<string, { x: number; y: number }>()
    ;(window as unknown as { textAt: typeof at }).textAt = at
    const fill = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, ...rest: [number?]) {
      const m = this.getTransform()
      const box = this.canvas.getBoundingClientRect()
      const scale = box.width > 0 ? this.canvas.width / box.width : 1
      at.set(String(text), {
        x: box.left + (m.a * x + m.c * y + m.e) / scale,
        y: box.top + (m.b * x + m.d * y + m.f) / scale,
      })
      return fill.call(this, text, x, y, ...rest)
    }
  })
})

const editBar = (page: Page) => page.getByRole('toolbar', { name: '绘图编辑条' })

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

/** 绘图栏「文本」落一段字。落下后它是选中的。 */
async function placeText(page: Page, x: number, y: number, text: string) {
  await page.getByRole('button', { name: /^文本：/ }).hover()
  await page.getByRole('menuitem', { name: '文本', exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await plotClick(page, x, y)
  const editor = page.getByRole('textbox', { name: '文字' })
  await expect(editor).toBeFocused()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
  await expect(editor).toHaveCount(0)
  await steady(page)
}

/** 这段字现在画在哪（重画一遍再读）。 */
async function where(page: Page, text: string) {
  await page.evaluate(() => (window as unknown as { textAt: Map<string, unknown> }).textAt.clear())
  await page.evaluate(() => window.panelHarness.chart()!.scrollBars(0))
  await steady(page)
  const pos = await page.evaluate(
    (key) => (window as unknown as { textAt: Map<string, { x: number; y: number }> }).textAt.get(key) ?? null,
    text,
  )
  expect(pos, `${text} 没画出来`).not.toBeNull()
  return pos!
}

/** 按住空白处往左拖，图表平移。 */
async function pan(page: Page) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.move(box.x + 500, box.y + 330)
  await page.mouse.down()
  await page.mouse.move(box.x + 380, box.y + 300, { steps: 10 })
  await page.mouse.up()
  await steady(page)
}

test('chart-anchor-edit-bar', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  await placeText(page, 300, 200, 'BBB')
  await placeText(page, 200, 120, 'AAA')

  // 刚落下的 AAA 是选中的：编辑条上有锚定按钮，按下去变成按着的「取消锚定」。
  const anchor = editBar(page).getByRole('button', { name: '锚定', exact: true })
  await expect(anchor).toHaveAttribute('aria-pressed', 'false')
  await anchor.click()
  await expect(editBar(page).getByRole('button', { name: '取消锚定' })).toHaveAttribute('aria-pressed', 'true')

  const a0 = await where(page, 'AAA')
  const b0 = await where(page, 'BBB')
  await pan(page)
  const a1 = await where(page, 'AAA')
  const b1 = await where(page, 'BBB')
  // 锚定的不动，没锚定的跟着 K 线往左走
  expect(Math.abs(a1.x - a0.x)).toBeLessThan(1)
  expect(Math.abs(a1.y - a0.y)).toBeLessThan(1)
  expect(b0.x - b1.x).toBeGreaterThan(40)
})

test('chart-anchor-context-menu', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  await placeText(page, 200, 120, 'AAA')
  const a0 = await where(page, 'AAA')

  // 右键点在字上：画图那一节里有「锚定」；锚定后再右键是「取消锚定」。
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  const onText = { x: a0.x + 8, y: a0.y - 4 }
  const rightClick = async (x: number, y: number) => {
    // 先移过去：命中测试跟着指针移动更新（同 chart-drawings 的 rightClickLine）
    await page.mouse.move(x - 10, y - 10)
    await page.mouse.move(x, y, { steps: 4 })
    await steady(page)
    await page.mouse.click(x, y, { button: 'right' })
    await steady(page)
  }
  await rightClick(onText.x, onText.y)
  const menu = page.getByRole('menu', { name: '图表菜单' })
  await menu.getByRole('menuitem', { name: '锚定', exact: true }).click()
  await steady(page)
  await pan(page)
  const a1 = await where(page, 'AAA')
  expect(Math.abs(a1.x - a0.x)).toBeLessThan(1)

  await rightClick(onText.x, onText.y)
  await expect(menu.getByRole('menuitem', { name: '取消锚定', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  // 趋势线不能锚定：右键菜单里没有这一项
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await plotClick(page, 100, 300)
  await plotClick(page, 300, 300)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  await rightClick(box.x + 200, box.y + 300)
  await expect(menu.getByRole('menuitem', { name: /^克隆(?!图表)/ })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /锚定/ })).toHaveCount(0)
})

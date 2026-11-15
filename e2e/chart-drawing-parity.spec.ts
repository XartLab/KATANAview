// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, scan, steady } from './chart-pixels'
import './source-locale'
import { SIM1, openPanel } from './support'

// 画图工具对齐 TradingView（docs/parity/tradingview.md 第 3 节）：一条线从画到设置、复制粘贴、撤销、隐藏全部走一遍；
// 橡皮擦光标；对象树分组。图旁边挂着对象树，数它的绘图行；画布上数绘图的颜色（默认 TradingView 蓝 #2962ff，改色后是红 #F23645），
// K 线、网格、坐标轴都不是这两个颜色。

const BLUE = near('#2962ff', true)
const RED = near('#f23645', true)
const whole = { x0: 0, y0: 0, x1: 640, y1: 400 }
/** 趋势线 (150,250) → (450,120) 中点 (300,185) 附近。 */
const around = { x0: 290, y0: 170, x1: 310, y1: 200 }

const treeRows = (page: Page) =>
  page.locator('#pane2').getByRole('region', { name: '绘图' }).locator('.kc-object-row[data-object]')
const rail = (page: Page) => page.getByRole('navigation', { name: '绘图栏' })

async function openWithTree(page: Page) {
  await page.setViewportSize({ width: 900, height: 700 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    group: 'A',
    settings: { showDrawingRail: true },
    width: 640,
    height: 400,
    peer: { kind: 'objects', group: 'A' },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await steady(page)
}

/** 指针先挪过去再等一帧（命中测试跟着指针移动更新），返回图表的位置。 */
async function hoverPlot(page: Page, x: number, y: number) {
  await page.evaluate(() => window.scrollTo(0, 0))
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.move(box.x + x - 20, box.y + y)
  await page.mouse.move(box.x + x, box.y + y, { steps: 4 })
  await steady(page)
  return box
}

async function plotClick(page: Page, x: number, y: number) {
  const box = await hoverPlot(page, x, y)
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

async function drawTrendLine(page: Page, from = { x: 150, y: 250 }, to = { x: 450, y: 120 }) {
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await plotClick(page, from.x, from.y)
  await plotClick(page, to.x, to.y)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
}

async function key(page: Page, combo: string) {
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press(combo)
  await steady(page)
}

/**
 * 整张画布上这个颜色（完全不透明的，near(…, true)）的像素数：同一条线，越粗越多（照 chart-drawings.spec.ts 的
 * edit-bar-width-and-style，2px 换 4px 多一倍左右）。不量一列的高：抗锯齿各家光栅化不一样，CI 的 dpr-1 上中点那 2px 宽的一列里一个都没数到。
 */
async function thickness(page: Page, color: typeof RED) {
  return (await scan(page, 0, whole, color)).hits
}

test('chart-drawing-parity-settings-copy-undo-hide', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await expect(treeRows(page)).toHaveCount(1)
  const thin = await thickness(page, BLUE)
  expect(thin).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)

  // 双击线开设置窗（照 TradingView 双击画图）：样式页的线换成红色、4px。
  const box = await hoverPlot(page, 300, 185)
  await page.mouse.dblclick(box.x + 300, box.y + 185)
  const dialog = page.getByRole('dialog', { name: '趋势线' })
  await expect(dialog).toBeVisible()
  // 点色块后弹层收起（照编辑条的颜色面板），粗细再开一次挑。
  const line = dialog.getByRole('button', { name: /的线$/ }).first()
  await line.click()
  await page.getByRole('button', { name: '#F23645', exact: true }).click()
  await expect(page.getByRole('radio', { name: '4px', exact: true })).toHaveCount(0)
  await line.click()
  await page.getByRole('radio', { name: '4px', exact: true }).click()
  await page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(0)
  expect(await thickness(page, RED)).toBeGreaterThan(thin * 1.5)

  // Ctrl+C、Ctrl+V：粘贴出来一条（落在同样的时间和价格上），对象树多一行。
  await plotClick(page, 300, 185) // 选中它
  await key(page, 'Control+KeyC')
  await key(page, 'Control+KeyV')
  await expect(treeRows(page)).toHaveCount(2)

  // Ctrl+Z：撤掉粘贴，回到一条；红线还在。
  await key(page, 'Control+KeyZ')
  await expect(treeRows(page)).toHaveCount(1)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(0)

  // 隐藏全部绘图：画布上一个红色像素也没有。
  await rail(page).getByRole('button', { name: '隐藏', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: '隐藏绘图', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)
})

test('chart-drawing-parity-eraser', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await drawTrendLine(page, { x: 150, y: 330 }, { x: 450, y: 290 }) // 中点 (300,310)
  await expect(treeRows(page)).toHaveCount(2)
  // 第二条锁上：橡皮擦擦不掉锁定的。
  await page.locator('#pane2').getByRole('button', { name: '锁定', exact: true }).nth(1).click()

  await rail(page)
    .getByRole('button', { name: /^光标：/ })
    .click()
  await page.getByRole('menuitemcheckbox', { name: '橡皮擦', exact: true }).click()
  await expect(rail(page).getByRole('button', { name: '光标：橡皮擦', exact: true })).toBeVisible()

  // 指针在绘图区里是橡皮擦（图片指针）。
  await hoverPlot(page, 300, 60)
  const cursor = await page.evaluate(() => {
    const canvases = [...document.querySelectorAll<HTMLElement>('.kc-live-chart *')]
    return canvases.map((el) => el.style.cursor).find((value) => value.includes('svg')) ?? ''
  })
  expect(cursor).toContain('data:image/svg+xml')

  const lockedBefore = (await scan(page, 0, { x0: 290, y0: 295, x1: 310, y1: 325 }, BLUE)).hits
  await plotClick(page, 300, 310)
  await expect(treeRows(page)).toHaveCount(2)
  expect((await scan(page, 0, { x0: 290, y0: 295, x1: 310, y1: 325 }, BLUE)).hits).toBe(lockedBefore)

  // 点在没锁的那条上：删掉，画布上它的像素没了；点空白处什么也不删。
  await plotClick(page, 300, 60)
  await expect(treeRows(page)).toHaveCount(2)
  await plotClick(page, 300, 185)
  await expect(treeRows(page)).toHaveCount(1)
  expect((await scan(page, 0, around, BLUE)).hits).toBe(0)

  // Ctrl+Z 撤销擦除，线回来。
  await key(page, 'Control+KeyZ')
  await expect(treeRows(page)).toHaveCount(2)
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)
})

test('chart-drawing-parity-object-tree-group', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await drawTrendLine(page, { x: 150, y: 330 }, { x: 450, y: 290 })
  await drawTrendLine(page, { x: 150, y: 60 }, { x: 450, y: 60 })
  // 现在选中第三条（刚画的）；按住 Shift 加选前两条，右键「创建分组」。
  let box = await hoverPlot(page, 300, 185)
  await page.mouse.click(box.x + 300, box.y + 185)
  await steady(page)
  box = await hoverPlot(page, 300, 310)
  await page.keyboard.down('Shift')
  await page.mouse.click(box.x + 300, box.y + 310)
  await page.keyboard.up('Shift')
  await steady(page)
  box = await hoverPlot(page, 300, 310)
  await page.mouse.click(box.x + 300, box.y + 310, { button: 'right' })
  await page.getByRole('menuitem', { name: '创建分组', exact: true }).click()
  await steady(page)

  // 对象树：一个「分组 1」，下面两条线；第三条不在组里。
  const tree = page.locator('#pane2')
  const group = tree.getByRole('group', { name: '分组 分组 1', exact: true })
  await expect(group).toBeVisible()
  await expect(group.locator('.kc-object-row[data-object]')).toHaveCount(2)
  await expect(treeRows(page)).toHaveCount(3)

  // 改名。
  await group.getByRole('button', { name: '改名', exact: true }).click()
  await tree.getByRole('textbox', { name: '分组名', exact: true }).fill('突破')
  await tree.getByRole('textbox', { name: '分组名', exact: true }).press('Enter')
  const renamed = tree.getByRole('group', { name: '分组 突破', exact: true })
  await expect(renamed).toBeVisible()

  // 整组隐藏：组里两条线的像素没了，组外那条还在。
  await renamed.locator('.kc-object-row.is-group').getByRole('button', { name: '隐藏', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, around, BLUE)).hits).toBe(0)
  expect((await scan(page, 0, { x0: 290, y0: 295, x1: 310, y1: 325 }, BLUE)).hits).toBe(0)
  expect((await scan(page, 0, { x0: 290, y0: 50, x1: 310, y1: 70 }, BLUE)).hits).toBeGreaterThan(0)

  // 解散：组没了，三条线都还在对象树里。
  await renamed.locator('.kc-object-row.is-group').getByRole('button', { name: '解散分组', exact: true }).click()
  await expect(tree.getByRole('group', { name: /^分组 / })).toHaveCount(0)
  await expect(treeRows(page)).toHaveCount(3)
})

test('chart-drawing-parity-remove-drawings-and-indicators', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await expect(treeRows(page)).toHaveCount(1)
  // 绘图栏「清除 › 删除全部绘图和指标」（照 TradingView 的 Remove 菜单）：绘图一起删掉，画布上没有它的像素。
  await rail(page).getByRole('button', { name: '清除', exact: true }).click()
  await page.getByRole('menuitem', { name: '删除全部绘图和指标', exact: true }).click()
  await steady(page)
  await expect(treeRows(page)).toHaveCount(0)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
})

test('chart-drawing-parity-ctrl-middle-click-hides-one-fib-level', async ({ page }) => {
  await openWithTree(page)
  // 回撤从 (150,280) 拉到 (450,100)：c 档在 y = 100 + 180 × c，0.5 档（绿 #4caf50）在 y = 190，0.618 档（#089981）在 y ≈ 211。
  await page
    .getByRole('button', { name: /^斐波那契/ })
    .first()
    .hover()
  await page.getByRole('menuitem', { name: /^斐波那契回撤(\s|$)/ }).click()
  await plotClick(page, 150, 280)
  await plotClick(page, 450, 100)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  await plotClick(page, 600, 360) // 取消选中，免得锚点压在档位线上
  const half = { x0: 0, y0: 186, x1: 640, y1: 194 }
  const golden = { x0: 0, y0: 207, x1: 640, y1: 215 }
  const GREEN = near('#4caf50', true)
  const MINTY = near('#089981', true)
  expect((await scan(page, 0, half, GREEN)).hits).toBeGreaterThan(0)
  const goldenBefore = (await scan(page, 0, golden, MINTY)).hits
  expect(goldenBefore).toBeGreaterThan(0)

  // 不按 Ctrl 的中键点在别处的空白：什么也不变。按住 Ctrl 中键点 0.5 那一档：只有那一档没了。
  const box = await hoverPlot(page, 300, 190)
  await page.keyboard.down('Control')
  await page.mouse.click(box.x + 300, box.y + 190, { button: 'middle' })
  await page.keyboard.up('Control')
  await steady(page)
  expect((await scan(page, 0, half, GREEN)).hits).toBe(0)
  expect((await scan(page, 0, golden, MINTY)).hits).toBeGreaterThan(goldenBefore * 0.8)
  // 图形本身还在（没被当成中键删整个绘图）。
  await expect(treeRows(page)).toHaveCount(1)
})

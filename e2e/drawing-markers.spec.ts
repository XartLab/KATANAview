// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { near, openChart, scan, steady, type Match } from './chart-pixels'

// ATAS 图上标记与高亮区（#865）：绘图栏「标记」「标签 · 高亮」两组里的十个工具。
// 断言用户看到的：单击落点后，落点周围出现该工具颜色的形状（大小、位置对得上），选中后 Delete 删掉形状就没了；
// 价格签的外框一个在落点右边、一个在左边；高亮带的边线横贯 / 竖贯整个绘图区，两条边之间的底色变了，拖把手边线跟着动。

const GROUP = { shape: '标记', text: '标签 · 高亮' }
// 机器忙的时候页面第一次加载会很慢。
test.describe.configure({ timeout: 120_000 })

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

/** 绘图栏的「标记 · 高亮」组悬停展开，挑一个工具。 */
async function pick(page: Page, name: string) {
  const group = ['圆点标记', '菱形标记', '方块标记', '上箭头标记', '下箭头标记'].includes(name)
    ? GROUP.shape
    : GROUP.text
  // 菜单有弹出动画，机器忙时点到一半菜单会换位置：整套重来。
  await expect(async () => {
    await page.getByRole('button', { name: new RegExp(`^${group}：`) }).hover()
    await page.getByRole('menuitem', { name, exact: true }).click({ timeout: 4000 })
    await expect(page.locator('.kc-chart-armed')).toContainText(name, { timeout: 1000 })
  }).toPass({ timeout: 60_000 })
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** 取消选中（选中时落点上的把手会盖住小标记），断言画出来的形状。 */
async function deselect(page: Page) {
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Escape')
  await steady(page)
}

async function deleteSelected(page: Page) {
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Delete')
  await steady(page)
}

/** 单击点一下图形选中它（这也验证了命中测试），Delete 删掉。 */
async function deleteAt(page: Page, x: number, y: number) {
  await plotClick(page, x, y)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Delete')
  await steady(page)
}

const around = (x: number, y: number, r = 30) => ({ x0: x - r, y0: y - r, x1: x + r, y1: y + r })

const SHAPES: { name: string; color: string; size: [number, number] }[] = [
  { name: '圆点标记', color: '#f5a623', size: [14, 14] },
  { name: '菱形标记', color: '#9c27b0', size: [16, 16] },
  { name: '方块标记', color: '#00bcd4', size: [14, 14] },
]

for (const shape of SHAPES) {
  test(`drawing-marker-${shape.name}`, async ({ page }) => {
    await openChart(page, { showDrawingRail: true })
    const match = near(shape.color, true)
    const box = around(300, 200)
    expect((await scan(page, 0, box, match)).hits).toBe(0)
    await pick(page, shape.name)
    await plotClick(page, 300, 200)
    // 画完工具自己放下；新画的是选中的，取消选中后才看得见整个形状。
    await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
    await deselect(page)
    // 形状以落点为中心，宽高对得上。
    const found = await scan(page, 0, box, match)
    expect(found.hits).toBeGreaterThan(100)
    expect(found.x1 - found.x0).toBeGreaterThanOrEqual(shape.size[0] - 4)
    expect(found.x1 - found.x0).toBeLessThanOrEqual(shape.size[0] + 3)
    expect(found.y1 - found.y0).toBeGreaterThanOrEqual(shape.size[1] - 4)
    expect((found.x0 + found.x1) / 2).toBeCloseTo(300, -1)
    expect((found.y0 + found.y1) / 2).toBeCloseTo(200, -1)
    // 点一下选中，Delete 删掉。
    await deleteAt(page, 300, 200)
    expect((await scan(page, 0, box, match)).hits).toBe(0)
  })
}

for (const arrow of [
  { name: '上箭头标记', color: '#089981', above: false },
  { name: '下箭头标记', color: '#cc2f3c', above: true },
]) {
  test(`drawing-marker-${arrow.name}`, async ({ page }) => {
    await openChart(page, { showDrawingRail: true })
    const match = near(arrow.color, true)
    const box = around(300, 200, 40)
    const before = (await scan(page, 0, box, match)).hits
    await pick(page, arrow.name)
    await plotClick(page, 300, 200)
    await deselect(page)
    // 上箭头尖端在落点、身子朝下；下箭头相反。
    const after = await scan(page, 0, box, match)
    expect(after.hits - before).toBeGreaterThan(150)
    await deleteAt(page, 300, arrow.above ? 190 : 210)
    expect((await scan(page, 0, box, match)).hits).toBe(before)
  })
}

async function textMark(page: Page, tool: string, color: string) {
  await openChart(page, { showDrawingRail: true })
  const match: Match = near(color, true)
  const box = { x0: 100, y0: 140, x1: 500, y1: 260 }
  expect((await scan(page, 0, box, match)).hits).toBe(0)
  await pick(page, tool)
  await plotClick(page, 300, 200)
  await deselect(page)
  return { match, box, found: await scan(page, 0, box, match) }
}

test('drawing-marker-label', async ({ page }) => {
  const { match, box, found } = await textMark(page, '标签', '#2962ff')
  // 标签的框在落点上方，宽度装得下「标签」两个字，尾巴指到落点。
  expect(found.y1).toBeGreaterThan(196)
  expect(found.y1).toBeLessThanOrEqual(202)
  expect(found.y0).toBeLessThan(180)
  expect(found.x1 - found.x0).toBeGreaterThan(30)
  expect((found.x0 + found.x1) / 2).toBeCloseTo(300, -1)
  await deleteAt(page, 300, 180)
  expect((await scan(page, 0, box, match)).hits).toBe(0)
})

test('drawing-marker-price-right', async ({ page }) => {
  const { match, box, found } = await textMark(page, '右侧价格签', '#e91e63')
  // 框在落点右边：最左的像素是尾巴尖（落点），整块往右伸出去。
  expect(found.x0).toBeLessThan(305)
  expect(found.x1).toBeGreaterThan(330)
  expect((found.y0 + found.y1) / 2).toBeCloseTo(200, -1)
  await deleteAt(page, 330, 200)
  expect((await scan(page, 0, box, match)).hits).toBe(0)
})

test('drawing-marker-price-left', async ({ page }) => {
  const { match, box, found } = await textMark(page, '左侧价格签', '#8bc34a')
  expect(found.x1).toBeGreaterThan(295)
  expect(found.x0).toBeLessThan(270)
  expect((found.y0 + found.y1) / 2).toBeCloseTo(200, -1)
  await deleteAt(page, 270, 200)
  expect((await scan(page, 0, box, match)).hits).toBe(0)
})

test('drawing-highlight-y', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  const lines = near('#2962ff', true)
  const all = { x0: 0, y0: 0, x1: 600, y1: 400 }
  expect((await scan(page, 0, all, lines)).hits).toBe(0)
  await pick(page, '价格带高亮')
  await plotClick(page, 200, 120)
  await plotClick(page, 350, 220)
  // 两条边线横贯整个绘图区，在两次单击的价格上。
  const top = await scan(page, 0, { x0: 0, y0: 112, x1: 600, y1: 128 }, lines)
  const bottom = await scan(page, 0, { x0: 0, y0: 212, x1: 600, y1: 228 }, lines)
  expect(top.x1 - top.x0).toBeGreaterThan(450)
  expect(bottom.x1 - bottom.x0).toBeGreaterThan(450)
  expect(Math.abs((top.y0 + top.y1) / 2 - 120)).toBeLessThan(3)
  expect(Math.abs((bottom.y0 + bottom.y1) / 2 - 220)).toBeLessThan(3)
  // 带子里的底色跟带子外的不一样（半透明蓝）。
  const tint = (y: number) =>
    page.evaluate((py) => {
      const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
      const k = el.width / el.getBoundingClientRect().width
      const d = el.getContext('2d')!.getImageData(Math.round(80 * k), Math.round(py * k), 1, 1).data
      return d[2] - d[0]
    }, y)
  expect(await tint(170)).toBeGreaterThan((await tint(60)) + 15)
  // 按住上边线拖：这条边跟着价格动，下边不动。
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  const edgeX = 150
  await page.mouse.move(box.x + edgeX, box.y + 120)
  await page.mouse.down()
  await page.mouse.move(box.x + edgeX, box.y + 90, { steps: 4 })
  await page.mouse.up()
  await steady(page)
  const moved = await scan(page, 0, { x0: 0, y0: 82, x1: 600, y1: 98 }, lines)
  expect(Math.abs((moved.y0 + moved.y1) / 2 - 90)).toBeLessThan(3)
  expect((await scan(page, 0, { x0: 0, y0: 112, x1: 600, y1: 128 }, lines)).hits).toBe(0)
  expect((await scan(page, 0, { x0: 0, y0: 212, x1: 600, y1: 228 }, lines)).hits).toBeGreaterThan(400)
  await deleteSelected(page)
  expect((await scan(page, 0, all, lines)).hits).toBe(0)
})

test('drawing-highlight-x', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  const lines = near('#ff9800', true)
  const all = { x0: 0, y0: 0, x1: 600, y1: 400 }
  expect((await scan(page, 0, all, lines)).hits).toBe(0)
  await pick(page, '时间带高亮')
  await plotClick(page, 200, 150)
  await plotClick(page, 380, 250)
  // 两条边线竖贯整个绘图区，在两次单击的时间上。
  const left = await scan(page, 0, { x0: 192, y0: 0, x1: 208, y1: 400 }, lines)
  const right = await scan(page, 0, { x0: 372, y0: 0, x1: 388, y1: 400 }, lines)
  expect(left.y1 - left.y0).toBeGreaterThan(250)
  expect(right.y1 - right.y0).toBeGreaterThan(250)
  expect(Math.abs((left.x0 + left.x1) / 2 - 200)).toBeLessThan(6)
  expect(Math.abs((right.x0 + right.x1) / 2 - 380)).toBeLessThan(6)
  await deleteSelected(page)
  expect((await scan(page, 0, all, lines)).hits).toBe(0)
})

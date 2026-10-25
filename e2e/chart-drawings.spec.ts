// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import type { DrawingKind } from '@katanaview/chart'
import { OVERLAY_SPECS } from '../packages/chart/src/drawings/specs'
import { DRAWING_GROUPS, MEASURE_GROUP } from '../src/panels/chart/drawings'
import { near, openChart, scan, steady } from './chart-pixels'

// 绘图工具（#156）：绘图栏拿起工具，在图上单击落点画出来；选中后 Delete 删掉，Esc 放下工具。
// 绘图的默认颜色是 TradingView 出厂的蓝（#2962ff），画在主层画布上；K 线、网格、坐标轴都不是这个颜色。

const BLUE = near('#2962ff', true)

async function plotClick(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + x, box.y + y)
  await steady(page)
}

test('chart-drawing-trend-line', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  const around = { x0: 290, y0: 170, x1: 310, y1: 200 }
  expect((await scan(page, 0, around, BLUE)).hits).toBe(0)

  // 绘图栏的工具组悬停展开，从菜单里挑趋势线（菜单随之收起）。
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toContainText('单击图表落点')
  await plotClick(page, 150, 250)
  await plotClick(page, 450, 120)
  // 画完工具自己放下，线画在两点之间（中点附近有蓝色像素）。
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)

  // 新画的线是选中的：Delete 删掉。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Delete')
  await steady(page)
  expect((await scan(page, 0, around, BLUE)).hits).toBe(0)
})

test('chart-drawing-horizontal-line', async ({ page }) => {
  // Alt+H 拿起水平线，单击一下就画好，横贯整个绘图区；Esc 先取消选中，再按什么也不删。
  await openChart(page)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+KeyH')
  await expect(page.locator('.kc-chart-armed')).toContainText('水平线')
  await plotClick(page, 300, 200)
  const line = await scan(page, 0, { x0: 0, y0: 190, x1: 600, y1: 210 }, BLUE)
  expect(line.x1 - line.x0).toBeGreaterThan(500)

  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Delete')
  await steady(page)
  expect((await scan(page, 0, { x0: 0, y0: 190, x1: 600, y1: 210 }, BLUE)).hits).toBeGreaterThan(0)
})

// 绘图栏里每一个能画的工具（#1037）：经绘图栏的菜单选工具，按引擎要的点数在图上点，画完工具自己放下；
// 主层画布上这块区域出现了新像素，对象树里多了一项（名字是工具名）。清单（src/panels/chart/drawings.ts）里加一个工具就多一个用例（「文本」要行内编辑，留给 #1038），
// 去掉一个对应的用例就没了；这里不抄清单，所以清单里的工具画不出来，用例就红。
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 按点数摆在绘图区里的落点（CSS 像素，相对图表）：横向铺开，纵向高低交错，点与点之间都离得够远。 */
function placements(count: number): { x: number; y: number }[] {
  if (count === 1) return [{ x: 300, y: 200 }]
  const ys = [250, 120, 230, 110, 240, 100, 220]
  return Array.from({ length: count }, (_, at) => ({ x: 120 + (at * 340) / (count - 1), y: ys[at % ys.length] }))
}

/** 主层画布上这块区域（CSS 像素）此刻的像素，存在页面里，之后 changed 比对。 */
const remember = (page: Page, box: { x0: number; y0: number; x1: number; y1: number }) =>
  page.evaluate((area) => {
    const canvas = document.querySelectorAll<HTMLCanvasElement>('#pane .kc-live-chart canvas')[0]
    const scale = canvas.width / canvas.getBoundingClientRect().width
    const read = () =>
      canvas
        .getContext('2d')!
        .getImageData(
          Math.round(area.x0 * scale),
          Math.round(area.y0 * scale),
          Math.round((area.x1 - area.x0) * scale),
          Math.round((area.y1 - area.y0) * scale),
        ).data
    ;(window as unknown as { before: Uint8ClampedArray }).before = read()
    ;(window as unknown as { read: typeof read }).read = read
  }, box)
const changed = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { before: Uint8ClampedArray; read: () => Uint8ClampedArray }
    const now = w.read()
    let count = 0
    for (let at = 0; at < now.length; at += 4) {
      if (now[at] !== w.before[at] || now[at + 1] !== w.before[at + 1] || now[at + 2] !== w.before[at + 2]) count++
    }
    return count
  })

// 用例按引擎的种类来，不按清单来：点几下就落的种类（不是手绘、变长折线、文字，也不是图片、表格）每种一个用例，
// 到绘图栏里按 kind 找这个工具；清单里少了哪种，对应的用例就红。font-icon 要先在图标选择器里选图标，留给 #1041。
const rail = [...DRAWING_GROUPS, MEASURE_GROUP]
const needsMore = (spec: (typeof OVERLAY_SPECS)[DrawingKind]) =>
  spec.variableLength || spec.freehand || spec.textEditable || ['image', 'table', 'font-icon'].includes(spec.kind)
for (const spec of Object.values(OVERLAY_SPECS).filter((item) => !needsMore(item))) {
  test(`chart-drawing-tool-${spec.kind}`, async ({ page }) => {
    const group = rail.find((item) => item.tools.some((candidate) => candidate.kind === spec.kind))
    const tool = group?.tools.find((candidate) => candidate.kind === spec.kind)
    expect(tool, `绘图栏清单里没有 ${spec.kind}`).toBeDefined()
    if (!group || !tool) return
    await openChart(page, { showDrawingRail: true })

    const points = placements(spec.pointCount)
    const xs = points.map((point) => point.x)
    const ys = points.map((point) => point.y)
    await remember(page, {
      x0: Math.max(0, Math.min(...xs) - 50),
      y0: Math.max(0, Math.min(...ys) - 50),
      x1: Math.min(560, Math.max(...xs) + 50),
      y1: Math.min(340, Math.max(...ys) + 50),
    })

    await page
      .getByRole('button', { name: new RegExp(`^${escape(group.name)}：`) })
      .first()
      .hover()
    await page.getByRole('menuitem', { name: new RegExp(`^${escape(tool.name)}(\\s|$)`) }).click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(page.locator('.kc-chart-armed')).toContainText('单击图表落点')
    for (const point of points) await plotClick(page, point.x, point.y)

    // 点够了工具自己放下；图上多了像素，对象树里多了一项。
    await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
    expect(await changed(page)).toBeGreaterThan(0)
    // 对象树（图表菜单里的「对象树…」）的绘图一栏里多了这一项。
    const box = (await page.locator('.kc-live-chart').boundingBox())!
    await page.mouse.click(box.x + 520, box.y + 40, { button: 'right' })
    await page.getByRole('menuitem', { name: '对象树…' }).click()
    const tree = page.getByRole('dialog', { name: '对象树' }).getByRole('region', { name: '绘图' })
    await expect(tree.getByRole('button', { name: tool.name, exact: true })).toHaveCount(1)
  })
}

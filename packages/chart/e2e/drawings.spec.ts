// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open } from './support'

// 绘图层的手势，用真实鼠标和键盘走一遍：按住画（画笔）、双击结束（折线）、Shift 约束角度。
// 接法跟应用一样：单击与双击由宿主从 subscribeClick / subscribeDblClick 转给层，Shift 层自己听窗口按键。

test.beforeEach(async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const chart = window.harness.chart!
    const layer = window.harness.drawingLayer({
      onChange: () => {},
      onToolDone: () => {},
      timeZone: () => 'UTC',
    })
    chart.attachPrimitive(layer)
    chart.subscribeClick((event) => layer.click({ x: event.x, y: event.y }))
    chart.subscribeDblClick((event) => layer.doubleClick({ x: event.x, y: event.y }))
    Object.assign(window, { layer })
  })
})

type Layer = ReturnType<Window['harness']['drawingLayer']>
const layerOf = (page: Page) => ({
  arm: (kind: string) =>
    page.evaluate((kind) => (window as unknown as { layer: Layer }).layer.setTool(kind as never), kind),
  drawings: () =>
    page.evaluate(() =>
      (window as unknown as { layer: Layer }).layer.drawings().map((d) => ({ kind: d.kind, points: d.points })),
    ),
})

/** 主图画布（窗格内 CSS 像素相对它的左上角）。 */
const pane = (page: Page) =>
  page
    .locator('canvas')
    .nth(1)
    .boundingBox()
    .then((box) => box!)

/** 整张图（设备像素）里 (x, y) 一带 radius 内有多少个跟 before 不同的像素。 */
async function changedNear(page: Page, before: number[], points: { x: number; y: number }[]) {
  return page.evaluate(
    ({ before, points }) => {
      const canvas = window.harness.chart!.screenshot()
      const dpr = window.devicePixelRatio
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let changed = 0
      points.forEach((point, index) => {
        const x = Math.round(point.x * dpr)
        const y = Math.round(point.y * dpr)
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const at = ((y + dy) * canvas.width + (x + dx)) * 4
            const was = index * 25 * 4 + ((dy + 2) * 5 + dx + 2) * 4
            if (
              Math.abs(data[at] - before[was]) +
                Math.abs(data[at + 1] - before[was + 1]) +
                Math.abs(data[at + 2] - before[was + 2]) >
              24
            )
              changed++
          }
      })
      return changed
    },
    { before, points },
  )
}

async function snapshot(page: Page, points: { x: number; y: number }[]) {
  return page.evaluate((points) => {
    const canvas = window.harness.chart!.screenshot()
    const dpr = window.devicePixelRatio
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    const out: number[] = []
    for (const point of points) {
      const x = Math.round(point.x * dpr)
      const y = Math.round(point.y * dpr)
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const at = ((y + dy) * canvas.width + (x + dx)) * 4
          out.push(data[at], data[at + 1], data[at + 2], 0)
        }
    }
    return out
  }, points)
}

test('画笔：按住拖出一条线，松手落下，路径上的像素变了', async ({ page }) => {
  const box = await pane(page)
  const path = Array.from({ length: 21 }, (_, i) => ({ x: 200 + i * 10, y: 200 + Math.sin(i / 3) * 40 }))
  const before = await snapshot(page, path)
  await layerOf(page).arm('brush')
  await page.mouse.move(box.x + path[0].x, box.y + path[0].y)
  await page.mouse.down()
  for (const p of path.slice(1)) await page.mouse.move(box.x + p.x, box.y + p.y, { steps: 3 })
  // 没松手之前还在预览，没落下。
  expect(await layerOf(page).drawings()).toEqual([])
  await page.mouse.up()
  const drawings = await layerOf(page).drawings()
  expect(drawings).toHaveLength(1)
  expect(drawings[0].kind).toBe('brush')
  expect(drawings[0].points.length).toBeGreaterThan(20)
  await page.evaluate(() => window.harness.frames(3))
  expect(await changedNear(page, before, path)).toBeGreaterThan(path.length * 4)
})

test('折线：点三下、双击后落下三个顶点', async ({ page }) => {
  const box = await pane(page)
  const points = [
    { x: 200, y: 250 },
    { x: 300, y: 150 },
    { x: 400, y: 250 },
  ]
  await layerOf(page).arm('polyline')
  for (const p of points) await page.mouse.click(box.x + p.x, box.y + p.y)
  // 点到最后一个顶点之前都不算画完（前两次点击间隔太近会被当成双击，所以隔开）。
  expect(await layerOf(page).drawings()).toEqual([])
  await page.mouse.dblclick(box.x + 400, box.y + 250)
  const drawings = await layerOf(page).drawings()
  expect(drawings).toHaveLength(1)
  expect(drawings[0].kind).toBe('polyline')
  expect(drawings[0].points).toHaveLength(3)
})

test('Shift 落趋势线：角度是 45° 的倍数', async ({ page }) => {
  const box = await pane(page)
  const angle = async (shift: boolean) => {
    await page.evaluate(() => (window as unknown as { layer: Layer }).layer.setDrawings([]))
    await layerOf(page).arm('trend-line')
    if (shift) await page.keyboard.down('Shift')
    await page.mouse.click(box.x + 200, box.y + 250)
    await page.mouse.click(box.x + 420, box.y + 130)
    if (shift) await page.keyboard.up('Shift')
    return page.evaluate(() => {
      const chart = window.harness.chart!
      const line = (window as unknown as { layer: Layer }).layer.drawings()[0]
      const [a, b] = line.points.map((p) => {
        const index = window.harness.history.findIndex((bar) => bar.time / 1000 === p.time)
        return { x: chart.logicalToCoordinate(index)!, y: chart.priceToCoordinate(p.price)! }
      })
      return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI / 45
    })
  }
  const free = await angle(false)
  expect(Math.abs(free - Math.round(free))).toBeGreaterThan(0.05)
  const snapped = await angle(true)
  expect(Math.abs(snapped - Math.round(snapped))).toBeLessThan(0.02)
})

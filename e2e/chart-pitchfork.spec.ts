// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import './source-locale'
import { DRAWING_GROUPS } from '../src/panels/chart/drawings'
import { openChart, steady } from './chart-pixels'

// 叉子线家族与叉子扇（#682）：从绘图栏拿起工具，在图上点三下画出来。主层画布上新出现的不透明像素里，
// 中线是画图颜色（TradingView 出厂的红 #f23645），系数 1 的两条边线是蓝（#2962ff）：在画柄右边的一列里，
// 中线一条、蓝线上下各一条。四种叉子线的中线起点各不相同（Original 在 P0，Schiff 在 P0 那根柱上取 P0、P1 价格的一半，
// 修正 Schiff 在 P0、P1 的中点，内部叉子线在 P1、P2 的中点），画出来的红线最左端两两离得开。
// 只数这次画图改过的像素：K 线的跌色也是 #f23645，涨色跟 0.5 档的绿一样，不比对之前的画面会把 K 线算进去。

const MEDIAN = [0xf2, 0x36, 0x45]
const SIDE = [0x29, 0x62, 0xff]
// 三个落点（CSS 像素，相对图表）：P1、P2 在同一列，画柄是竖线，中线的起点不会跟画柄混在一起。
const P0 = { x: 140, y: 260 }
const P1 = { x: 330, y: 110 }
const P2 = { x: 330, y: 210 }
// 画柄右边看的一列：五种工具的中线与两条边线都从这一列穿过。
const COLUMN = 380
const AREA = { x0: 0, y0: 0, x1: 560, y1: 340 }

const TOOLS = [
  { kind: 'pitchfork', name: '干草叉', start: P0 },
  { kind: 'schiff-pitchfork', name: '希夫干草叉', start: { x: P0.x, y: (P0.y + P1.y) / 2 } },
  {
    kind: 'modified-schiff-pitchfork',
    name: '改良希夫干草叉',
    start: { x: (P0.x + P1.x) / 2, y: (P0.y + P1.y) / 2 },
  },
  { kind: 'inside-pitchfork', name: '内部干草叉', start: { x: P1.x, y: (P1.y + P2.y) / 2 } },
  { kind: 'pitchfan', name: 'Pitchfan', start: P0 },
] as const

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

async function pick(page: Page, kind: string) {
  const group = DRAWING_GROUPS.find((item) => item.tools.some((tool) => tool.kind === kind))!
  const tool = group.tools.find((item) => item.kind === kind)!
  await page
    .getByRole('button', { name: new RegExp(`^${escape(group.title())}：`) })
    .first()
    .hover()
  await page.getByRole('menuitem', { name: new RegExp(`^${escape(tool.name)}(\\s|$)`) }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toContainText('单击图表落点')
}

async function plotClick(page: Page, point: { x: number; y: number }) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + point.x, box.y + point.y)
  await steady(page)
}

/** 记下主层画布此刻的像素，之后 drawn 只看变了的。 */
const remember = (page: Page) =>
  page.evaluate((area) => {
    const canvas = document.querySelectorAll<HTMLCanvasElement>('#pane .kc-live-chart canvas')[0]
    const scale = canvas.width / canvas.getBoundingClientRect().width
    ;(window as unknown as { before: Uint8ClampedArray }).before = canvas
      .getContext('2d')!
      .getImageData(0, 0, Math.round(area.x1 * scale), Math.round(area.y1 * scale)).data
  }, AREA)

/** 这次画图新出现的、接近某色的不透明像素（CSS 像素坐标）；rgb 给 null 是任何颜色、跟之前差得明显（某一通道差 24 以上）的像素。 */
const drawn = (page: Page, rgb: number[] | null) =>
  page.evaluate(
    ({ area, rgb }) => {
      const canvas = document.querySelectorAll<HTMLCanvasElement>('#pane .kc-live-chart canvas')[0]
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const width = Math.round(area.x1 * scale)
      const now = canvas.getContext('2d')!.getImageData(0, 0, width, Math.round(area.y1 * scale)).data
      const before = (window as unknown as { before: Uint8ClampedArray }).before
      const out: [number, number][] = []
      for (let at = 0; at < now.length; at += 4) {
        const same = now[at] === before[at] && now[at + 1] === before[at + 1] && now[at + 2] === before[at + 2]
        const near = rgb
          ? [0, 1, 2].every((c) => Math.abs(now[at + c] - rgb[c]) <= 8) && now[at + 3] === 255
          : [0, 1, 2].some((c) => Math.abs(now[at + c] - before[at + c]) >= 24)
        if (!same && near) out.push([((at / 4) % width) / scale, Math.floor(at / 4 / width) / scale])
      }
      return out
    },
    { area: AREA, rgb },
  )

/** 一列（±3 像素）里的像素按纵向连成段，返回每段的中心 y。 */
function runsAt(points: [number, number][], x: number): number[] {
  const ys = [...new Set(points.filter(([px]) => Math.abs(px - x) <= 3).map(([, py]) => Math.round(py)))].sort(
    (a, b) => a - b,
  )
  const runs: number[][] = []
  for (const y of ys) {
    const last = runs.at(-1)
    if (last && y - last[last.length - 1] <= 2) last.push(y)
    else runs.push([y])
  }
  return runs.map((run) => (run[0] + run[run.length - 1]) / 2)
}

/** 中线的起点：画柄那一列（±6 像素）以外最左边的红像素；叉子扇的各条射线都从 P0 出发，起点附近几条线叠在一起，中线那一条的红色被邻线盖住，改取所有射线最左的点（apex）。 */
function medianStart(points: [number, number][]) {
  const off = points.filter(([x]) => Math.abs(x - P1.x) > 6)
  const left = Math.min(...off.map(([x]) => x))
  const ys = off.filter(([x]) => x - left <= 2).map(([, y]) => y)
  return { x: left, y: ys.reduce((sum, y) => sum + y, 0) / ys.length }
}

async function draw(page: Page, kind: string) {
  await remember(page)
  await pick(page, kind)
  for (const point of [P0, P1, P2]) await plotClick(page, point)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  // 取消选中（锚点不画），指针挪出绘图区。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Escape')
  await page.mouse.move(0, 0)
  await steady(page)
  return { median: await drawn(page, MEDIAN), side: await drawn(page, SIDE) }
}

/** 这种工具的中线起点应该落在哪（内部叉子线的起点在 P1、P2 中点，横向吸到 K 线中心，留 6 像素）。 */
const expectedStart = (tool: (typeof TOOLS)[number]) =>
  tool.kind === 'inside-pitchfork' ? { x: tool.start.x + 6, y: tool.start.y } : tool.start

for (const tool of TOOLS) {
  test(`chart-pitchfork-${tool.kind}`, async ({ page }) => {
    await openChart(page, { showDrawingRail: true })
    const { median, side } = await draw(page, tool.kind)
    // 画柄右边那一列：一条红中线，上下各一条蓝边线。
    const mid = runsAt(median, COLUMN)
    expect(mid, '中线').toHaveLength(1)
    const sides = runsAt(side, COLUMN)
    expect(
      sides.filter((y) => y < mid[0] - 4),
      '上边线',
    ).toHaveLength(1)
    expect(
      sides.filter((y) => y > mid[0] + 4),
      '下边线',
    ).toHaveLength(1)
    // 中线从这种工具自己的起点画起（落点吸到 K 线中心，横向留几像素的余量）。
    const start = medianStart(tool.kind === 'pitchfan' ? await drawn(page, null) : median)
    const expected = expectedStart(tool)
    expect(Math.abs(start.x - expected.x), `中线起点 x ${start.x}`).toBeLessThan(12)
    expect(Math.abs(start.y - expected.y), `中线起点 y ${start.y}`).toBeLessThan(12)
    if (tool.kind === 'pitchfan') return
    // 四种叉子线（不含扇形）的中线起点两两相距 30 像素以上。原来一条用例把四种依次画在同一张图上、量完删掉再画下一种
    // （chart-pitchfork-median-starts-differ，单 worker 安静跑 19 秒），现在每种各量自己：实测起点与另外三种的预期起点比。
    // 实测与自己的预期差不到 12 像素（上面），预期两两相距 75 像素以上，所以实测之间必然离得开，并且不依赖其他用例（#1401）。
    for (const other of TOOLS.filter((item) => item.kind !== 'pitchfan' && item.kind !== tool.kind)) {
      const there = expectedStart(other)
      expect(Math.hypot(start.x - there.x, start.y - there.y), `${tool.kind} 与 ${other.kind}`).toBeGreaterThan(30)
    }
    // 点中线选中、Delete 删掉：整条叉子线都没了。
    await plotClick(page, { x: COLUMN, y: mid[0] })
    await page.locator('.kc-chart-plot').focus()
    await page.keyboard.press('Delete')
    await page.mouse.move(0, 0)
    await steady(page)
    expect(await drawn(page, MEDIAN), `${tool.kind} 删掉了`).toHaveLength(0)
  })
}

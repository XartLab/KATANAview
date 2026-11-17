// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import type { DrawingKind } from '@katanaview/chart'
import { OVERLAY_SPECS } from '../packages/chart/src/drawings/specs'
import { computeStudy, studyDef } from '../packages/chart/src/studies/registry'
import { menuSettled } from './menu-settled'
import './source-locale'
import { DRAWING_GROUPS, MEASURE_GROUP } from '../src/panels/chart/drawings'
import {
  change,
  expectSame,
  near,
  openChart,
  remember as rememberCanvas,
  scan,
  type Scan,
  steady,
} from './chart-pixels'
import { SIM1, openPanel } from './support'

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

// 文字类图形的行内编辑（#1038）：落点时开编辑框，Enter 确认、Shift+Enter 换行、Esc 收场、失焦确认；双击已有的改字。
// 文字默认是 TradingView 出厂的蓝（#2962ff），画在主层画布上，所以数蓝色像素就是数画出来的字。

async function pickText(page: Page, tool: string) {
  await page.getByRole('button', { name: /^文本：/ }).hover()
  await page.getByRole('menuitem', { name: tool, exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** 对象树里列出的绘图名（Alt+Shift+O 打开）。 */
async function objectNames(page: Page) {
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Alt+Shift+KeyO')
  const dialog = page.getByRole('dialog', { name: '对象树' })
  await expect(dialog).toBeVisible()
  const names = await dialog.locator('.kc-object-row[data-object^="dw_"] .kc-object-name').allInnerTexts()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  return names
}

const TEXT_AREA = { x0: 290, y0: 180, x1: 420, y1: 230 }

test('chart-drawing-text-edit', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  expect((await scan(page, 0, TEXT_AREA, BLUE)).hits).toBe(0)

  // 选「文本」点图：编辑框开在落点上，打「ABC」回车，画布出现字的像素，对象树多一项。
  await pickText(page, '文本')
  await plotClick(page, 300, 200)
  const editor = page.getByRole('textbox', { name: '文字' })
  await expect(editor).toBeFocused()
  const box = (await editor.boundingBox())!
  const plot = (await page.locator('.kc-live-chart').boundingBox())!
  // 编辑框贴着落点：左边在落点处，第一行字落在落点这一行上。
  expect(Math.abs(box.x - (plot.x + 300))).toBeLessThan(2)
  expect(Math.abs(box.y - (plot.y + 200))).toBeLessThan(3)
  await page.keyboard.type('ABC')
  await page.keyboard.press('Enter')
  await expect(editor).toHaveCount(0)
  await steady(page)
  expect((await scan(page, 0, TEXT_AREA, BLUE)).hits).toBeGreaterThan(20)
  expect(await objectNames(page)).toEqual(['文本'])

  // 双击它改成「XYZ」：编辑框里是原来的字；改完回车，画布上的字像素换了一批。
  const before = await scan(page, 0, TEXT_AREA, BLUE)
  await page.mouse.dblclick(plot.x + (before.x0 + before.x1) / 2, plot.y + (before.y0 + before.y1) / 2)
  await expect(editor).toBeFocused()
  await expect(editor).toHaveValue('ABC')
  await page.keyboard.press('Control+KeyA')
  await page.keyboard.type('XYZ')
  await page.keyboard.press('Enter')
  await steady(page)
  const after = await scan(page, 0, TEXT_AREA, BLUE)
  expect(after.hits).toBeGreaterThan(20)
  expect(after.hits).not.toBe(before.hits)
  expect(await objectNames(page)).toEqual(['文本'])
})

test('chart-drawing-text-escape', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  // 一个字没打就按 Esc：不留空图形，对象树里没有它。
  await pickText(page, '注释')
  await plotClick(page, 300, 200)
  await plotClick(page, 380, 160)
  const editor = page.getByRole('textbox', { name: '便签内容' })
  await expect(editor).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  expect(await objectNames(page)).toEqual([])

  // 已有的文字，改了又按 Esc：放弃这次改动。
  await pickText(page, '文本')
  await plotClick(page, 300, 200)
  await page.keyboard.type('ABC')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('def')
  await expect(page.getByRole('textbox', { name: '文字' })).toHaveValue('ABC\ndef')
  await page.keyboard.press('Enter')
  await steady(page)
  const plot = (await page.locator('.kc-live-chart').boundingBox())!
  const ink = await scan(page, 0, TEXT_AREA, BLUE)
  const middle = { x: plot.x + (ink.x0 + ink.x1) / 2, y: plot.y + (ink.y0 + ink.y1) / 2 }
  await page.mouse.dblclick(middle.x, middle.y)
  const again = page.getByRole('textbox', { name: '文字' })
  await expect(again).toHaveValue('ABC\ndef')
  await page.keyboard.type('zzz')
  await page.keyboard.press('Escape')
  await expect(again).toHaveCount(0)
  await page.mouse.dblclick(middle.x, middle.y)
  await expect(again).toHaveValue('ABC\ndef')
})

test('chart-drawing-text-blur', async ({ page }) => {
  // 失焦确认：打了字，点到图上别处，字留下。
  await openChart(page, { showDrawingRail: true })
  await pickText(page, '文本')
  await plotClick(page, 300, 200)
  await page.keyboard.type('ABC')
  await plotClick(page, 500, 330)
  await expect(page.getByRole('textbox', { name: '文字' })).toHaveCount(0)
  await steady(page)
  // 落点处原来是 0；字形的像素个数随机器的字体光栅化变，ABC 在这台机器上是 18 个（#1850）。
  expect((await scan(page, 0, TEXT_AREA, BLUE)).hits).toBeGreaterThan(10)
})

// 表格（#1038）：落一个 3×3 的表，点已选中表格的一格编辑，Tab 换格，上方的小按钮增删行列。
// 表格文字默认 #dbdbdb，画在主层画布上；存档里的单元格从面板收到的 drawings 动作里读。

type Saved = {
  kind: string
  points?: unknown[]
  text?: string
  style: { tableCells?: string[][] }
  image?: { name: string }
}
const saved = (page: Page) =>
  page.evaluate(() => {
    const last = window.panelHarness.actions.filter((action) => action.type === 'drawings').at(-1)
    return (last && 'drawings' in last ? last.drawings : []) as unknown as Saved[]
  })

test('chart-drawing-table', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  const FIRST_CELL = { x0: 152, y0: 122, x1: 268, y1: 150 }
  const SECOND_CELL = { x0: 272, y0: 122, x1: 388, y1: 150 }
  const INK = near('#dbdbdb', true)
  await pickText(page, '表格')
  await plotClick(page, 150, 120)
  expect((await scan(page, 0, FIRST_CELL, INK)).hits).toBe(0)

  // 点第一格：编辑框盖在那一格上，打「Q1」，Tab 到下一格再打「Q2」，回车。
  await plotClick(page, 200, 135)
  const cell = page.getByRole('textbox', { name: '表格单元格' })
  await expect(cell).toBeFocused()
  const plot = (await page.locator('.kc-live-chart').boundingBox())!
  const box = (await cell.boundingBox())!
  expect(Math.abs(box.x - (plot.x + 150))).toBeLessThan(3)
  expect(Math.abs(box.y - (plot.y + 120))).toBeLessThan(3)
  expect(box.width).toBeGreaterThan(100)
  await page.keyboard.type('Q1')
  await page.keyboard.press('Tab')
  await expect(cell).toBeFocused()
  await page.keyboard.type('Q2')
  await page.keyboard.press('Enter')
  await expect(cell).toHaveCount(0)
  await steady(page)
  // 落字前两格都是 0；「Q1」「Q2」各占 9 个左右的像素（这台机器，#1850）。
  expect((await scan(page, 0, FIRST_CELL, INK)).hits).toBeGreaterThan(4)
  expect((await scan(page, 0, SECOND_CELL, INK)).hits).toBeGreaterThan(4)
  expect((await saved(page))[0].style.tableCells?.[0]).toEqual(['Q1', 'Q2', ''])

  // 改一个单元格的文字：再点第一格，换成「Z9」，失焦确认。
  await plotClick(page, 200, 135)
  await expect(cell).toHaveValue('Q1')
  await page.keyboard.press('Control+KeyA')
  await page.keyboard.type('Z9')
  await plotClick(page, 500, 330)
  await expect(cell).toHaveCount(0)
  expect((await saved(page))[0].style.tableCells?.[0]).toEqual(['Z9', 'Q2', ''])

  // 增删行列：点空白处取消了选中，先点一下选中表格，再点第一格；插一列（4 列），再插一行，再删掉当前行。
  await plotClick(page, 200, 135)
  await plotClick(page, 200, 135)
  await page.getByRole('button', { name: '插入列', exact: true }).click()
  expect((await saved(page))[0].style.tableCells).toEqual([
    ['Z9', '', 'Q2', ''],
    ['', '', '', ''],
    ['', '', '', ''],
  ])
  await plotClick(page, 200, 135)
  await page.getByRole('button', { name: '插入行', exact: true }).click()
  expect((await saved(page))[0].style.tableCells).toHaveLength(4)
  await plotClick(page, 200, 135)
  await page.getByRole('button', { name: '删除行', exact: true }).click()
  // 活动格还是第一行第一格，所以删掉的是写着「Z9」「Q2」的那一行，剩下的都是空的。
  const left = (await saved(page))[0].style.tableCells!
  expect(left).toHaveLength(3)
  expect(left.flat().every((text) => text === '')).toBe(true)
})

// 图片（#1038）：拿起「图片」工具开对话框，选文件、确定，图落在图中央；图存成 data URL 随图形进存档。

// 2×2 的纯红 PNG（255, 0, 0）。
const RED_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==',
  'base64',
)

test('chart-drawing-image', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  const CENTRE = { x0: 250, y0: 150, x1: 350, y1: 250 }
  const RED = near('#ff0000', true)
  expect((await scan(page, 0, CENTRE, RED)).hits).toBe(0)

  await pickText(page, '图片')
  const dialog = page.getByRole('dialog', { name: '图片' })
  await expect(dialog).toBeVisible()
  // 没选图就确定：提示，不关。
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('请先选一张图片')
  // 不是图片的文件：拒收。
  await dialog
    .locator('input[type=file]')
    .setInputFiles({ name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') })
  await expect(dialog.getByRole('alert')).toContainText('JPG')
  await dialog.locator('input[type=file]').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: RED_PNG })
  await expect(dialog.getByRole('img', { name: '已选的图片' })).toBeVisible()
  await dialog.getByRole('button', { name: '确定', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  await steady(page)

  // 图在图中央，画布对应位置有红色像素（新放的图是选中的，四个角的锚点盖在这 2×2 的图上，先取消选中）；存档里带的是 data URL。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Escape')
  await steady(page)
  const red = await scan(page, 0, CENTRE, RED)
  expect(red.hits).toBeGreaterThan(0)
  expect(Math.abs((red.x0 + red.x1) / 2 - 300)).toBeLessThan(60)
  expect(Math.abs((red.y0 + red.y1) / 2 - 200)).toBeLessThan(60)
  const [image] = await saved(page)
  expect(image.kind).toBe('image')
  expect(image.image?.name).toBe(`data:image/png;base64,${RED_PNG.toString('base64')}`)
  expect(await objectNames(page)).toEqual(['图片'])

  // 点一下选中它再删掉：红色像素没了。
  await plotClick(page, red.x0 + 0.5, red.y0 + 0.5)
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Delete')
  await steady(page)
  expect((await scan(page, 0, CENTRE, RED)).hits).toBe(0)
})

test('chart-drawing-image-cancel', async ({ page }) => {
  // 取消：对话框关了，工具放下，不留图形。
  await openChart(page, { showDrawingRail: true })
  await pickText(page, '图片')
  const dialog = page.getByRole('dialog', { name: '图片' })
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  expect(await objectNames(page)).toEqual([])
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

// 用例按引擎的种类来，不按清单来：能在绘图栏里画的种类每种一个用例（点几下就落的、按住画的画笔类、双击结束的折线类），
// 到绘图栏里按 kind 找这个工具；清单里少了哪种，对应的用例就红。文字类、图片、表格各有专门的用例，font-icon 要先在字形面板里挑图标，它的用例在下面（chart-drawing-emoji、chart-drawing-icon-tab）。
const rail = [...DRAWING_GROUPS, MEASURE_GROUP]
// 已有专门用例的种类不在这里再画一遍（#2132）：那些用例同样从绘图栏按名字拿起工具、落点，再断言这种图形自己的像素或存档，
// 比这里的「像素变了、对象树多一项」严；绘图栏里少了它，专门的用例照样红。对象树用工具名由 src/panels/chart/object-rows.test.ts 测。
// 新加的种类默认还走这里的通用用例；给它写了专门用例再加进这张表。
const COVERED_ELSEWHERE: ReadonlySet<DrawingKind> = new Set<DrawingKind>([
  // e2e/chart-patterns.spec.ts
  'xabcd-pattern',
  'cypher-pattern',
  'head-and-shoulders',
  'abcd-pattern',
  'triangle-pattern',
  'three-drives-pattern',
  // e2e/chart-fib-tools.spec.ts
  'fib-time-zone',
  'trend-based-fib-time',
  'fib-channel',
  'fib-circles',
  'fib-spiral',
  'fib-speed-resistance-arcs',
  'fib-wedge',
  // e2e/chart-channels.spec.ts
  'flat-top-bottom',
  'disjoint-channel',
  'regression-trend',
  // e2e/chart-measure.spec.ts
  'price-range',
  'date-range',
  // e2e/drawing-markers.spec.ts
  'marker-dot',
  'marker-diamond',
  'marker-square',
  'arrow-mark-up',
  'arrow-mark-down',
  'marker-label',
  'marker-price-right',
  'marker-price-left',
  'highlight-y',
  'highlight-x',
  // e2e/chart-pitchfork.spec.ts
  'pitchfork',
  'schiff-pitchfork',
  'modified-schiff-pitchfork',
  'inside-pitchfork',
  'pitchfan',
  // e2e/chart-volume-profile-drawing.spec.ts
  'fixed-range-volume-profile',
  // 本文件：chart-drawing-arrow-mark-*-points-*、chart-drawing-trend-line、chart-drawing-brush-stroke、
  // chart-drawing-polyline-double-click、chart-drawing-trend-angle-reading、chart-drawing-settings-fib-level
  'arrow-mark-left',
  'arrow-mark-right',
  'trend-line',
  'brush',
  'polyline',
  'trend-angle',
  'fib-retracement',
])
const needsMore = (spec: (typeof OVERLAY_SPECS)[DrawingKind]) =>
  spec.textEditable || ['image', 'table', 'font-icon'].includes(spec.kind)
/** 画笔类按住拖过这么多个点；变长的先逐点单击这么多个点，再在最后一个点的旁边双击结束（#1056）。 */
const STROKE_POINTS = 4
const CLICKED_POINTS = 3
// 离右缘远一点：十字线在右缘挂着「添加告警」的小按钮，压在它上面双击，点击会落到按钮上。
const DOUBLE_CLICK_AT = { x: 400, y: 160 }

/** 按这种工具的手势在图上画一笔：返回摆过的点（含双击的那一点）。 */
async function gesture(page: Page, spec: (typeof OVERLAY_SPECS)[DrawingKind]) {
  if (spec.freehand) {
    const points = placements(STROKE_POINTS)
    const box = (await page.locator('.kc-live-chart').boundingBox())!
    await page.mouse.move(box.x + points[0].x, box.y + points[0].y)
    await page.mouse.down()
    for (const point of points.slice(1)) await page.mouse.move(box.x + point.x, box.y + point.y, { steps: 8 })
    await page.mouse.up()
    await steady(page)
    return points
  }
  if (spec.variableLength) {
    const points = placements(CLICKED_POINTS)
    for (const point of points) await plotClick(page, point.x, point.y)
    const box = (await page.locator('.kc-live-chart').boundingBox())!
    await page.mouse.dblclick(box.x + DOUBLE_CLICK_AT.x, box.y + DOUBLE_CLICK_AT.y)
    await steady(page)
    return [...points, DOUBLE_CLICK_AT]
  }
  const points = placements(spec.pointCount)
  for (const point of points) await plotClick(page, point.x, point.y)
  return points
}

/** 拿起工具后图表上的落点提示：画笔类按住画，变长的双击结束，其余单击落点。 */
const hintOf = (spec: (typeof OVERLAY_SPECS)[DrawingKind]) =>
  spec.freehand ? '按住拖动画' : spec.variableLength ? '双击结束' : '单击图表落点'

for (const spec of Object.values(OVERLAY_SPECS).filter(
  (item) => !needsMore(item) && !COVERED_ELSEWHERE.has(item.kind),
)) {
  test(`chart-drawing-tool-${spec.kind}`, async ({ page }) => {
    const group = rail.find((item) => item.tools.some((candidate) => candidate.kind === spec.kind))
    const tool = group?.tools.find((candidate) => candidate.kind === spec.kind)
    expect(tool, `绘图栏清单里没有 ${spec.kind}`).toBeDefined()
    if (!group || !tool) return
    await openChart(page, { showDrawingRail: true })

    const expected = spec.freehand
      ? placements(STROKE_POINTS)
      : spec.variableLength
        ? [...placements(CLICKED_POINTS), DOUBLE_CLICK_AT]
        : placements(spec.pointCount)
    const xs = expected.map((point) => point.x)
    const ys = expected.map((point) => point.y)
    await remember(page, {
      x0: Math.max(0, Math.min(...xs) - 50),
      y0: Math.max(0, Math.min(...ys) - 50),
      x1: Math.min(560, Math.max(...xs) + 50),
      y1: Math.min(340, Math.max(...ys) + 50),
    })

    await page
      .getByRole('button', { name: new RegExp(`^${escape(group.title())}：`) })
      .first()
      .hover()
    // 菜单放完入场动画再点（menu-settled.ts 写了为什么）
    await menuSettled(page.getByRole('menu', { name: group.title() }))
    await page.getByRole('menuitem', { name: new RegExp(`^${escape(tool.name)}(\\s|$)`) }).click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(page.locator('.kc-chart-armed')).toContainText(hintOf(spec))
    await gesture(page, spec)

    // 画完工具自己放下；图上多了像素，对象树里多了一项。
    await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
    expect(await changed(page)).toBeGreaterThan(0)
    // 对象树（图表菜单里的「对象树…」）的绘图一栏里多了这一项。
    const box = (await page.locator('.kc-live-chart').boundingBox())!
    // 选中的图形有编辑条浮在绘图区上方，原来的点位（右上）可能被它压住：右键点在绘图区下半部的空白处。
    // 菜单里只有图表自己的一个「对象树…」（画图那一节不再放）。
    await page.mouse.click(box.x + 40, box.y + 300, { button: 'right' })
    await expect(page.getByRole('menuitem', { name: '对象树…' })).toHaveCount(1)
    await page.getByRole('menuitem', { name: '对象树…' }).click()
    const tree = page.getByRole('dialog', { name: '对象树' }).getByRole('region', { name: '绘图' })
    await expect(tree.getByRole('button', { name: tool.name, exact: true })).toHaveCount(1)
  })
}

const ARROW_NAMES = { up: '上箭头标记', down: '下箭头标记', left: '左箭头标记', right: '右箭头标记' }
// 箭头标记四个方向（#690）：箭尖在落点，箭身在反方向，画布像素的朝向各不相同。
// 落点 (300, 200) 四周各量 12–36px 的一条带：上箭头只在落点下方多出像素，下箭头只在上方，左箭头只在右方，右箭头只在左方。
const ARROW_AREA = { x0: 240, y0: 140, x1: 360, y1: 260 }
const arrowSides = (page: Page) =>
  page.evaluate((area) => {
    const w = window as unknown as { before: Uint8ClampedArray; read: () => Uint8ClampedArray }
    const now = w.read()
    const canvas = document.querySelectorAll<HTMLCanvasElement>('#pane .kc-live-chart canvas')[0]
    const scale = canvas.width / canvas.getBoundingClientRect().width
    const width = Math.round((area.x1 - area.x0) * scale)
    const sides = { up: 0, down: 0, left: 0, right: 0 }
    for (let at = 0; at < now.length; at += 4) {
      if (now[at] === w.before[at] && now[at + 1] === w.before[at + 1] && now[at + 2] === w.before[at + 2]) continue
      const px = (at / 4) % width
      const py = Math.floor(at / 4 / width)
      const dx = area.x0 + px / scale - 300
      const dy = area.y0 + py / scale - 200
      // 只数落在对侧带宽（离落点 12px 以外、垂直方向 8px 以内）的像素，落点附近的箭尖不数。
      if (Math.abs(dx) <= 8 && dy > 12) sides.down++
      if (Math.abs(dx) <= 8 && dy < -12) sides.up++
      if (Math.abs(dy) <= 8 && dx > 12) sides.right++
      if (Math.abs(dy) <= 8 && dx < -12) sides.left++
    }
    return sides
  }, ARROW_AREA)

for (const dir of ['up', 'down', 'left', 'right'] as const) {
  test(`chart-drawing-arrow-mark-${dir}-points-${dir}`, async ({ page }) => {
    await openChart(page, { showDrawingRail: true })
    await remember(page, ARROW_AREA)
    await page.getByRole('button', { name: /^标记：/ }).hover()
    await page.getByRole('menuitem', { name: new RegExp(`^${ARROW_NAMES[dir]}(\\s|$)`) }).click()
    await plotClick(page, 300, 200)
    await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
    // 十字线跟着鼠标，挪到别处，免得它的横线算进落点两侧。
    const box = (await page.locator('.kc-live-chart').boundingBox())!
    await page.mouse.move(box.x + 30, box.y + 320)
    await steady(page)
    const sides = await arrowSides(page)
    // 箭身所在的一侧在箭尖的反方向：up 的身子在下方，left 的身子在右方。
    const bodySide = { up: 'down', down: 'up', left: 'right', right: 'left' }[dir] as keyof typeof sides
    const tipSide = dir
    expect(sides[bodySide], JSON.stringify(sides)).toBeGreaterThan(20)
    expect(sides[tipSide], JSON.stringify(sides)).toBe(0)
  })
}

// 按住画与双击结束的存档（#1056）：画笔拖出的笔迹是一串点，不是两个端点；折线逐点单击后双击才落下，落下的顶点数对得上，
// 双击之前存档里还没有它。
test('chart-drawing-brush-stroke', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  await page.getByRole('button', { name: /^形状：/ }).hover()
  await page.getByRole('menuitem', { name: '画笔', exact: true }).click()
  await gesture(page, OVERLAY_SPECS.brush)
  const [stroke] = await saved(page)
  expect(stroke.kind).toBe('brush')
  expect(stroke.points?.length).toBeGreaterThan(STROKE_POINTS)
  expect(await objectNames(page)).toEqual(['画笔'])
})

test('chart-drawing-polyline-double-click', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  await page.getByRole('button', { name: /^形状：/ }).hover()
  await page.getByRole('menuitem', { name: '折线', exact: true }).click()
  for (const point of placements(CLICKED_POINTS)) await plotClick(page, point.x, point.y)
  // 双击之前只是预览，还没落下；提示还在。
  await expect(page.locator('.kc-chart-armed')).toContainText('双击结束')
  expect(await saved(page)).toEqual([])
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.dblclick(box.x + DOUBLE_CLICK_AT.x, box.y + DOUBLE_CLICK_AT.y)
  await steady(page)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  // 双击是用来结束折线的，不能顺手又把它的设置窗打开。
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const [line] = await saved(page)
  expect(line.kind).toBe('polyline')
  expect(line.points).toHaveLength(CLICKED_POINTS + 1)
  expect(await objectNames(page)).toEqual(['折线'])
})

// 选中绘图的编辑条（#1039，照 OpenTrader 的 SelectedToolbar）：画一条趋势线，画完它是选中的，编辑条出现；
// 从颜色面板挑色块、从线宽菜单挑档位，画布上那条线的像素跟着变；删除后线没了、对象树少一项。

const RED = near('#f23645', true)
const around = { x0: 290, y0: 170, x1: 310, y1: 200 }
const whole = { x0: 0, y0: 0, x1: 640, y1: 400 }

async function drawTrendLine(page: Page) {
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await plotClick(page, 150, 250)
  await plotClick(page, 450, 120)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
}

const editBar = (page: Page) => page.getByRole('toolbar', { name: '绘图编辑条' })

test('chart-drawing-edit-bar-color', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await expect(editBar(page)).toHaveCount(0)
  await drawTrendLine(page)
  await expect(editBar(page)).toBeVisible()
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)

  // 颜色面板第二行第一个色块（调色板的基色红 #F23645）：线整条换成这个颜色。
  await editBar(page).getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#F23645', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)

  // 点空白处取消选中，编辑条收起；线还在。
  await plotClick(page, 300, 300)
  await expect(editBar(page)).toHaveCount(0)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(0)
})

test('chart-drawing-edit-bar-width-and-style', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  const bar = editBar(page)
  const thin = (await scan(page, 0, whole, BLUE)).hits
  expect(thin).toBeGreaterThan(0)

  // 趋势线默认 2px；换成 4px，线上的蓝色像素多出一倍左右。
  await expect(bar.getByRole('button', { name: '线宽', exact: true })).toContainText('2px')
  await bar.getByRole('button', { name: '线宽', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '4px', exact: true }).click()
  await steady(page)
  const thick = (await scan(page, 0, whole, BLUE)).hits
  expect(thick).toBeGreaterThan(thin * 1.5)
  await expect(bar.getByRole('button', { name: '线宽', exact: true })).toContainText('4px')

  // 换成虚线：实线是连着的，虚线断开，同样 4px 的线上蓝色像素少一截。
  await bar.getByRole('button', { name: '线型', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '虚线', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBeLessThan(thick * 0.85)
})

test('chart-drawing-edit-bar-lock-hide-delete', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  const bar = editBar(page)

  // 锁定以后删除按钮灰着；解锁再删，线没了，编辑条跟着收起。
  await bar.getByRole('button', { name: '锁定', exact: true }).click()
  await expect(bar.getByRole('button', { name: '删除', exact: true })).toBeDisabled()
  await bar.getByRole('button', { name: '解锁', exact: true }).click()

  // 隐藏：线不画了；显示：回来。
  await bar.getByRole('button', { name: '隐藏', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await bar.getByRole('button', { name: '显示', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBeGreaterThan(0)

  await bar.getByRole('button', { name: '删除', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await expect(editBar(page)).toHaveCount(0)
})

test('chart-drawing-edit-bar-drag', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  const grip = page.locator('.kc-edit-grip')
  const before = (await editBar(page).boundingBox())!
  const handle = (await grip.boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 - 100, handle.y + handle.height / 2 + 90, { steps: 6 })
  await page.mouse.up()
  const after = (await editBar(page).boundingBox())!
  expect(Math.round(before.x - after.x)).toBe(100)
  expect(Math.round(after.y - before.y)).toBe(90)

  // 位置记在偏好里，换一条线选中，编辑条还在拖到的地方。
  await plotClick(page, 300, 300)
  await expect(editBar(page)).toHaveCount(0)
  await drawTrendLine(page)
  const again = (await editBar(page).boundingBox())!
  expect(Math.round(again.x)).toBe(Math.round(after.x))
  expect(Math.round(again.y)).toBe(Math.round(after.y))
})

test('chart-drawing-edit-bar-template', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  const bar = editBar(page)

  // 把线改成红色，存成模板「红线」；再改成绿色；套用模板，线回到红色。
  await bar.getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#F23645', exact: true }).click()
  await bar.getByRole('button', { name: '模板', exact: true }).click()
  await page.getByRole('menuitem', { name: '保存绘图模板…', exact: true }).click()
  await page.getByRole('textbox', { name: '模板名字' }).fill('红线')
  await page.getByRole('button', { name: '保存', exact: true }).click()

  await bar.getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#089981', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)

  await bar.getByRole('button', { name: '模板', exact: true }).click()
  await page.getByRole('menuitem', { name: '红线', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(0)

  // 恢复默认模板：回到出厂的蓝。
  await bar.getByRole('button', { name: '模板', exact: true }).click()
  await page.getByRole('menuitem', { name: '恢复默认模板', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)
})

// 多选后批量改样式（#693）：画两条线，Shift 点选加选，编辑条对两条一起改；每条线旁边的像素都要变。

const around2 = { x0: 290, y0: 295, x1: 310, y1: 325 }

/** 把指针挪到 (x, y) 再等一帧：命中测试跟着指针移动更新，直接点会用上一次悬停的结果。 */
async function hoverPlot(page: Page, x: number, y: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.move(box.x + x - 20, box.y + y)
  await page.mouse.move(box.x + x, box.y + y, { steps: 4 })
  await steady(page)
  return box
}

async function drawTwoLinesSelected(page: Page) {
  await drawTrendLine(page) // (150,250) → (450,120)，中点 (300,185)
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await plotClick(page, 150, 330)
  await plotClick(page, 450, 290) // 中点 (300,310)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  // 现在只选中第二条；按住 Shift 点第一条加选。
  const box = await hoverPlot(page, 300, 185)
  await page.keyboard.down('Shift')
  await page.mouse.click(box.x + 300, box.y + 185)
  await page.keyboard.up('Shift')
  await steady(page)
}

test('chart-drawing-multi-select-edit-bar-style', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 }) // 颜色面板比默认视口矮的高
  await openChart(page, { showDrawingRail: true })
  await drawTwoLinesSelected(page)
  const bar = editBar(page)
  await expect(bar).toBeVisible()
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)
  expect((await scan(page, 0, around2, BLUE)).hits).toBeGreaterThan(0)
  // 模板和设置只管单个，多选时不出现。
  await expect(bar.getByRole('button', { name: '模板', exact: true })).toHaveCount(0)
  await expect(bar.getByRole('button', { name: '设置', exact: true })).toHaveCount(0)

  // 改色：两条线都变红。
  await bar.getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#F23645', exact: true }).click()
  await steady(page)
  for (const box of [around, around2]) {
    expect((await scan(page, 0, box, RED)).hits).toBeGreaterThan(0)
    expect((await scan(page, 0, box, BLUE)).hits).toBe(0)
  }

  // 线宽：4px 比 2px 的红色像素多出一半以上，两条都是。
  const thin = [(await scan(page, 0, around, RED)).hits, (await scan(page, 0, around2, RED)).hits]
  await bar.getByRole('button', { name: '线宽', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '4px', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, around, RED)).hits).toBeGreaterThan(thin[0] * 1.5)
  expect((await scan(page, 0, around2, RED)).hits).toBeGreaterThan(thin[1] * 1.5)

  // 线型：虚线，两条的红色像素都少一截。
  const thick = [(await scan(page, 0, whole, RED)).hits]
  await bar.getByRole('button', { name: '线型', exact: true }).click()
  await page.getByRole('menuitemradio', { name: '虚线', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, RED)).hits).toBeLessThan(thick[0] * 0.85)

  // 锁定作用在整个选中：删除按钮灰着；解锁后删除，两条都没了。
  await bar.getByRole('button', { name: '锁定', exact: true }).click()
  await expect(bar.getByRole('button', { name: '删除', exact: true })).toBeDisabled()
  await bar.getByRole('button', { name: '解锁', exact: true }).click()
  await bar.getByRole('button', { name: '删除', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, RED)).hits).toBe(0)
  await expect(editBar(page)).toHaveCount(0)
})

// 鼠标中键点画图删除（#693，照 TradingView）：点在空白处什么也不做，点在线上线就没了；锁定的线不删。

test('chart-drawing-middle-click-deletes', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  await plotClick(page, 300, 300) // 取消选中
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)

  // 空白处中键：线还在。
  let box = await hoverPlot(page, 300, 300)
  await page.mouse.click(box.x + 300, box.y + 300, { button: 'middle' })
  await steady(page)
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)

  // 锁定的线中键点不掉。
  box = await hoverPlot(page, 300, 185)
  await page.mouse.click(box.x + 300, box.y + 185) // 选中它，出编辑条
  await editBar(page).getByRole('button', { name: '锁定', exact: true }).click()
  box = await hoverPlot(page, 300, 185)
  await page.mouse.click(box.x + 300, box.y + 185, { button: 'middle' })
  await steady(page)
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)
  await editBar(page).getByRole('button', { name: '解锁', exact: true }).click()

  // 解锁以后中键点在线上：线没了，编辑条跟着收起。
  box = await hoverPlot(page, 300, 185)
  await page.mouse.click(box.x + 300, box.y + 185, { button: 'middle' })
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await expect(editBar(page)).toHaveCount(0)
  expect(await objectNames(page)).toEqual([])
})

// 复制、粘贴、克隆（#1041，照 OpenTrader）：图旁边挂着对象树，数它的绘图行；克隆把价格错开 0.5%，画布上多一条线。

const treeRows = (page: Page) => page.locator('#pane2').getByRole('region', { name: '绘图' }).locator('.kc-object-row')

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

async function rightClickLine(page: Page) {
  // 点对象树里的按钮时测试台的页面会横向滚动（图表和对象树并排、比视口宽）：复位，再按图当下的位置算坐标。
  await page.evaluate(() => window.scrollTo(0, 0))
  // 趋势线 (150,250) → (450,120) 的中点。
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  // 先把指针移过去：命中测试跟着指针移动更新，直接点会用上一次悬停的结果。
  await page.mouse.move(box.x + 280, box.y + 200)
  await page.mouse.move(box.x + 300, box.y + 185, { steps: 4 })
  await steady(page)
  await page.mouse.click(box.x + 300, box.y + 185, { button: 'right' })
  await steady(page)
}

test('chart-drawing-copy-paste-clone-keys', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await expect(treeRows(page)).toHaveCount(1)
  const one = (await scan(page, 0, whole, BLUE)).hits
  expect(one).toBeGreaterThan(0)

  // Ctrl+C、Ctrl+V：同样多一项（粘贴落在同样的时间和价格上，和原来重合）。
  await page.locator('.kc-chart-plot').focus()
  await page.keyboard.press('Control+KeyC')
  await page.keyboard.press('Control+KeyV')
  await steady(page)
  await expect(treeRows(page)).toHaveCount(2)

  // Ctrl+D：再克隆选中的（粘贴出来的那条），价格错开，画布上多一条线。
  await page.keyboard.press('Control+KeyD')
  await steady(page)
  await expect(treeRows(page)).toHaveCount(3)
  expect((await scan(page, 0, whole, BLUE)).hits).toBeGreaterThan(one * 1.6)
})

test('chart-drawing-keys-leave-the-browser-alone-without-selection', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await plotClick(page, 300, 300) // 点空白处取消选中
  await page.locator('.kc-chart-plot').focus()
  // 没有选中的绘图：Ctrl+D、Ctrl+V 不拦（加书签、粘贴留给浏览器），对象树也不多。
  const prevented = await page.evaluate(
    () =>
      new Promise<boolean[]>((resolve) => {
        const seen: boolean[] = []
        const on = (event: KeyboardEvent) => seen.push(event.defaultPrevented)
        // 冒泡阶段最后一个听的（window）：React 的处理已经跑完。
        window.addEventListener('keydown', on)
        for (const code of ['KeyD']) {
          document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', { code, key: 'd', ctrlKey: true, bubbles: true, cancelable: true }),
          )
        }
        window.removeEventListener('keydown', on)
        resolve(seen)
      }),
  )
  expect(prevented).toEqual([false])
  await expect(treeRows(page)).toHaveCount(1)
})

test('chart-drawing-context-menu-clone', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await plotClick(page, 300, 300) // 取消选中：右键点在线上要自己选中它
  await expect(editBar(page)).toHaveCount(0)
  const one = (await scan(page, 0, whole, BLUE)).hits

  // 右键点在线上：菜单最前面是画图那一节，后面接图表自己的项。
  await rightClickLine(page)
  const menu = page.getByRole('menu', { name: '图表菜单' })
  await expect(menu.getByRole('menuitem', { name: /^克隆(?!图表)/ })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '重置图表视图' })).toBeVisible()

  // 绘图设置…打开这条线的设置窗（和编辑条的齿轮、双击是同一个入口）。
  await menu.getByRole('menuitem', { name: '绘图设置…', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '趋势线' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '趋势线' })).toHaveCount(0)

  // 克隆：对象树多一项，画布上多一条线。
  await rightClickLine(page)
  await menu.getByRole('menuitem', { name: /^克隆(?!图表)/ }).click()
  await steady(page)
  await expect(treeRows(page)).toHaveCount(2)
  expect((await scan(page, 0, whole, BLUE)).hits).toBeGreaterThan(one * 1.6)

  // 右键点在空白处：没有画图那一节。
  await page.keyboard.press('Escape')
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.click(box.x + 560, box.y + 340, { button: 'right' })
  await expect(
    page.getByRole('menu', { name: '图表菜单' }).getByRole('menuitem', { name: /^克隆(?!图表)/ }),
  ).toHaveCount(0)
})

test('chart-drawing-context-menu-lock-hide-delete', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  const one = (await scan(page, 0, whole, BLUE)).hits
  const menu = page.getByRole('menu', { name: '图表菜单' })

  // 锁定：菜单这一项变成「解锁」，对象树里这一行也是锁着的；删除灰着。
  await rightClickLine(page)
  await menu.getByRole('menuitem', { name: '锁定', exact: true }).click()
  await rightClickLine(page)
  await expect(menu.getByRole('menuitem', { name: '解锁', exact: true })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /^删除/ })).toBeDisabled()
  await menu.getByRole('menuitem', { name: '解锁', exact: true }).click()

  // 隐藏：线的像素消失。
  await rightClickLine(page)
  await menu.getByRole('menuitem', { name: '隐藏', exact: true }).click()
  await steady(page)
  expect(one).toBeGreaterThan(0)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await expect(treeRows(page)).toHaveCount(1)
  await page.locator('#pane2').getByRole('button', { name: '显示', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBeGreaterThan(0)

  // 删除：线没了，对象树少一项。
  await steady(page)
  await rightClickLine(page)
  await menu.getByRole('menuitem', { name: /^删除/ }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await expect(treeRows(page)).toHaveCount(0)
})

test('chart-drawing-context-menu-order', async ({ page }) => {
  // 两条一模一样的线重叠：先画的蓝，后画的改成红盖在上面；右键点到的是上面的红线，「置于底层」以后蓝线露出来。
  await openWithTree(page)
  const menu = page.getByRole('menu', { name: '图表菜单' })
  await drawTrendLine(page)
  await drawTrendLine(page)
  await editBar(page).getByRole('button', { name: '线条颜色', exact: true }).click()
  await page.getByRole('button', { name: '#F23645', exact: true }).click()
  await steady(page)
  await expect(treeRows(page)).toHaveCount(2)
  const onTop = { blue: (await scan(page, 0, around, BLUE)).hits, red: (await scan(page, 0, around, RED)).hits }
  expect(onTop.red).toBeGreaterThan(0)
  expect(onTop.blue).toBe(0)

  await rightClickLine(page)
  await menu.getByRole('menuitem', { name: '层次', exact: true }).click()
  await page.getByRole('menuitem', { name: '置于底层', exact: true }).click()
  await steady(page)
  const flipped = { blue: (await scan(page, 0, around, BLUE)).hits, red: (await scan(page, 0, around, RED)).hits }
  expect(flipped.blue).toBeGreaterThan(0)
  expect(flipped.red).toBe(0)
})

// 画图管理（#691）：绘图栏底部的锁定全部、隐藏全部、删除全部。

test('chart-drawing-rail-lock-hide-remove-all', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
  await plotClick(page, 150, 120)
  await plotClick(page, 450, 250)
  await expect(treeRows(page)).toHaveCount(2)
  const both = (await scan(page, 0, whole, BLUE)).hits
  expect(both).toBeGreaterThan(0)
  const rail = page.getByRole('navigation', { name: '绘图栏' })

  // 隐藏全部绘图：画布上的画图像素没了，再点恢复。
  await rail.getByRole('button', { name: '隐藏', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: '隐藏绘图', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await rail.getByRole('button', { name: '隐藏', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: '隐藏绘图', exact: true }).click()
  await steady(page)
  // 选中的线多画锚点，像素数不会逐个一样：恢复到九成以上。
  expect((await scan(page, 0, whole, BLUE)).hits).toBeGreaterThan(both * 0.9)

  // 锁定全部：开着时删除全部灰着（跟 Delete 键一样不删锁住的）；解锁后才能删。
  await rail.getByRole('button', { name: '锁定全部绘图', exact: true }).click()
  await rail.getByRole('button', { name: '清除', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: /^删除全部绘图/ })).toBeDisabled()
  await page.keyboard.press('Escape')
  await rail.getByRole('button', { name: '锁定全部绘图', exact: true }).click()

  // 删除全部：对象树里没有绘图，画布上像素没了。
  await rail.getByRole('button', { name: '清除', exact: true }).click()
  await page.getByRole('menuitem', { name: /^删除全部绘图/ }).click()
  await steady(page)
  await expect(treeRows(page)).toHaveCount(0)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
})

// 图标与表情（#1041，照 OpenTrader 的 Font Icons）：绘图栏的「图标与表情」组，点开字形面板挑一个，单击图表落点。

/** 主层画布上这块区域（CSS 像素）的像素内容，拼成一个字符串：前后不一样就是这块区域里画了东西。 */
const pixels = (page: Page, box: { x0: number; y0: number; x1: number; y1: number }) =>
  page.evaluate((b) => {
    const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
    const scale = el.width / el.getBoundingClientRect().width
    const data = el
      .getContext('2d')!
      .getImageData(
        Math.round(b.x0 * scale),
        Math.round(b.y0 * scale),
        Math.round((b.x1 - b.x0) * scale),
        Math.round((b.y1 - b.y0) * scale),
      ).data
    let hash = 0
    for (let i = 0; i < data.length; i++) hash = (hash * 31 + data[i]) | 0
    return `${data.length}:${hash}`
  }, box)

test('chart-drawing-emoji', async ({ page }) => {
  await openWithTree(page)
  await rememberCanvas(page, 'empty')
  const spot = { x0: 270, y0: 160, x1: 330, y1: 240 }
  const far = { x0: 500, y0: 300, x1: 560, y1: 380 }
  const before = { spot: await pixels(page, spot), far: await pixels(page, far) }

  // 悬停展开组菜单挑「表情」：字形面板在表情页打开，挑一个火箭，面板收起，工具拿起来等着落点。
  await page.getByRole('button', { name: '图标与表情：图标', exact: true }).hover()
  await page.getByRole('menuitem', { name: '表情', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '图标与表情' })
  await expect(picker).toBeVisible()
  await expect(picker.getByRole('tab', { name: '表情', exact: true })).toHaveAttribute('aria-selected', 'true')
  await picker.getByRole('button', { name: '旅行与地点', exact: true }).click()
  await picker.getByRole('button', { name: '🚀', exact: true }).click()
  await expect(picker).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toContainText('表情')
  await plotClick(page, 300, 200)

  // 落点处画布上有了表情的像素（落点附近原来是 K 线和网格，多出来的是 72px 的火箭），对象树多一项。
  await expect(treeRows(page)).toHaveCount(1)
  await steady(page)
  expect(await pixels(page, spot)).not.toBe(before.spot)
  expect(await pixels(page, far)).toBe(before.far)

  // 隐藏全部绘图：回到没有表情时的画布，逐像素一样；再显示，表情回来。
  const rail = page.getByRole('navigation', { name: '绘图栏' })
  await rail.getByRole('button', { name: '隐藏', exact: true }).click()
  await page.getByRole('menuitemcheckbox', { name: '隐藏绘图', exact: true }).click()
  await expectSame(page, 'empty', [0])
})

test('chart-drawing-icon-tab', async ({ page }) => {
  await openWithTree(page)
  // 点组按钮（组的第一个工具是图标）：字形面板直接在图标页，有类别条（贴图页没有）。
  await page.getByRole('button', { name: '图标与表情：图标', exact: true }).click()
  const picker = page.getByRole('dialog', { name: '图标与表情' })
  await expect(picker.getByRole('tab', { name: '图标', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(picker.getByRole('button', { name: '箭头', exact: true })).toBeVisible()
  await picker.getByRole('tab', { name: '贴图', exact: true }).click()
  await expect(picker.getByRole('button', { name: '箭头', exact: true })).toHaveCount(0)
  // Esc 关面板，不拿工具。
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
})

// 画图设置窗（#1040，照 OpenTrader 的 SettingsDialog）：双击绘图、编辑条齿轮、对象树三处能打开；
// 样式页的斐波那契档位勾、坐标页的价格、可见性页的按周期显示，都要改到画布上的像素。

const settingsDialog = (page: Page) => page.getByRole('dialog', { name: '趋势线' })

async function drawFib(page: Page) {
  await page
    .getByRole('button', { name: /^斐波那契：|^斐波那契/ })
    .first()
    .hover()
  await page.getByRole('menuitem', { name: /^斐波那契回撤(\s|$)/ }).click()
  await plotClick(page, 150, 280)
  await plotClick(page, 450, 100)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
}

test('chart-drawing-settings-open', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)

  // 编辑条的齿轮。
  await editBar(page).getByRole('button', { name: '设置', exact: true }).click()
  await expect(settingsDialog(page)).toBeVisible()
  await expect(settingsDialog(page).getByRole('tab')).toHaveText(['样式', '文字', '坐标', '可见性'])
  await page.keyboard.press('Escape')
  await expect(settingsDialog(page)).toHaveCount(0)

  // 双击线本身。
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  await page.mouse.dblclick(box.x + 300, box.y + 185)
  await expect(settingsDialog(page)).toBeVisible()
  await page.getByRole('button', { name: '确定', exact: true }).click()
  await expect(settingsDialog(page)).toHaveCount(0)

  // 对象树里这一项的「设置」。
  await page.mouse.click(box.x + 520, box.y + 40, { button: 'right' })
  await page.getByRole('menuitem', { name: '对象树…' }).click()
  const tree = page.getByRole('dialog', { name: '对象树' })
  await tree.getByRole('button', { name: '设置', exact: true }).click()
  await expect(settingsDialog(page)).toBeVisible()
})

test('chart-drawing-settings-fib-level', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await openChart(page, { showDrawingRail: true })
  await drawFib(page)
  await editBar(page).getByRole('button', { name: '设置', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '斐波那契回撤' })
  await expect(dialog.getByRole('checkbox', { name: '档位 0.618', exact: true })).toBeChecked()

  // 关掉 0.618 这一档：画布上这条档位线的像素没了。
  await remember(page, { x0: 100, y0: 60, x1: 520, y1: 320 })
  await dialog.getByRole('checkbox', { name: '档位 0.618', exact: true }).click()
  await steady(page)
  expect(await changed(page)).toBeGreaterThan(100)

  // 再勾上，回到原样。
  await dialog.getByRole('checkbox', { name: '档位 0.618', exact: true }).click()
  await steady(page)
  expect(await changed(page)).toBe(0)
})

test('chart-drawing-settings-coordinates', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await openChart(page, { showDrawingRail: true })
  await drawTrendLine(page)
  await editBar(page).getByRole('button', { name: '设置', exact: true }).click()
  const dialog = settingsDialog(page)
  await dialog.getByRole('tab', { name: '坐标', exact: true }).click()

  // 第 2 点的价格抬高一截：线的终点上移，原来的位置空了。
  const price = dialog.getByRole('textbox', { name: '第 2 点的价格', exact: true })
  const before = Number(await price.inputValue())
  expect(before).toBeGreaterThan(0)
  expect((await scan(page, 0, { x0: 420, y0: 110, x1: 460, y1: 130 }, BLUE)).hits).toBeGreaterThan(0)
  await price.fill(String(before * 1.02))
  await price.press('Enter')
  await steady(page)
  expect(Number(await price.inputValue())).toBeCloseTo(before * 1.02, 0)
  expect((await scan(page, 0, { x0: 420, y0: 110, x1: 460, y1: 130 }, BLUE)).hits).toBe(0)
})

test('chart-drawing-settings-visibility', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await openChart(page, { showDrawingRail: true, timeframe: 'M5' })
  await drawTrendLine(page)
  expect((await scan(page, 0, around, BLUE)).hits).toBeGreaterThan(0)
  await editBar(page).getByRole('button', { name: '设置', exact: true }).click()
  const dialog = settingsDialog(page)
  await dialog.getByRole('tab', { name: '可见性', exact: true }).click()

  // 「分钟」不勾：5 分钟图上这条线隐藏；换成 1 小时图它又显示。
  await dialog.getByRole('checkbox', { name: '分钟', exact: true }).click()
  await steady(page)
  expect((await scan(page, 0, whole, BLUE)).hits).toBe(0)
  await page.getByRole('button', { name: '确定', exact: true }).click()
  await change(page, { timeframe: 'H1' })
  // 线钉在时间和价格上，换了周期位置会变：数整张图。
  expect((await scan(page, 0, whole, BLUE)).hits).toBeGreaterThan(0)
})

// 锚定到窗格（#689）：文字、图钉、表格的右键菜单与编辑条「更多」里的开关。锚定后文字跟窗格位置走，平移图表它不动；取消后跟着 K 线走。
// 趋势线不能锚定，菜单里没有这一项。

/** 在绘图区按下拖：水平方向拖 dx 像素（起点避开文字），松手后等画布稳。返回最后一根 K 线的横坐标。 */
async function dragPlot(page: Page, dx: number) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  const y = box.y + 330
  const x = box.x + 450
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 10 })
  await page.mouse.up()
  await steady(page)
  return lastBarX(page)
}

const lastBarX = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    return chart.timeToCoordinate(bars[bars.length - 1].time)
  })

const barWidth = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    return chart.timeToCoordinate(bars[bars.length - 1].time)! - chart.timeToCoordinate(bars[bars.length - 2].time)!
  })

/** 字的像素包围盒左上角与基准的位移不超过 1px；同时要有字的像素。 */
function expectTextAt(actual: Scan, expected: Scan) {
  expect(actual.hits).toBeGreaterThan(20)
  expect(Math.abs(actual.x0 - expected.x0)).toBeLessThanOrEqual(1)
  expect(Math.abs(actual.y0 - expected.y0)).toBeLessThanOrEqual(1)
}

async function rightClickText(page: Page, at: { x0: number; y0: number; x1: number; y1: number }) {
  const box = (await page.locator('.kc-live-chart').boundingBox())!
  const x = box.x + (at.x0 + at.x1) / 2
  const y = box.y + (at.y0 + at.y1) / 2
  await page.mouse.move(x - 10, y)
  await page.mouse.move(x, y, { steps: 4 })
  await steady(page)
  await page.mouse.click(x, y, { button: 'right' })
  await steady(page)
}

test('chart-drawing-anchor-to-pane', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  await pickText(page, '文本')
  await plotClick(page, 300, 200)
  await page.keyboard.type('ABC')
  await page.keyboard.press('Enter')
  await steady(page)
  const placed = await scan(page, 0, TEXT_AREA, BLUE)
  expect(placed.hits).toBeGreaterThan(20)

  // 取消选中后读字的像素（选中时的锚点方块也是蓝的）。
  await plotClick(page, 540, 330)
  const before = await scan(page, 0, TEXT_AREA, BLUE)
  expect(before.hits).toBeGreaterThan(20)

  // 右键 › 锚定到窗格：菜单里有这一项、没勾；点了以后字还在原处。
  const menu = page.getByRole('menu', { name: '图表菜单' })
  await rightClickText(page, before)
  const entry = menu.getByRole('menuitemcheckbox', { name: '锚定到窗格', exact: true })
  await expect(entry).toBeVisible()
  await expect(entry).toHaveAttribute('aria-checked', 'false')
  await entry.click()
  await plotClick(page, 540, 330)
  expectTextAt(await scan(page, 0, TEXT_AREA, BLUE), before)

  // 横向拖动图表：K 线真的挪了，字没动。比位置（像素包围盒的左上角位移不超过 1px），
  // 不比像素个数：整张图重画后字落在亚像素位置，抗锯齿会差一两个像素（#1282）。
  const barBefore = await lastBarX(page)
  const barAfter = await dragPlot(page, -120)
  expect(Math.abs(barAfter! - barBefore!)).toBeGreaterThan(60)
  expectTextAt(await scan(page, 0, TEXT_AREA, BLUE), before)

  // 再开右键菜单：这一项是勾着的；取消锚定后再拖，字跟着 K 线走开。
  await rightClickText(page, before)
  await expect(menu.getByRole('menuitemcheckbox', { name: '锚定到窗格', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await menu.getByRole('menuitemcheckbox', { name: '锚定到窗格', exact: true }).click()
  await plotClick(page, 540, 330)
  // 取消锚定落回最近的 K 线（TradingView 的 setPoint：落在屏幕点上或左边的那根），所以最多挪一根 K 线的宽。
  // 框的高度放宽：不锚定时字挂在价格上，拖动后价格轴自动缩放，字会上下挪。
  const row = { x0: 0, y0: 100, x1: 600, y1: 360 }
  const back = await scan(page, 0, row, BLUE)
  expect(back.hits).toBeGreaterThan(20)
  expect(Math.abs(back.x0 - before.x0)).toBeLessThanOrEqual(await barWidth(page))
  // 再拖：包围盒跟着 K 线走开，位移等于 K 线的位移，误差小于一根 K 线的宽。
  const barFrom = await lastBarX(page)
  const barTo = await dragPlot(page, 120)
  const barShift = barTo! - barFrom!
  expect(barShift).toBeGreaterThan(60)
  const moved = await scan(page, 0, row, BLUE)
  expect(moved.hits).toBeGreaterThan(20)
  expect(Math.abs(moved.x0 - back.x0 - barShift)).toBeLessThan(await barWidth(page))
})

test('chart-drawing-anchor-more-menu-and-trend-line', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  await pickText(page, '文本')
  await plotClick(page, 300, 200)
  await page.keyboard.type('ABC')
  await page.keyboard.press('Enter')
  await steady(page)
  // 刚画好的文字是选中的：编辑条「更多」里有锚定到窗格，点了就勾上。
  await editBar(page).getByRole('button', { name: '更多', exact: true }).click()
  const entry = page.getByRole('menuitemcheckbox', { name: '锚定到窗格', exact: true })
  await expect(entry).toHaveAttribute('aria-checked', 'false')
  await entry.click()
  await editBar(page).getByRole('button', { name: '更多', exact: true }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: '锚定到窗格', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await page.keyboard.press('Escape')
})

test('chart-drawing-anchor-not-offered-on-trend-line', async ({ page }) => {
  await openWithTree(page)
  await drawTrendLine(page)
  await editBar(page).getByRole('button', { name: '更多', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: '对象树…' })).toBeVisible()
  await expect(page.getByRole('menuitemcheckbox', { name: '锚定到窗格' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await rightClickLine(page)
  const menu = page.getByRole('menu', { name: '图表菜单' })
  await expect(menu.getByRole('menuitem', { name: '绘图设置…', exact: true })).toBeVisible()
  await expect(menu.getByRole('menuitemcheckbox', { name: '锚定到窗格' })).toHaveCount(0)
})

// 弱磁吸的吸附范围（#840）：设置 › 绘图「磁吸范围」。水平线单击一下就落在一个价上，横线画在哪一行像素上就是落点吸没吸：
// 离最近的开高低收 30px 处落点，范围 20 时横线画在指针那一行，改成 60 后同一处落点吸到那个价位的一行。
test('chart-drawing-magnet-radius', async ({ page }) => {
  await openChart(page, { showDrawingRail: true, magnet: 'weak', magnetRadius: 20 })
  // 从右数第 20 根：它最高价（或最低价）的纵坐标，指针放在离它 30px 处，这一根的开高低收没有更近的。
  const spot = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - 20]
    return {
      x: chart.timeToCoordinate(bar.time)!,
      high: chart.priceToCoordinate(bar.high)!,
      low: chart.priceToCoordinate(bar.low)!,
    }
  })
  const aimed = spot.high - 30 > 4 ? spot.high - 30 : spot.low + 30
  const level = spot.high - 30 > 4 ? spot.high : spot.low
  const row = (y: number) => ({ x0: 0, y0: Math.round(y) - 3, x1: 560, y1: Math.round(y) + 3 })
  const drop = async () => {
    await page.locator('.kc-chart-plot').focus()
    await page.keyboard.press('Alt+KeyH')
    await plotClick(page, spot.x, aimed)
  }

  await drop()
  expect((await scan(page, 0, row(aimed), BLUE)).hits, '范围 20：横线在指针那一行').toBeGreaterThan(300)
  expect((await scan(page, 0, row(level), BLUE)).hits, '范围 20：没吸到价位那一行').toBe(0)

  await change(page, { magnetRadius: 60 })
  await drop()
  expect((await scan(page, 0, row(level), BLUE)).hits, '范围 60：吸到价位那一行').toBeGreaterThan(300)
})

// 吸附到指标（#691）：图上加 SMA，磁吸强，设置「吸附到指标」开着时趋势线的两个端点落在均线上（价位等于该根的 SMA），
// 关掉后同一处落点吸到那根的开高低收。点选在 SMA 的纵坐标上，要求这一根的开高低收离它至少 8px，所以吸到谁一看价位就分得出。
test('chart-drawing-snap-indicators', async ({ page }) => {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    settings: { showDrawingRail: true, magnet: 'strong', snapToIndicators: true },
    layers: [{ id: 'sma', ref: 'sma', hidden: false }],
    width: 640,
    height: 400,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 60, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await steady(page)

  const bars = await page.evaluate(() => window.panelHarness.chart()!.mainSeries().bars())
  const sma = computeStudy(studyDef('sma')!, bars).plots[0].values
  const range = await page.evaluate(() => window.panelHarness.chart()!.visibleLogicalRange()!)
  const spots = await page.evaluate(
    ({ values, from, to }) => {
      const chart = window.panelHarness.chart()!
      const all = chart.mainSeries().bars()
      const found: { index: number; x: number; y: number; sma: number; nearest: number }[] = []
      for (let index = Math.ceil(from) + 4; index <= Math.floor(to) - 4; index++) {
        const value = values[index]
        const bar = all[index]
        if (value == null || !bar) continue
        const y = chart.priceToCoordinate(value)
        const x = chart.timeToCoordinate(bar.time)
        const ys = [bar.open, bar.high, bar.low, bar.close].map((price) => chart.priceToCoordinate(price)!)
        const gap = Math.min(...ys.map((other) => Math.abs(other - y!)))
        if (x == null || y == null || y < 10 || gap < 8) continue
        const prices = [bar.open, bar.high, bar.low, bar.close]
        const nearest = prices[ys.findIndex((other) => Math.abs(other - y) === gap)]
        found.push({ index, x, y, sma: value, nearest })
      }
      return found
    },
    { values: sma, from: range.from, to: range.to },
  )
  // 两个相隔 60px 以上的落点。
  const first = spots[0]
  const second = spots.find((spot) => spot.x - first.x > 60)
  expect(first && second, '可见范围里要有两根离均线 8px 以上的柱').toBeTruthy()

  const draw = async () => {
    await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
    await page.getByRole('menuitem', { name: '趋势线', exact: true }).click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await plotClick(page, first.x, first.y)
    await plotClick(page, second!.x, second!.y)
    await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
    const line = (await saved(page)).at(-1)!
    return (line.points as { price: number }[]).map((point) => point.price)
  }

  // 开：端点就是那根的 SMA（误差远小于一个最小价位）。
  const on = await draw()
  expect(Math.abs(on[0] - first.sma), '开：第一个端点 = SMA').toBeLessThan(1e-6)
  expect(Math.abs(on[1] - second!.sma), '开：第二个端点 = SMA').toBeLessThan(1e-6)

  // 关：同一处落点吸到那根离指针最近的开高低收，不是 SMA。
  await change(page, { snapToIndicators: false })
  const off = await draw()
  expect(Math.abs(off[0] - first.nearest), '关：第一个端点 = 最近的开高低收').toBeLessThan(1e-6)
  expect(Math.abs(off[1] - second!.nearest), '关：第二个端点 = 最近的开高低收').toBeLessThan(1e-6)
  expect(Math.abs(off[0] - first.sma)).toBeGreaterThan(1e-6)
})

// 趋势角的角度读数（#840）：线的起点右边写着屏幕上的角度（「度」号结尾），读数的位置在角度弧外面，线本身够不着。
test('chart-drawing-trend-angle-reading', async ({ page }) => {
  await openChart(page, { showDrawingRail: true })
  // 起点 (150, 250)：读数从起点右边 50（弧半径）+ 9 处起写，一行字高；线在那里已经高出起点 24px 以上。
  const reading = { x0: 206, y0: 242, x1: 270, y1: 258 }
  expect((await scan(page, 0, reading, BLUE)).hits).toBe(0)
  await page.getByRole('button', { name: '线条 · 通道：趋势线', exact: true }).hover()
  await page.getByRole('menuitem', { name: '趋势角', exact: true }).click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await plotClick(page, 150, 250)
  await plotClick(page, 450, 120)
  await expect(page.locator('.kc-chart-armed')).toHaveCount(0)
  expect((await scan(page, 0, reading, BLUE)).hits, '角度读数的字').toBeGreaterThan(2)
})

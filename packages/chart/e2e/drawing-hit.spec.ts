// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type CDPSession, type Page } from '@playwright/test'
import { open, range, stable, waitFrames } from './support'

// 绘图层的命中与手指（issue #2458，追 lightweight-charts-drawing 0.11.1 的 #30 #31 #32 #33 #35 #37 #39 #40）：
// 填充区是背景命中（鼠标按在没选中的填充上图表照常平移），层级线才是斐波回撤的本体，手指滑动平移、轻点选中、长按不选。
// 接法跟应用一样：单击与双击由宿主从 subscribeClick / subscribeDblClick 转给层，并带上指针种类（event.pointer）。

type Layer = ReturnType<Window['harness']['drawingLayer']>
type Pt = { x: number; y: number }

test.beforeEach(async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const chart = window.harness.chart!
    // 事件流水：单击到了哪、选中怎么变的。个别用例失败时写进报错（CI 上没法回放）。
    const log: string[] = []
    const layer = window.harness.drawingLayer({
      onChange: () => {},
      onToolDone: () => {},
      timeZone: () => 'UTC',
      onSelect: (ids) => log.push(`${Math.round(performance.now())} select ${JSON.stringify(ids)}`),
    })
    chart.attachPrimitive(layer)
    chart.subscribeClick((event) => {
      log.push(
        `${Math.round(performance.now())} click ${event.x},${event.y} ${event.pointer} ${Math.round(event.pressMs)}ms hovered=${event.hovered}`,
      )
      layer.click({ x: event.x, y: event.y }, event.pointer, event.pressMs)
    })
    chart.subscribeDblClick((event) => log.push(`${Math.round(performance.now())} dblclick ${event.x},${event.y}`))
    Object.assign(window, { log })
    chart.subscribeDblClick((event) => layer.doubleClick({ x: event.x, y: event.y }, event.pointer))
    Object.assign(window, { layer })
  })
})

/** 主图画布（窗格内 CSS 像素相对它的左上角）。 */
const pane = (page: Page) =>
  page
    .locator('canvas')
    .nth(1)
    .boundingBox()
    .then((box) => box!)

/** 在屏幕位置（窗格内 CSS 像素）放一个图形：x 落到最近的那根 K 线、y 换成价格。返回 id。 */
function place(page: Page, kind: string, points: Pt[]) {
  return page.evaluate(
    ({ kind, points }) => {
      const chart = window.harness.chart!
      const layer = (window as unknown as { layer: Layer }).layer
      return layer.add({
        kind,
        points: points.map((p) => ({
          time: window.harness.history[Math.round(chart.coordinateToLogical(p.x))].time / 1000,
          price: chart.coordinateToPrice(p.y)!,
        })),
      } as never)
    },
    { kind, points },
  )
}

const selection = (page: Page) => page.evaluate(() => (window as unknown as { layer: Layer }).layer.selection().slice())
const pointsOf = (page: Page, id: string) =>
  page.evaluate((id) => (window as unknown as { layer: Layer }).layer.drawings().find((d) => d.id === id)!.points, id)
const select = (page: Page, id: string | null) =>
  page.evaluate((id) => (window as unknown as { layer: Layer }).layer.select(id), id)
/** 图形某一档的屏幕位置：两个锚点的中点（窗格内 CSS 像素）。 */
const middle = (page: Page, id: string) =>
  page.evaluate((id) => {
    const chart = window.harness.chart!
    const d = (window as unknown as { layer: Layer }).layer.drawings().find((d) => d.id === id)!
    const at = d.points.map((p) => ({
      x: chart.logicalToCoordinate(window.harness.history.findIndex((bar) => bar.time / 1000 === p.time)),
      y: chart.priceToCoordinate(p.price)!,
    }))
    return { x: (at[0].x + at[1].x) / 2, y: (at[0].y + at[1].y) / 2 }
  }, id)

/** 鼠标在 from 按下，拖到 to，松手。 */
async function dragMouse(page: Page, box: { x: number; y: number }, from: Pt, to: Pt) {
  await page.mouse.move(box.x + from.x, box.y + from.y)
  await page.mouse.down()
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 8 })
  await page.mouse.up()
  await waitFrames(page, 2)
}

/** 鼠标移到 at 上：叠在图上那块画布的指针样式（悬停在能点中的绘图上是 pointer，否则是图表自己的十字）。 */
async function hoverCursor(page: Page, box: { x: number; y: number }, at: Pt) {
  await page.mouse.move(box.x + at.x, box.y + at.y)
  return page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => c.style.cursor).join(' '))
}

/** 图表平移了（可见范围的起点变了）。 */
async function expectPanned(page: Page, from: number) {
  await expect.poll(async () => (await range(page)).from).not.toBe(from)
}

test('未选中的带填充矩形：鼠标在内部按下拖动，图表平移，矩形没动、没选中', async ({ page }) => {
  const box = await pane(page)
  const id = await place(page, 'rectangle', [
    { x: 300, y: 120 },
    { x: 600, y: 320 },
  ])
  const points = await pointsOf(page, id)
  // 悬停：边框上是能点的（pointer），填充里不是；点一下填充也不选中。
  expect(await hoverCursor(page, box, { x: 380, y: 320 })).toContain('pointer')
  expect(await hoverCursor(page, box, { x: 450, y: 220 })).not.toContain('pointer')
  await page.mouse.click(box.x + 450, box.y + 220)
  expect(await selection(page)).toEqual([])
  const from = (await range(page)).from
  await dragMouse(page, box, { x: 450, y: 220 }, { x: 550, y: 220 })
  await expectPanned(page, from)
  expect(await pointsOf(page, id)).toEqual(points)
  expect(await selection(page)).toEqual([])
})

test('带填充矩形盖住一条趋势线：点趋势线，选中的是趋势线', async ({ page }) => {
  const box = await pane(page)
  const line = await place(page, 'trend-line', [
    { x: 350, y: 180 },
    { x: 550, y: 260 },
  ])
  await place(page, 'rectangle', [
    { x: 300, y: 120 },
    { x: 600, y: 320 },
  ])
  const at = await middle(page, line)
  await page.mouse.click(box.x + at.x, box.y + at.y)
  expect(await selection(page)).toEqual([line])
})

test('已选中的矩形：在填充里按下拖动，矩形跟着走，图表不动', async ({ page }) => {
  const box = await pane(page)
  const id = await place(page, 'rectangle', [
    { x: 300, y: 120 },
    { x: 600, y: 320 },
  ])
  await select(page, id)
  const points = await pointsOf(page, id)
  const from = (await range(page)).from
  await dragMouse(page, box, { x: 450, y: 220 }, { x: 520, y: 220 })
  const moved = await pointsOf(page, id)
  expect(moved[0].time).not.toBe(points[0].time)
  expect(moved[0].price).toBeCloseTo(points[0].price, 6)
  expect((await range(page)).from).toBe(from)
  expect(await selection(page)).toEqual([id])
})

test('斐波回撤开着背景：1.618 那一档点得中，两条层级线之间按下拖动图表平移', async ({ page }) => {
  const box = await pane(page)
  // 第一点在 y 300（系数 1），第二点在 y 100（系数 0）：每一档相隔 200px × 系数差，1.618 在 y ≈ 423.6。
  const id = await place(page, 'fib-retracement', [
    { x: 400, y: 300 },
    { x: 550, y: 100 },
  ])
  // 两个锚点在屏幕上的位置还在变（价格轴重新贴合、字体加载后重排）时，按像素算出来的层级线位置就不对：等停稳再点。
  const anchors = () =>
    page.evaluate((id) => {
      const chart = window.harness.chart!
      const d = (window as unknown as { layer: Layer }).layer.drawings().find((d) => d.id === id)!
      return d.points.map((p) => ({ y: chart.priceToCoordinate(p.price)! }))
    }, id)
  const settled = await stable(page, anchors)
  expect(settled.map((p) => Math.round(p.y))).toEqual([300, 100])
  await page.mouse.click(box.x + 475, box.y + 423.6)
  expect(await selection(page)).toEqual([id])
  await select(page, null)
  // 0.5 在 y 200、0.618 在 y 223.6：中间 211.8 离两条线各 11.8px，是背景。
  const points = await pointsOf(page, id)
  expect(await hoverCursor(page, box, { x: 475, y: 200 })).toContain('pointer')
  expect(await hoverCursor(page, box, { x: 475, y: 211.8 })).not.toContain('pointer')
  await page.mouse.click(box.x + 475, box.y + 211.8)
  await waitFrames(page, 2)
  const picked = await selection(page)
  // 万一选中了，把现场写进报错：锚点位置、此刻同一点的命中、画布位置，CI 上没法回放。
  const scene = picked.length
    ? JSON.stringify({
        box,
        anchors: await anchors(),
        log: await page.evaluate(() => (window as unknown as { log: string[] }).log),
        // 取消选中后，x 在 475 上哪些 y 命中（0.5 一格），看层级线与趋势线的命中带在 CI 里在哪。
        band: await page.evaluate(() => {
          const layer = (window as unknown as { layer: Layer }).layer
          layer.select(null)
          const ys: number[] = []
          for (let y = 190; y <= 235; y += 0.5) if (layer.hitTest!(475, y, 'mouse')) ys.push(y)
          return ys.join(',')
        }),
      })
    : ''
  expect(picked, scene).toEqual([])
  const from = (await range(page)).from
  await dragMouse(page, box, { x: 475, y: 211.8 }, { x: 575, y: 211.8 })
  await expectPanned(page, from)
  expect(await pointsOf(page, id)).toEqual(points)
  expect(await selection(page)).toEqual([])
})

test.describe('手指', () => {
  test.use({ hasTouch: true })

  let touch: CDPSession
  test.beforeEach(async ({ page }) => {
    touch = await page.context().newCDPSession(page)
  })

  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: Pt) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y, id: 1 }] : [] })
  /** 两根手指（id 1、2）一起的触摸事件；touchEnd 带的是还按着的手指。 */
  const sendTwo = (type: 'touchStart' | 'touchMove' | 'touchEnd', a: Pt, b: Pt) =>
    touch.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: [
        { x: a.x, y: a.y, id: 1 },
        { x: b.x, y: b.y, id: 2 },
      ],
    })

  /** 手指从 from 滑到 to。 */
  async function swipe(from: Pt, to: Pt) {
    await send('touchStart', from)
    for (let i = 1; i <= 8; i++)
      await send('touchMove', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 })
    await send('touchEnd')
  }

  test('在未选中的趋势线上滑动：图表平移，没选中；轻点：选中；按住超过 240ms 再抬起：不选中', async ({ page }) => {
    const box = await pane(page)
    const id = await place(page, 'trend-line', [
      { x: 350, y: 180 },
      { x: 550, y: 260 },
    ])
    const at = await middle(page, id)
    // 线身滑动平移由 hitTest 保证：按在没选中的线身上，鼠标与手指都不给 drag（给了引擎就扣住图表去拖线了）；
    // 选中以后同一处手指就有 drag，说明这里断言的不是「永远没有」。
    const bodyDrag = (pointer: 'mouse' | 'touch') =>
      page.evaluate(
        ({ at, pointer }) => !!(window as unknown as { layer: Layer }).layer.hitTest!(at.x, at.y, pointer)?.drag,
        { at, pointer },
      )
    expect(await bodyDrag('touch')).toBe(false)
    expect(await bodyDrag('mouse')).toBe(false)
    await select(page, id)
    expect(await bodyDrag('touch')).toBe(true)
    await select(page, null)
    const screen = { x: box.x + at.x, y: box.y + at.y }
    const from = (await range(page)).from
    await swipe(screen, { x: screen.x + 100, y: screen.y })
    await expectPanned(page, from)
    expect(await selection(page)).toEqual([])

    // 滑动带惯性、价格轴也会重新贴合，线在屏幕上的位置还在变：等它停稳再量。
    const again = await stable(page, () => middle(page, id))
    const tap = { x: box.x + again.x, y: box.y + again.y }
    await send('touchStart', tap)
    await send('touchEnd')
    await expect.poll(() => selection(page)).toEqual([id])

    await select(page, null)
    const held = await page.evaluate(() => performance.now())
    await send('touchStart', tap)
    await page.waitForFunction((until) => performance.now() > until, held + 400)
    await send('touchEnd')
    await waitFrames(page, 2)
    expect(await selection(page)).toEqual([])
  })

  test('按在没选中趋势线的锚点上滑动：图表平移，线不动（鼠标按锚点一按就能拖）', async ({ page }) => {
    const box = await pane(page)
    const id = await place(page, 'trend-line', [
      { x: 350, y: 180 },
      { x: 550, y: 260 },
    ])
    const points = await pointsOf(page, id)
    const from = (await range(page)).from
    await swipe({ x: box.x + 350, y: box.y + 180 }, { x: box.x + 450, y: box.y + 180 })
    await expectPanned(page, from)
    expect(await pointsOf(page, id)).toEqual(points)
    expect(await selection(page)).toEqual([])
  })

  test('命中范围：离趋势线 15px 的一下，手指选得中，鼠标选不中', async ({ page }) => {
    const box = await pane(page)
    const id = await place(page, 'trend-line', [
      { x: 350, y: 180 },
      { x: 550, y: 260 },
    ])
    const at = await middle(page, id)
    // 线的斜率 80/200：法线方向 (0.371, -0.928)；往下偏 15px。
    const off = { x: box.x + at.x - 0.371 * 15, y: box.y + at.y + 0.928 * 15 }
    await page.mouse.click(off.x, off.y)
    expect(await selection(page)).toEqual([])
    await send('touchStart', off)
    await send('touchEnd')
    await expect.poll(() => selection(page)).toEqual([id])
  })

  test('手指点在没选中矩形的填充里选中它，鼠标不会', async ({ page }) => {
    const box = await pane(page)
    const id = await place(page, 'rectangle', [
      { x: 300, y: 120 },
      { x: 600, y: 320 },
    ])
    await page.mouse.click(box.x + 450, box.y + 220)
    await waitFrames(page, 2)
    await expect.poll(() => selection(page)).toEqual([])
    await send('touchStart', { x: box.x + 450, y: box.y + 220 })
    await send('touchEnd')
    await expect.poll(() => selection(page)).toEqual([id])
  })

  test('放置趋势线：第一点落在按下处，第二点落在抬起处，工具放下', async ({ page }) => {
    const box = await pane(page)
    await page.evaluate(() => (window as unknown as { layer: Layer }).layer.setTool('trend-line'))
    await send('touchStart', { x: box.x + 300, y: box.y + 200 })
    await send('touchEnd')
    await send('touchStart', { x: box.x + 400, y: box.y + 260 })
    await send('touchMove', { x: box.x + 500, y: box.y + 240 })
    await send('touchEnd')
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings().length))
      .toBe(1)
    const [line] = await page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings())
    const lastTime = line?.points[1]?.time
    if (lastTime === undefined) throw new Error('趋势线应有两个点')
    const x1 = await page.evaluate((t) => {
      const i = window.harness.history.findIndex((bar) => bar.time / 1000 === t)
      return window.harness.chart!.logicalToCoordinate(i)
    }, lastTime)
    expect(Math.abs(x1 - 500)).toBeLessThan(10)
  })

  test('放置到一半来第二根手指：取消没画完的图，工具还拿着，所有手指抬起前图表不动', async ({ page }) => {
    const box = await pane(page)
    await page.evaluate(() => (window as unknown as { layer: Layer }).layer.setTool('trend-line'))
    const first = { x: box.x + 300, y: box.y + 200 }
    const second = { x: box.x + 500, y: box.y + 300 }
    const from = (await range(page)).from
    // 第一根手指落下第一个点；第二根手指按下，两根一起往右拖。
    await send('touchStart', first)
    await sendTwo('touchStart', first, second)
    for (let i = 1; i <= 6; i++) {
      const dx = i * 20
      await sendTwo('touchMove', { x: first.x + dx, y: first.y }, { x: second.x + dx, y: second.y })
    }
    // 第二根抬起、又换一根（id 3）按下再拖：只要第一根还按着，图表就不动。（touchEnd 的 touchPoints 列的是抬起的那些。）
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ x: second.x + 120, y: second.y, id: 2 }],
    })
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: first.x + 120, y: first.y, id: 1 },
        { x: second.x, y: second.y, id: 3 },
      ],
    })
    for (let i = 1; i <= 4; i++)
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { x: first.x + 120 + i * 20, y: first.y, id: 1 },
          { x: second.x + i * 20, y: second.y, id: 3 },
        ],
      })
    await waitFrames(page, 2)
    expect((await range(page)).from).toBe(from)
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await waitFrames(page, 2)
    expect((await range(page)).from).toBe(from)
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.tool()))
      .toBe('trend-line')
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings().length))
      .toBe(0)
    // 重新来：第一点是新按下的位置，说明被取消的那个点没留下。
    await send('touchStart', { x: box.x + 400, y: box.y + 150 })
    await send('touchEnd')
    await send('touchStart', { x: box.x + 600, y: box.y + 250 })
    await send('touchEnd')
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings().length))
      .toBe(1)
    const [line] = await page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings())
    const x0 = await page.evaluate((t) => {
      const i = window.harness.history.findIndex((bar) => bar.time / 1000 === t)
      return window.harness.chart!.logicalToCoordinate(i)
    }, line.points[0].time)
    expect(Math.abs(x0 - 400)).toBeLessThan(10)
  })

  test('系统打断（touchCancel）只是这一下不落点：已落的第一点留着，之后落的第二点跟它连成线', async ({ page }) => {
    const box = await pane(page)
    await page.evaluate(() => (window as unknown as { layer: Layer }).layer.setTool('trend-line'))
    await send('touchStart', { x: box.x + 300, y: box.y + 200 })
    await send('touchEnd')
    await send('touchStart', { x: box.x + 450, y: box.y + 260 })
    await send('touchMove', { x: box.x + 480, y: box.y + 250 })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await waitFrames(page, 2)
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings().length))
      .toBe(0)
    await send('touchStart', { x: box.x + 600, y: box.y + 240 })
    await send('touchEnd')
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings().length))
      .toBe(1)
    const [line] = await page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings())
    const x0 = await page.evaluate((t) => {
      const i = window.harness.history.findIndex((bar) => bar.time / 1000 === t)
      return window.harness.chart!.logicalToCoordinate(i)
    }, line?.points[0]?.time)
    expect(Math.abs(x0 - 300)).toBeLessThan(10)
  })

  test('抬起在窗格外（价格轴、时间轴上）不落点，工具还拿着', async ({ page }) => {
    const box = await pane(page)
    await page.evaluate(() => (window as unknown as { layer: Layer }).layer.setTool('trend-line'))
    await send('touchStart', { x: box.x + 300, y: box.y + 200 })
    await send('touchEnd')
    // 价格轴、时间轴上的一点：用图表自己说的区域找，不猜轴有多宽。
    const regionPoint = (kind: 'price' | 'time') =>
      page.evaluate((kind) => {
        const chart = window.harness.chart!
        for (let i = 0; i < 470; i++) {
          const at = kind === 'price' ? { x: 795 - i, y: 240 } : { x: 450, y: 475 - i }
          if (chart.regionAt(at.x, at.y).kind === kind) return at
        }
        throw new Error(`没找到${kind}区域`)
      }, kind)
    for (const lift of [await regionPoint('price'), await regionPoint('time')]) {
      await send('touchStart', { x: box.x + 450, y: box.y + 260 })
      await send('touchMove', { x: box.x + lift.x, y: box.y + lift.y })
      await send('touchEnd')
      await waitFrames(page, 2)
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings().length))
        .toBe(0)
    }
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.tool()))
      .toBe('trend-line')
    await send('touchStart', { x: box.x + 600, y: box.y + 240 })
    await send('touchEnd')
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { layer: Layer }).layer.drawings().length))
      .toBe(1)
  })

  test('别的单击订阅者不受长按影响：手指按住超过 240ms 再抬起，引擎照旧发单击，事件带 pressMs', async ({ page }) => {
    const box = await pane(page)
    await page.evaluate(() => {
      const seen: { pointer: string; pressMs: number }[] = []
      window.harness.chart!.subscribeClick((event) => seen.push({ pointer: event.pointer, pressMs: event.pressMs }))
      Object.assign(window, { seen })
    })
    const at = { x: box.x + 200, y: box.y + 350 }
    await send('touchStart', at)
    const held = await page.evaluate(() => performance.now())
    await page.waitForFunction((until) => performance.now() > until, held + 400)
    await send('touchEnd')
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { seen: { pointer: string }[] }).seen.length))
      .toBe(1)
    const [click] = await page.evaluate(
      () => (window as unknown as { seen: { pointer: string; pressMs: number }[] }).seen,
    )
    expect(click?.pointer).toBe('touch')
    expect(click?.pressMs).toBeGreaterThan(240)
  })
})

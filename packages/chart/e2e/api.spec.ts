// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open, range } from './support'

// 坐标与范围接口，语义照 lightweight-charts：y 相对窗格顶边，x 相对图表左边（CSS 像素）；逻辑序号可带小数、可超出数据。

test.beforeEach(async ({ page }) => {
  await open(page)
})

test('价格 ↔ y：互为反函数；高价在上；没有的窗格返回 null', async ({ page }) => {
  const result = await page.evaluate(() => {
    const chart = window.harness.chart!
    const close = window.harness.history.at(-1)!.close
    const y = chart.priceToCoordinate(close)!
    return {
      y,
      back: chart.coordinateToPrice(y),
      top: chart.coordinateToPrice(0)!,
      bottom: chart.coordinateToPrice(300)!,
      close,
      missing: chart.priceToCoordinate(close, 'nope'),
    }
  })
  expect(result.back).toBeCloseTo(result.close, 6)
  expect(result.top).toBeGreaterThan(result.bottom)
  expect(result.missing).toBeNull()
})

test('副图用自己的价格轴：坐标落在那格高度以内', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const chart = window.harness.chart!
    chart.setStudies([{ id: 'rsi', type: 'rsi' }])
    await window.harness.frames(3)
    const pane = chart.panes().find((item) => item.id === 'rsi')!
    return { y: chart.priceToCoordinate(50, 'rsi')!, height: pane.height }
  })
  expect(result.y).toBeGreaterThan(0)
  expect(result.y).toBeLessThan(result.height)
})

test('序号 / 时间 ↔ x：互为反函数；时间要正好是某根的开盘时间，否则 null；未来区域也有序号', async ({ page }) => {
  const result = await page.evaluate(() => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    const index = bars.length - 10
    const x = chart.timeToCoordinate(bars[index].time)!
    return {
      x,
      logicalX: chart.logicalToCoordinate(index),
      back: chart.coordinateToLogical(x),
      time: chart.coordinateToTime(x),
      expected: bars[index].time,
      between: chart.timeToCoordinate(bars[index].time + 1),
      future: chart.coordinateToLogical(chart.logicalToCoordinate(bars.length + 2)),
      count: bars.length,
    }
  })
  expect(result.x).toBeCloseTo(result.logicalX, 6)
  expect(result.back).toBeCloseTo(result.count - 10, 6)
  expect(result.time).toBe(result.expected)
  expect(result.between).toBeNull()
  expect(result.future).toBeCloseTo(result.count + 2, 6)
})

test('设可见范围（序号）：读回来一样，可见的整根也对', async ({ page }) => {
  const logical = await page.evaluate(async () => {
    const chart = window.harness.chart!
    chart.setVisibleLogicalRange({ from: 50.5, to: 100.5 })
    await window.harness.frames(2)
    return chart.visibleLogicalRange()!
  })
  expect(logical.from).toBeCloseTo(50.5, 6)
  expect(logical.to).toBeCloseTo(100.5, 6)
  const visible = await range(page)
  expect([visible.from, visible.to]).toEqual([51, 100])
})

test('设可见范围（时间）：第一根到最后一根正好是给的那两根', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    chart.setVisibleTimeRange({ from: bars[20].time, to: bars[60].time })
    await window.harness.frames(2)
    return { range: chart.visibleTimeRange(), expected: { from: bars[20].time, to: bars[60].time } }
  })
  expect(result.range).toEqual(result.expected)
})

test('可见范围：边缘挪了不到一根也发事件（宿主据此跟到停下的那一刻）', async ({ page }) => {
  const counts = await page.evaluate(async () => {
    const chart = window.harness.chart!
    chart.setVisibleLogicalRange({ from: 50.5, to: 100.5 })
    await window.harness.frames(2)
    const seen: { from: number; to: number; count: number }[] = []
    chart.subscribeVisibleRange((event) => seen.push(event))
    // 可见的整根序号还是 51 到 100，边缘各挪了 0.1 根。
    chart.setVisibleLogicalRange({ from: 50.6, to: 100.4 })
    await window.harness.frames(2)
    const moved = seen.length
    await window.harness.frames(3)
    return { moved, still: seen.length, last: seen.at(-1) }
  })
  expect(counts.moved).toBe(1)
  expect(counts.last).toMatchObject({ from: 51, to: 100 })
  // 没再动就不再发。
  expect(counts.still).toBe(counts.moved)
})

test.describe('宿主摆的十字线', () => {
  /** 十字线层（第二张画布）在 x（CSS 像素）那一列、主图高度内的不透明像素数。 */
  const columnInk = (page: Page, x: number) =>
    page.evaluate((x) => {
      const chart = window.harness.chart!
      const canvas = chart.element.querySelectorAll('canvas')[1]
      const dpr = canvas.width / canvas.getBoundingClientRect().width
      const main = chart.panes()[0]
      const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      let count = 0
      for (let row = Math.floor(main.top * dpr); row < Math.floor((main.top + main.height) * dpr); row++)
        if (data[(row * width + Math.round(x * dpr)) * 4 + 3] > 0) count++
      return count
    }, x)

  test('画在那根上：竖线、时间；事件带 external，图例跟着；摘掉后回到最新一根', async ({ page }) => {
    const placed = await page.evaluate(async () => {
      const chart = window.harness.chart!
      const bars = window.harness.history
      const events: { index: number | null; external: boolean; price: number | null; y: number | null }[] = []
      chart.subscribeCrosshair((event) => events.push(event))
      const bar = bars[bars.length - 20]
      chart.setCrosshair({ time: bar.time, price: null })
      await window.harness.frames(2)
      const vertical = events.at(-1)
      chart.setCrosshair({ time: bar.time, price: bar.close })
      await window.harness.frames(2)
      const withPrice = events.at(-1)
      // 时间不是某根的开盘时间：没有这一根，不画。
      chart.setCrosshair({ time: bar.time + 1, price: null })
      await window.harness.frames(2)
      const missing = events.at(-1)
      chart.setCrosshair({ time: bar.time, price: null })
      await window.harness.frames(2)
      const x = chart.timeToCoordinate(bar.time)!
      chart.setCrosshair(null)
      await window.harness.frames(2)
      return { index: bars.length - 20, vertical, withPrice, missing, x, cleared: events.at(-1) }
    })
    expect(placed.vertical).toMatchObject({ index: placed.index, external: true, price: null, y: null })
    expect(placed.withPrice).toMatchObject({ index: placed.index, external: true })
    expect(placed.withPrice!.y).not.toBeNull()
    expect(placed.missing).toMatchObject({ index: null, external: false })
    expect(placed.cleared).toMatchObject({ index: null, external: false })
    // 摆在那里的时候，竖线真的画在那一列上，换一列没有。
    await page.evaluate((time) => window.harness.chart!.setCrosshair({ time, price: null }), (await barTime(page)).time)
    await page.evaluate(() => window.harness.frames(2))
    expect(await columnInk(page, placed.x)).toBeGreaterThan(50)
    expect(await columnInk(page, placed.x + 40)).toBe(0)
    await page.evaluate(() => window.harness.chart!.setCrosshair(null))
    await page.evaluate(() => window.harness.frames(2))
    expect(await columnInk(page, placed.x)).toBe(0)
  })

  type Seen = { index: number | null; external: boolean }

  /** 十字线层整张画布的不透明像素数：图上没有十字线（也没有别的顶层内容）时是 0。 */
  const layerInk = (page: Page) =>
    page.evaluate(() => {
      const canvas = window.harness.chart!.element.querySelectorAll('canvas')[1]
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      let count = 0
      for (let at = 3; at < data.length; at += 4) if (data[at] > 0) count++
      return count
    })

  /** 开始记十字线事件（挂在 window.events 上），返回读取已记事件的函数。 */
  const record = async (page: Page) => {
    await page.evaluate(() => {
      const events: Seen[] = []
      Object.assign(window, { events })
      window.harness.chart!.subscribeCrosshair((event) => events.push(event))
    })
    return () => page.evaluate(() => (window as unknown as { events: Seen[] }).events)
  }

  const settle = (page: Page) => page.evaluate(() => window.harness.frames(3))

  test('指针在图上一动，摆的十字线就摘掉；指针走了，图上没有十字线', async ({ page }) => {
    const target = await barTime(page)
    const events = await record(page)
    const x = await page.evaluate((time) => {
      window.harness.chart!.setCrosshair({ time, price: null })
      return window.harness.chart!.timeToCoordinate(time)!
    }, target.time)
    await settle(page)
    expect((await events()).at(-1)).toMatchObject({ index: target.index, external: true })
    expect(await columnInk(page, x)).toBeGreaterThan(50)

    const box = (await page.locator('canvas').nth(1).boundingBox())!
    await page.mouse.move(box.x + 100, box.y + 100)
    await page.mouse.move(box.x + 140, box.y + 120)
    await settle(page)
    // 指针一动：摆的那条摘掉，画的是指针的。
    expect(await columnInk(page, x)).toBe(0)
    const during = (await events()).at(-1)!
    expect(during.external).toBe(false)
    expect(during.index).not.toBeNull()

    // 指针走了：图上什么都没有，摆的那条不再露出来。
    await page.mouse.move(box.x + box.width + 50, box.y + box.height + 50)
    await settle(page)
    expect((await events()).at(-1)).toMatchObject({ index: null, external: false })
    expect(await layerInk(page)).toBe(0)
  })

  test('指针只在价格轴上动也算在这张图上动：摆的十字线摘掉', async ({ page }) => {
    const target = await barTime(page)
    const events = await record(page)
    await page.evaluate((time) => window.harness.chart!.setCrosshair({ time, price: null }), target.time)
    await settle(page)
    expect(await layerInk(page)).toBeGreaterThan(50)
    const box = (await page.locator('canvas').nth(1).boundingBox())!
    // 右边的价格轴上：不在绘图区，指针自己没有十字线。
    await page.mouse.move(box.x + box.width - 20, box.y + 100)
    await page.mouse.move(box.x + box.width - 20, box.y + 120)
    await settle(page)
    expect((await events()).at(-1)).toMatchObject({ index: null, external: false })
    expect(await layerInk(page)).toBe(0)
  })

  test('摆在指针底下：马上画摆的那条；指针再一动，又是指针的', async ({ page }) => {
    const target = await barTime(page)
    const events = await record(page)
    const box = (await page.locator('canvas').nth(1).boundingBox())!
    await page.mouse.move(box.x + 100, box.y + 100)
    await page.mouse.move(box.x + 140, box.y + 120)
    await settle(page)
    expect((await events()).at(-1)).toMatchObject({ external: false })
    const x = await page.evaluate((time) => {
      window.harness.chart!.setCrosshair({ time, price: null })
      return window.harness.chart!.timeToCoordinate(time)!
    }, target.time)
    await settle(page)
    expect((await events()).at(-1)).toMatchObject({ index: target.index, external: true })
    expect(await columnInk(page, x)).toBeGreaterThan(50)
    await page.mouse.move(box.x + 150, box.y + 125)
    await settle(page)
    expect((await events()).at(-1)).toMatchObject({ external: false })
    expect(await columnInk(page, x)).toBe(0)
  })

  test('不是指针引起的重算不摘：补历史、缩放、滚动之后还在原来那根柱上', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const chart = window.harness.chart!
      const bars = window.harness.history
      const events: (Seen & { time: number | null })[] = []
      const target = bars[bars.length - 20]
      chart.subscribeCrosshair((event) => events.push({ ...event, time: event.bar?.time ?? null }))
      // 先只有后一段数据，摆在其中一根上；再补前面的历史，序号整体后移，摆的还是那一根。
      chart.mainSeries().setData(bars.slice(100))
      await window.harness.frames(2)
      chart.setCrosshair({ time: target.time, price: null })
      await window.harness.frames(2)
      const before = events.at(-1)!
      chart.mainSeries().prependData(bars.slice(0, 100))
      await window.harness.frames(3)
      const prepended = events.at(-1)!
      chart.zoom(1.2)
      chart.scrollBars(3)
      await window.harness.frames(40)
      const moved = events.at(-1)!
      return { time: target.time, before, prepended, moved, x: chart.timeToCoordinate(target.time) }
    })
    expect(result.before).toMatchObject({ index: result.before.index, external: true, time: result.time })
    expect(result.prepended).toMatchObject({ index: result.before.index! + 100, external: true, time: result.time })
    expect(result.moved).toMatchObject({ external: true, time: result.time })
    expect(await columnInk(page, result.x!)).toBeGreaterThan(50)
  })

  /** 从右数第 20 根的开盘时间与序号。 */
  const barTime = (page: Page) =>
    page.evaluate(() => {
      const bars = window.harness.history
      return { time: bars[bars.length - 20].time, index: bars.length - 20 }
    })
})

test('光标没动、价格轴变了：再发一次事件，价格是光标那一格现在的价格（宿主据此让别的图的横线跟上）', async ({
  page,
}) => {
  await page.evaluate(() => {
    const events: { price: number | null; y: number | null }[] = []
    Object.assign(window, { events })
    window.harness.chart!.subscribeCrosshair((event) => events.push(event))
  })
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await page.mouse.move(box.x + 100, box.y + 100)
  await page.mouse.move(box.x + 140, box.y + 120)
  const result = await page.evaluate(async () => {
    const chart = window.harness.chart!
    const events = (window as unknown as { events: { price: number | null; y: number | null }[] }).events
    await window.harness.frames(2)
    const before = events.at(-1)!
    // 光标不动，把可见范围换到价格差得多的一段：价格轴重新适配。
    chart.setVisibleLogicalRange({ from: 0, to: 40 })
    await window.harness.frames(60)
    const after = events.at(-1)!
    return { before, after, expected: chart.coordinateToPrice(after.y! - chart.panes()[0].top) }
  })
  expect(result.after.y).toBe(result.before.y)
  expect(result.after.price).not.toBeCloseTo(result.before.price!, 0)
  expect(result.after.price).toBeCloseTo(result.expected!, 6)
})

test('单击 / 双击事件：给出那根 K 线、窗格和价格；拖过的不算单击', async ({ page }) => {
  await page.evaluate(() => {
    const events: unknown[] = []
    Object.assign(window, { events })
    const chart = window.harness.chart!
    chart.subscribeClick((event) => events.push({ kind: 'click', ...event }))
    chart.subscribeDblClick((event) => events.push({ kind: 'dbl', ...event }))
  })
  const target = await page.evaluate(() => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    const bar = bars[bars.length - 20]
    return {
      x: chart.timeToCoordinate(bar.time)!,
      y: chart.priceToCoordinate(bar.close)!,
      time: bar.time,
      price: bar.close,
    }
  })
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await page.mouse.click(box.x + target.x, box.y + target.y)
  await page.mouse.move(box.x + 200, box.y + 200)
  await page.mouse.down()
  await page.mouse.move(box.x + 260, box.y + 210, { steps: 5 })
  await page.mouse.up()
  await page.mouse.dblclick(box.x + target.x, box.y + target.y)
  const events = await page.evaluate(
    () => (window as unknown as { events: { kind: string; time: number; pane: string; price: number }[] }).events,
  )
  expect(events.map((event) => event.kind)).toEqual(['click', 'click', 'click', 'dbl'])
  const first = events[0]
  expect(first.time).toBe(target.time)
  expect(first.pane).toBe('main')
  expect(Math.abs(first.price - target.price)).toBeLessThan(1)
})

test.describe('可画层（照 lightweight-charts 的 primitive）', () => {
  test('画的时候拿到的坐标跟公开坐标接口一致；摘掉后不再画', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const chart = window.harness.chart!
      const bars = window.harness.history
      const index = bars.length - 5
      const seen: { x: number; y: number }[] = []
      const detach = chart.attachPrimitive({
        draw: (scope) => {
          seen.push({ x: scope.x(index), y: scope.y(bars[index].close) })
        },
      })
      await window.harness.frames(3)
      const drawn = seen.length
      const now = { x: chart.logicalToCoordinate(index), y: chart.priceToCoordinate(bars[index].close)! }
      detach()
      chart.zoom(1.5)
      await window.harness.frames(10)
      return { first: seen[drawn - 1], drawn, after: seen.length, ...now }
    })
    expect(result.drawn).toBeGreaterThan(0)
    expect(result.first.x).toBeCloseTo(result.x, 6)
    expect(result.first.y).toBeCloseTo(result.y, 6)
    expect(result.after).toBe(result.drawn)
  })

  test('自动缩放把可画层要的价格范围包进来', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const chart = window.harness.chart!
      const high = Math.max(...window.harness.history.map((bar) => bar.high)) + 500
      chart.attachPrimitive({ autoscale: () => ({ low: high - 1, high }) })
      await new Promise((resolve) => setTimeout(resolve, 600))
      return { high, top: chart.coordinateToPrice(0)! }
    })
    expect(result.top).toBeGreaterThan(result.high)
  })

  test('命中测试：悬停换鼠标样式，单击事件带上命中的 id', async ({ page }) => {
    await page.evaluate(() => {
      const events: unknown[] = []
      Object.assign(window, { events })
      const chart = window.harness.chart!
      chart.attachPrimitive({
        hitTest: (x, y) => (x > 100 && x < 200 && y > 100 && y < 200 ? { id: 'box', cursor: 'pointer' } : null),
      })
      chart.subscribeClick((event) => events.push(event.hovered))
    })
    const box = (await page.locator('canvas').nth(1).boundingBox())!
    await page.mouse.move(box.x + 150, box.y + 150)
    await expect(page.locator('canvas').nth(1)).toHaveCSS('cursor', 'pointer')
    await page.mouse.click(box.x + 150, box.y + 150)
    await page.mouse.click(box.x + 300, box.y + 300)
    await expect(page.locator('canvas').nth(1)).toHaveCSS('cursor', 'crosshair')
    expect(await page.evaluate(() => (window as unknown as { events: unknown[] }).events)).toEqual(['box', null])
  })

  test('还在动的可画层引擎会续帧；停了就不再画', async ({ page }) => {
    const result = await page.evaluate(async () => {
      const chart = window.harness.chart!
      let draws = 0
      let moving = true
      chart.attachPrimitive({
        layer: 'top',
        draw: () => {
          draws++
        },
        animating: () => moving,
      })
      await new Promise((resolve) => setTimeout(resolve, 300))
      const whileMoving = draws
      moving = false
      await window.harness.frames(3)
      const stopped = draws
      await new Promise((resolve) => setTimeout(resolve, 300))
      return { whileMoving, stopped, later: draws }
    })
    expect(result.whileMoving).toBeGreaterThan(10)
    expect(result.later).toBe(result.stopped)
  })
})

test('价格线：加上、改价、删掉；给了 id 的悬停变手形、单击带上 id', async ({ page }) => {
  await page.evaluate(() => {
    const events: unknown[] = []
    Object.assign(window, { events })
    const chart = window.harness.chart!
    const close = window.harness.history.at(-1)!.close
    const line = chart.createPriceLine({ price: close - 20, color: '#4fa3ff', title: '委托', id: 'order-1' })
    Object.assign(window, { line })
    chart.subscribeClick((event) => events.push(event.hovered))
  })
  await page.evaluate(() => window.harness.frames(3))
  const y = await page.evaluate(() =>
    window.harness.chart!.priceToCoordinate(
      (window as unknown as { line: { options(): { price: number } } }).line.options().price,
    )!,
  )
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await page.mouse.move(box.x + 300, box.y + y)
  await expect(page.locator('canvas').nth(1)).toHaveCSS('cursor', 'pointer')
  await page.mouse.click(box.x + 300, box.y + y)
  await page.evaluate(async () => {
    const line = (window as unknown as { line: { applyOptions(patch: object): void; remove(): void } }).line
    line.applyOptions({ price: window.harness.history.at(-1)!.close - 60 })
    await window.harness.frames(3)
  })
  await page.mouse.move(box.x + 300, box.y + y + 1)
  await page.mouse.click(box.x + 300, box.y + y)
  expect(await page.evaluate(() => (window as unknown as { events: unknown[] }).events)).toEqual(['order-1', null])
  await page.evaluate(() => (window as unknown as { line: { remove(): void } }).line.remove())
})

test('能拖的价格线：上下拖改价、图不跟着平移，松手报新价；单击不算拖；Esc 放回原处', async ({ page }) => {
  type Win = { drags: { phase: string; price: number }[]; clicks: unknown[]; line: { options(): { price: number } } }
  await page.evaluate(() => {
    const chart = window.harness.chart!
    const close = window.harness.history.at(-1)!.close
    const line = chart.createPriceLine({
      price: close - 20,
      color: '#ff6a1f',
      title: '告警',
      id: 'alert-1',
      draggable: true,
    })
    const drags: unknown[] = []
    const clicks: unknown[] = []
    line.subscribeDrag((event) => drags.push(event))
    chart.subscribeClick((event) => clicks.push(event.hovered))
    Object.assign(window, { line, drags, clicks })
  })
  await page.evaluate(() => window.harness.frames(3))
  const canvas = page.locator('canvas').nth(1)
  const box = (await canvas.boundingBox())!
  const yOf = (price: number) => page.evaluate((value) => window.harness.chart!.priceToCoordinate(value)!, price)
  const start = await page.evaluate(() => (window as unknown as Win).line.options().price)
  const y = await yOf(start)
  const before = await page.evaluate(() => window.harness.chart!.visibleLogicalRange())
  await page.mouse.move(box.x + 300, box.y + y)
  await expect(canvas).toHaveCSS('cursor', 'ns-resize')
  // 单击：不算拖，单击事件带 id。
  await page.mouse.click(box.x + 300, box.y + y)
  // 往上拖 40px，横着也挪一点：线跟着走，图不平移。
  await page.mouse.down()
  await page.mouse.move(box.x + 260, box.y + y - 20, { steps: 4 })
  await page.mouse.move(box.x + 240, box.y + y - 40, { steps: 4 })
  await page.mouse.up()
  const result = await page.evaluate(() => ({
    ...(window as unknown as Win),
    price: (window as unknown as Win).line.options().price,
    range: window.harness.chart!.visibleLogicalRange(),
  }))
  expect(result.clicks).toEqual(['alert-1'])
  expect(result.range).toEqual(before)
  expect(result.price).toBeGreaterThan(start)
  expect(result.drags[0]).toEqual({ phase: 'start', price: start })
  expect(result.drags.at(-1)).toEqual({ phase: 'end', price: result.price })
  expect(Math.abs((await yOf(result.price)) - (y - 40))).toBeLessThanOrEqual(1)
  // 再拖，半路按 Esc：放回原处。
  const y2 = await yOf(result.price)
  await page.mouse.move(box.x + 240, box.y + y2)
  await page.mouse.down()
  await page.mouse.move(box.x + 240, box.y + y2 + 30, { steps: 4 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  const after = await page.evaluate(() => ({
    price: (window as unknown as Win).line.options().price,
    last: (window as unknown as Win).drags.at(-1),
  }))
  expect(after).toEqual({ price: result.price, last: { phase: 'cancel', price: result.price } })
})

test("带标签条的价格线：✕ 命中「id:close」、单击事件带上它；hitAt 认得出线与 ✕；'out' 的线不动、只报拖到的价", async ({
  page,
}) => {
  type Win = { drags: { phase: string; price: number }[]; clicks: unknown[]; line: { options(): { price: number } } }
  await page.evaluate(() => {
    const chart = window.harness.chart!
    const close = window.harness.history.at(-1)!.close
    const line = chart.createPriceLine({
      price: close - 20,
      color: '#ff6a1f',
      title: '持仓',
      body: '多 1',
      id: 'position',
      tag: true,
      closable: true,
      draggable: 'out',
    })
    const drags: unknown[] = []
    const clicks: unknown[] = []
    line.subscribeDrag((event) => drags.push(event))
    chart.subscribeClick((event) => clicks.push(event.hovered))
    Object.assign(window, { line, drags, clicks })
  })
  await page.evaluate(() => window.harness.frames(3))
  const canvas = page.locator('canvas').nth(1)
  const box = (await canvas.boundingBox())!
  const yOf = (price: number) => page.evaluate((value) => window.harness.chart!.priceToCoordinate(value)!, price)
  const start = await page.evaluate(() => (window as unknown as Win).line.options().price)
  const y = await yOf(start)
  // 标签条画在左边 44px 起；找 ✕：从标签条往右扫 hitAt，第一个返回 'position:close' 的位置。
  const scan = await page.evaluate((lineY) => {
    const chart = window.harness.chart!
    const found: Record<string, number> = {}
    for (let x = 40; x < 300; x++) {
      const id = chart.hitAt(x, lineY)
      if (id !== null && !(id in found)) found[id] = x
    }
    return { found, off: chart.hitAt(200, lineY - 40) }
  }, y)
  expect(Object.keys(scan.found).sort()).toEqual(['position', 'position:close'])
  expect(scan.off).toBeNull()
  const closeX = scan.found['position:close'] + 4
  await page.mouse.move(box.x + closeX, box.y + y)
  await expect(canvas).toHaveCSS('cursor', 'pointer')
  await page.mouse.click(box.x + closeX, box.y + y)
  expect(await page.evaluate(() => (window as unknown as Win).clicks)).toEqual(['position:close'])
  // 从标签条上按住往上拖 40px：线不动，报拖到的价；松手报最后到的价。
  const before = await page.evaluate(() => window.harness.chart!.visibleLogicalRange())
  await page.mouse.move(box.x + 50, box.y + y)
  await page.mouse.down()
  await page.mouse.move(box.x + 50, box.y + y - 20, { steps: 4 })
  await page.mouse.move(box.x + 50, box.y + y - 40, { steps: 4 })
  await page.mouse.up()
  const result = await page.evaluate(() => ({
    drags: (window as unknown as Win).drags,
    price: (window as unknown as Win).line.options().price,
    range: window.harness.chart!.visibleLogicalRange(),
  }))
  expect(result.price).toBe(start)
  expect(result.range).toEqual(before)
  expect(result.drags[0]).toEqual({ phase: 'start', price: start })
  const last = result.drags.at(-1)!
  expect(last.phase).toBe('end')
  expect(last.price).toBeGreaterThan(start)
  expect(Math.abs((await yOf(last.price)) - (y - 40))).toBeLessThanOrEqual(1)
})

test('同一时间开的几根柱是几根：append 新开一根，replace 改最后一根；时间 → x 取那个时间的第一根', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const chart = window.harness.chart!
    const main = chart.mainSeries()
    const last = main.bars().at(-1)!
    const next = {
      ...last,
      time: last.time + 60_000,
      open: last.close,
      high: last.close,
      low: last.close,
      close: last.close,
      volume: 1,
    }
    const before = main.bars().length
    main.update(next, 'append')
    main.update({ ...next, close: next.close + 1, high: next.close + 1 }, 'append')
    main.update({ ...next, close: next.close + 2, high: next.close + 2 }, 'replace')
    await window.harness.frames(2)
    const bars = [...main.bars()]
    const x = chart.timeToCoordinate(next.time)
    const first = chart.logicalToCoordinate(before)
    main.pop(2)
    await window.harness.frames(2)
    return {
      left: main.bars().length - before,
      added: bars.length - before,
      closes: bars.slice(-2).map((bar) => bar.close - next.close),
      x,
      first,
    }
  })
  expect(result.added).toBe(2)
  expect(result.left).toBe(0)
  expect(result.closes).toEqual([0, 2])
  expect(result.x).toBeCloseTo(result.first!, 6)
})

test('加序列：5 分钟柱对在 1 分钟的主序列上，barAt 给对上的那根；画在图上；拿掉以后不画，句柄再调不做事', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const { chart, history, fiveMinute } = window.harness
    /** 主层画布上序列颜色（#4fa3ff）的像素有多少。 */
    const blue = () => {
      const canvas = document.querySelectorAll('canvas')[0]
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let count = 0
      for (let at = 0; at < data.length; at += 4)
        if (Math.abs(data[at] - 0x4f) < 8 && Math.abs(data[at + 1] - 0xa3) < 8 && Math.abs(data[at + 2] - 0xff) < 8)
          count++
      return count
    }
    const none = blue()
    const series = chart!.addSeries('line', { color: '#4fa3ff' })
    series.setData(fiveMinute)
    await window.harness.frames(2)
    const drawn = blue()
    // 每根 5 分钟柱落在开盘时间相同的那根 1 分钟柱上，中间几根没对上。
    const at = history.findIndex((bar) => bar.time === fiveMinute[1].time)
    const aligned = [series.barAt(at)?.close ?? null, series.barAt(at + 1)]
    const count = history.filter((_, index) => series.barAt(index) !== null).length
    const before = series.bars().length
    series.remove()
    series.setData([])
    await window.harness.frames(2)
    return {
      none,
      drawn,
      removed: blue(),
      aligned,
      close: fiveMinute[1].close,
      count,
      five: fiveMinute.length,
      before,
      after: series.bars().length,
    }
  })
  expect(result.aligned).toEqual([result.close, null])
  // 只有开在主序列第一根之前的那根 5 分钟柱可能没对上（主序列不从整 5 分钟开始时）。
  expect(result.count).toBeGreaterThanOrEqual(result.five - 1)
  expect(result.none).toBe(0)
  expect(result.drawn).toBeGreaterThan(200)
  expect(result.removed).toBe(0)
  expect(result.after).toBe(result.before)
})

test('加序列放进新面板：主图下面多一格，序列的像素只在那一格里；拿掉以后副图收掉', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { chart, fiveMinute } = window.harness
    const canvas = document.querySelectorAll('canvas')[0]
    const ratio = canvas.width / canvas.clientWidth
    /** 主层画布上序列颜色（#4fa3ff）的像素：在 [from, to) 这段高度（CSS 像素）里有多少。 */
    const blue = (from: number, to: number) => {
      const data = canvas
        .getContext('2d')!
        .getImageData(0, Math.floor(from * ratio), canvas.width, Math.ceil((to - from) * ratio)).data
      let count = 0
      for (let at = 0; at < data.length; at += 4)
        if (Math.abs(data[at] - 0x4f) < 8 && Math.abs(data[at + 1] - 0xa3) < 8 && Math.abs(data[at + 2] - 0xff) < 8)
          count++
      return count
    }
    const before = chart!.panes().map((pane) => pane.id)
    const series = chart!.addSeries('line', { color: '#4fa3ff', pane: 'cmp' })
    series.setData(fiveMinute)
    await window.harness.frames(3)
    const panes = chart!.panes()
    const main = panes[0]
    const pane = panes.find((item) => item.id === 'cmp')!
    const own = { inMain: blue(main.top, main.top + main.height), inPane: blue(pane.top, pane.top + pane.height) }
    series.remove()
    await window.harness.frames(3)
    return { before, ids: panes.map((item) => item.id), own, after: chart!.panes().map((item) => item.id), pane }
  })
  expect(result.ids).toEqual([...result.before, 'cmp'])
  expect(result.pane.height).toBeGreaterThan(30)
  expect(result.pane.up || result.pane.down).toBe(false)
  expect(result.own.inMain).toBe(0)
  expect(result.own.inPane).toBeGreaterThan(200)
  expect(result.after).toEqual(result.before)
})

test('setNow：十字线时间标签下面一行写离「现在」多久；宿主给了回放时刻就以它为准，给 null 回到墙上时间', async ({
  page,
}) => {
  // 夹具是录下的旧行情，墙上时间离它一天天远：不钉住「现在」，这条断言会随日历变（超过 30 天标签就从「N days」变成「1 month N days」）。
  // 把页面里的 Date.now 钉在夹具那根 K 线之后 5 天 3 小时。
  const barTime = await page.evaluate(() => window.harness.history[window.harness.history.length - 20].time)
  await page.clock.setFixedTime(barTime + 5 * 24 * 3_600_000 + 3 * 3_600_000)
  // 画布上的字不好读，截下 fillText：用户看到的两行字就是这里画出来的。
  const result = await page.evaluate(async () => {
    const proto = CanvasRenderingContext2D.prototype
    const original = proto.fillText
    let drawn: string[] = []
    proto.fillText = function (text: string, ...rest: [number, number, number?]) {
      drawn.push(text)
      return original.call(this, text, ...rest)
    }
    const chart = window.harness.chart!
    const bar = window.harness.history[window.harness.history.length - 20]
    const MINUTE = 60_000
    const HOUR = 60 * MINUTE
    // 十字线时间标签的两行：那一帧里画出来的字，从完整时间那行起往后数两行。
    const labelAt = async (now: (() => number) | null) => {
      chart.setNow(now)
      drawn = []
      chart.setCrosshair({ time: bar.time, price: null })
      await window.harness.frames(3)
      const at = drawn.findIndex((text) => /^[A-Z][a-z]{2} \d{4}-/.test(text))
      return drawn.slice(at, at + 2)
    }
    const out = {
      past: await labelAt(() => bar.time + 3 * HOUR + 25 * MINUTE + 59_000),
      justNow: await labelAt(() => bar.time + 20_000),
      future: await labelAt(() => bar.time - (2 * 24 * HOUR + 6 * HOUR)),
      wall: await labelAt(null),
      wallDelta: Date.now() - bar.time,
    }
    proto.fillText = original
    return out
  })
  expect(result.past[1]).toBe('3 hours 25 minutes ago')
  expect(result.justNow[1]).toBe('now')
  expect(result.future[1]).toBe('in 2 days 6 hours')
  // 第一行不变：完整时间。
  expect(result.past[0]).toBe(result.justNow[0])
  expect(result.past[0]).toMatch(/^[A-Z][a-z]{2} \d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/)
  // 给 null 回到墙上时间：钉住的「现在」比那根 K 线晚 5 天 3 小时。
  expect(result.wallDelta).toBe(5 * 24 * 3_600_000 + 3 * 3_600_000)
  expect(result.wall[1]).toBe('5 days 3 hours ago')
})

test('十字线停着不动、倒计时关着：「离现在多久」也每秒跟着现在走', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const proto = CanvasRenderingContext2D.prototype
    const original = proto.fillText
    let drawn: string[] = []
    proto.fillText = function (text: string, ...rest: [number, number, number?]) {
      drawn.push(text)
      return original.call(this, text, ...rest)
    }
    const chart = window.harness.chart!
    chart.applyOptions({ lastPrice: { countdown: false } })
    const bar = window.harness.history[window.harness.history.length - 20]
    const MINUTE = 60_000
    let now = bar.time + 5 * MINUTE
    chart.setNow(() => now)
    chart.setCrosshair({ time: bar.time, price: null })
    // 等十字线与刻度的动效走完，画面静止
    await new Promise((resolve) => setTimeout(resolve, 800))
    const ago = () => {
      const at = drawn.map((text) => /^[A-Z][a-z]{2} \d{4}-/.test(text)).lastIndexOf(true)
      return at < 0 ? null : drawn[at + 1]
    }
    const before = ago()
    // 只拨钟，不碰图：重画只能来自每秒的计时
    now += 10 * MINUTE
    drawn = []
    await new Promise((resolve) => setTimeout(resolve, 1300))
    const after = ago()
    chart.setNow(null)
    proto.fillText = original
    return { before, after }
  })
  expect(result.before).toBe('5 minutes ago')
  expect(result.after).toBe('15 minutes ago')
})

test('第一帧画完就停：刻度一出现就到位，之后不再预约逐帧重画（不为它白画 180ms 的淡入）', async ({ page }) => {
  const requested = await page.evaluate(async () => {
    // 挂图、喂数据、画完三帧之后，静止的图不该再有任何帧请求（脉冲、倒计时、动量都关着）。
    let count = 0
    const original = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) => {
      count++
      return original(callback)
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
    window.requestAnimationFrame = original
    return count
  })
  expect(requested).toBe(0)
})

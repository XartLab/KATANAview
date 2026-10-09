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

  test('图上有光标时以光标为准；光标走了，摆的那条露出来', async ({ page }) => {
    const target = await barTime(page)
    await page.evaluate((time) => {
      const events: { index: number | null; external: boolean }[] = []
      Object.assign(window, { events })
      window.harness.chart!.subscribeCrosshair((event) => events.push(event))
      window.harness.chart!.setCrosshair({ time, price: null })
    }, target.time)
    const box = (await page.locator('canvas').nth(1).boundingBox())!
    await page.mouse.move(box.x + 100, box.y + 100)
    await page.mouse.move(box.x + 140, box.y + 120)
    const events = () =>
      page.evaluate(() => (window as unknown as { events: { index: number | null; external: boolean }[] }).events)
    // 光标在图上：后来的事件都是光标的，不是摆的。
    const during = (await events()).slice(1)
    expect(during.length).toBeGreaterThan(0)
    expect(during.every((event) => !event.external && event.index !== null)).toBe(true)
    // 光标离开：回到摆的那条。
    await page.mouse.move(box.x + box.width + 50, box.y + box.height + 50)
    await page.evaluate(() => window.harness.frames(2))
    expect((await events()).at(-1)).toMatchObject({ index: target.index, external: true })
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
    const bars = main.bars()
    return {
      added: bars.length - before,
      closes: bars.slice(-2).map((bar) => bar.close - next.close),
      x: chart.timeToCoordinate(next.time),
      first: chart.logicalToCoordinate(before),
    }
  })
  expect(result.added).toBe(2)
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

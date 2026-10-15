import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 联动组内同步十字线与时间（#195）：测试台里并排两张图（harness 是第一张、harness2 是第二张），第一张 1 分钟、第二张 5 分钟，
// 同组、同品种，时间固定在 03:00 UTC（今天的柱从 0 点起，每分钟一根，没有空档）。断言的都是用户看得到的：
// 另一张图的图例读数（十字线那根的开高低收）、十字线层画布上的竖线与横线、可见时间范围两端对应的时刻。
// 十字线的移动用真实的鼠标，范围的挪动用真实的触控板横滑与滚轮。

const A = 'harness'
const B = 'harness2'
const SIM2 = 'SIM2USDT.P@sim'
const MIN = 60_000

type Options = {
  sync?: { crosshair?: boolean; time?: boolean }
  peer?: { symbol?: string | null; settings?: Record<string, unknown>; group?: string | null }
  settings?: Record<string, unknown>
}

/** 并排开两张同组的图，等两张都有数据。 */
async function openPair(
  page: Page,
  { sync = { crosshair: true, time: true }, peer = {}, settings = {} }: Options = {},
) {
  await page.setViewportSize({ width: 900, height: 360 })
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    group: 'A',
    width: 420,
    height: 300,
    settings: { timeframe: 'M1', ...settings },
    peer: { ...peer, settings: { timeframe: 'M5', ...peer.settings } },
    sync,
  })
  await page.waitForFunction(
    ([a, b]) => [a, b].every((id) => (window.panelHarness.chart(id)?.mainSeries().bars().length ?? 0) > 40),
    [A, B],
    { timeout: 20_000 },
  )
  await settle(page)
}

const settle = (page: Page) => page.evaluate(() => window.panelHarness.settle())

// 诊断（不合并）：两张图的十字线事件、价格范围、图例矩形、十字线层上最浓的行与列。
async function record(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { diagEvents: unknown[] }
    w.diagEvents = []
    for (const id of ['harness', 'harness2'])
      window.panelHarness.chart(id)!.subscribeCrosshair((event) => {
        w.diagEvents.push([id, Math.round(performance.now()), event.bar?.time ?? null, event.price, event.external])
        if (w.diagEvents.length > 30) w.diagEvents.shift()
      })
  })
}
const diag = (page: Page, extra: unknown) =>
  page.evaluate((extra) => {
    const out: Record<string, unknown> = { extra, now: Math.round(performance.now()) }
    out.events = (window as unknown as { diagEvents?: unknown[] }).diagEvents
    for (const id of ['harness', 'harness2']) {
      const chart = window.panelHarness.chart(id)!
      const canvas = chart.element.querySelectorAll('canvas')[1]
      const rect = canvas.getBoundingClientRect()
      const dpr = canvas.width / rect.width
      const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      let bestRow = -1,
        bestRowN = 0,
        bestCol = -1,
        bestColN = 0
      for (let r = 0; r < height; r++) {
        let n = 0
        for (let c = 0; c < width; c++) if (data[(r * width + c) * 4 + 3] > 0) n++
        if (n > bestRowN) [bestRow, bestRowN] = [r, n]
      }
      for (let c = 0; c < width; c++) {
        let n = 0
        for (let r = 0; r < height; r++) if (data[(r * width + c) * 4 + 3] > 0) n++
        if (n > bestColN) [bestCol, bestColN] = [c, n]
      }
      const legend = document
        .querySelector(`#${id === 'harness' ? 'pane' : 'pane2'} .kc-legend`)!
        .getBoundingClientRect()
      out[id] = {
        rect: [rect.left, rect.top, rect.width, rect.height].map(Math.round),
        dpr,
        panes: chart.panes(),
        range: chart.visiblePriceRange(),
        logical: chart.visibleLogicalRange(),
        row: [bestRow / dpr, bestRowN],
        col: [bestCol / dpr, bestColN],
        legend: [legend.left, legend.top, legend.right, legend.bottom].map(Math.round),
        cursor: (canvas as HTMLElement).style.cursor,
      }
    }
    return JSON.stringify(out)
  }, extra)

/**
 * 鼠标移到 id 那张图里从右数第 back 根的收盘价上；返回那根的开盘时间与收盘价。
 * 鼠标事件在页面的下一帧才被处理（负载高时晚几帧），所以先等这张图自己的十字线画出来（光标设成箭头的图不画，传 drawn = false），
 * 同组别的图收到的消息是同一个事件里发的，在同一帧画。
 */
async function hover(page: Page, id: string, back = 20, drawn = true) {
  const at = await page.evaluate(
    ([id, back]) => {
      const chart = window.panelHarness.chart(id)!
      const bars = chart.mainSeries().bars()
      const bar = bars[bars.length - back]
      const overlay = chart.element.querySelectorAll('canvas')[1].getBoundingClientRect()
      return {
        time: bar.time,
        close: bar.close,
        x: overlay.left + chart.timeToCoordinate(bar.time)!,
        y: overlay.top + chart.priceToCoordinate(bar.close)!,
      }
    },
    [id, back] as const,
  )
  await page.mouse.move(at.x, at.y)
  if (drawn)
    try {
      await expect.poll(async () => (await ink(page, id)).total).toBeGreaterThan(0)
    } catch {
      const hit = await page.evaluate(
        ([x, y]) => {
          const el = document.elementFromPoint(x, y) as HTMLElement | null
          return el ? `${el.tagName}.${el.className}` : null
        },
        [at.x, at.y] as const,
      )
      throw new Error(`hover ${id} 没画十字线 ${await diag(page, { id, at, hit })}`)
    }
  else await page.waitForTimeout(300)
  await settle(page)
  return at
}

/** 鼠标离开所有图；等两张图的十字线层都清空（离开的事件同样在下一帧才被处理）。 */
async function leave(page: Page) {
  await page.mouse.move(5, 340)
  await expect.poll(async () => (await ink(page, A)).total + (await ink(page, B)).total).toBe(0)
  await settle(page)
}

/** 改工作区的同步开关。开关经 React 的 effect 才落到各张图上（负载高时要好几帧），等它落定再往下做。 */
async function setSync(page: Page, patch: { crosshair?: boolean; time?: boolean }) {
  await page.evaluate((patch) => window.panelHarness.setSync(patch), patch)
  await page.waitForTimeout(300)
  await settle(page)
}

/** id 那张图里开盘时间不晚于 time 的最后一根（包含那一刻的柱）。 */
const containing = (page: Page, id: string, time: number) =>
  page.evaluate(
    ([id, time]) => {
      const chart = window.panelHarness.chart(id)!
      const bar = chart
        .mainSeries()
        .bars()
        .filter((item) => item.time <= time)
        .at(-1)!
      return {
        time: bar.time,
        close: bar.close,
        x: chart.timeToCoordinate(bar.time)!,
        precision: chart.options().precision!,
      }
    },
    [id, time] as const,
  )

/**
 * 十字线层（第二张画布）上看得到的线：竖线 = 主图高度内、x 附近三列的不透明像素数（不含横线所在的那几行：横线穿过这几列也会留下点，
 * 所以不数）；横线 = y 附近三行、整个绘图区宽里的不透明像素数（不含竖线所在的那几列）。不给 x / y 就数整张画布。
 * 线是 4 像素实、4 像素虚。
 */
function ink(page: Page, id: string, at: { x?: number; y?: number } = {}) {
  return page.evaluate(
    ([id, at]) => {
      const chart = window.panelHarness.chart(id)!
      const canvas = chart.element.querySelectorAll('canvas')[1]
      const dpr = canvas.width / canvas.getBoundingClientRect().width
      const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      const main = chart.panes()[0]
      const opaque = (column: number, row: number) => data[(row * width + column) * 4 + 3] > 0
      const top = Math.floor(main.top * dpr)
      const bottom = Math.floor((main.top + main.height) * dpr)
      const plotRight = Math.floor((chart.element.getBoundingClientRect().width - 80) * dpr)
      let total = 0
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) total++
      let vertical = 0
      let horizontal = 0
      const column = at.x === undefined ? null : Math.round(at.x * dpr)
      const lineRow = at.y === undefined ? null : Math.round((main.top + at.y) * dpr)
      if (column !== null)
        for (let row = top; row < bottom; row++) {
          if (lineRow !== null && Math.abs(row - lineRow) <= 1) continue
          for (let k = -1; k <= 1; k++) if (opaque(column + k, row)) vertical++
        }
      if (lineRow !== null) {
        const row = lineRow
        for (let c = 0; c < plotRight; c++) {
          if (column !== null && Math.abs(c - column) <= 3) continue
          for (let k = -1; k <= 1; k++) if (row + k < height && opaque(c, row + k)) horizontal++
        }
      }
      return { vertical, horizontal, total, plotHeight: bottom - top, plotWidth: plotRight }
    },
    [id, at] as const,
  )
}

/**
 * id 那张图的图例里「收」的读数（用户看到的那几个字：数字滚动时旧字还留在 DOM 里，是 aria-hidden 的，不算）。
 * 图例还没有数时是空串。
 */
const legendClose = (page: Page, id: string) =>
  page.evaluate((id) => {
    const values = document.querySelectorAll(
      `#${id === 'harness' ? 'pane' : 'pane2'} .kc-legend-row.is-symbol .kc-legend-kv.is-value`,
    )
    const row = Array.from(values).find((item) => item.querySelector('i')?.textContent === '收')
    return row
      ? Array.from(row.querySelectorAll('.k-roll-slot'))
          .map((slot) => slot.lastElementChild?.textContent)
          .join('')
      : ''
  }, id)

const fixed = (peer: { close: number; precision: number }) => peer.close.toFixed(peer.precision)

/** 可见范围两端对应的时刻（毫秒）：每张图的柱是每个周期一根、没有空档，所以序号和时刻是线性的。 */
const edges = (page: Page, id: string) =>
  page.evaluate((id) => {
    const chart = window.panelHarness.chart(id)!
    const bars = chart.mainSeries().bars()
    const step = chart.options().intervalMs!
    if (bars.at(-1)!.time - bars[0].time !== (bars.length - 1) * step) throw new Error('柱不是等距的')
    const range = chart.visibleLogicalRange()!
    return { from: bars[0].time + range.from * step, to: bars[0].time + range.to * step }
  }, id)

/** 鼠标移到 id 那张图的中间，在那里做触控板横滑 / 滚轮（times 次）。 */
async function gesture(page: Page, id: string, wheel: { deltaX?: number; deltaY?: number }, times = 1) {
  const box = await page.evaluate((id) => {
    const rect = window.panelHarness.chart(id)!.element.querySelectorAll('canvas')[1].getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  }, id)
  await page.mouse.move(box.x, box.y)
  for (let k = 0; k < times; k++) {
    await page.mouse.wheel(wheel.deltaX ?? 0, wheel.deltaY ?? 0)
    await page.waitForTimeout(100)
  }
  await page.waitForTimeout(900)
  await settle(page)
}

test.describe('十字线', () => {
  test('悬停一张，另一张在包含那一刻的柱上画十字线，图例读数对得上，同品种连价格横线一起', async ({ page }) => {
    await openPair(page)
    await record(page)
    // 没悬停时两张图的十字线层是空的。
    expect((await ink(page, B)).total).toBe(0)

    const hovered = await hover(page, A)
    // 1 分钟图的这一刻，在 5 分钟图上落到包含它的那一根（开盘时间不晚于它、相差不到 5 分钟）。
    const peer = await containing(page, B, hovered.time)
    expect(peer.time).toBeLessThanOrEqual(hovered.time)
    expect(hovered.time - peer.time).toBeLessThan(5 * MIN)
    expect(peer.time).not.toBe(hovered.time) // 挑的这一刻不在 5 分钟的整点上，才分得出「落到包含它的柱」

    // 图例：十字线那根的收盘价。
    await expect.poll(() => legendClose(page, B)).toBe(fixed(peer))
    // 画布：竖线在那一根的位置上（一整条虚线，约一半的像素），换一个别的位置没有线。
    const lineY = await priceY(page, B, hovered.close)
    const line = await ink(page, B, { x: peer.x, y: lineY })
    expect(line.vertical).toBeGreaterThan(line.plotHeight * 0.3)
    // 别的位置没有竖线（价格横线穿过的那几行不数）。
    const off = (await ink(page, B, { x: peer.x + 60, y: lineY })).vertical
    if (off !== 0 || line.horizontal <= line.plotWidth * 0.3)
      throw new Error(`横线不对 ${await diag(page, { hovered, peer, lineY, off, line })}`)

    // 光标离开：另一张的十字线收起，图例回到最新一根。
    await leave(page)
    expect((await ink(page, B)).total).toBe(0)
    const last = await page.evaluate(() => window.panelHarness.chart('harness2')!.mainSeries().bars().at(-1)!.close)
    await expect.poll(() => legendClose(page, B)).toBe(last.toFixed(peer.precision))
  })

  test('光标不动、这张图的价格轴重新适配：另一张的价格横线跟着这张读到的价格走', async ({ page }) => {
    // 时间不同步：第二张的价格轴不动，只看它的横线。
    await openPair(page, { sync: { crosshair: true, time: false } })
    const hovered = await hover(page, A)
    const before = await priceY(page, B, hovered.close)
    const { x } = await containing(page, B, hovered.time)
    expect((await ink(page, B, { x, y: before })).horizontal).toBeGreaterThan(100)

    // 鼠标不动，第一张换到更早的一段（悬停的那根还看得到），价格轴重新适配，鼠标那一格的价格变了。
    const read = () =>
      page.evaluate(
        ([pageY]) => {
          const chart = window.panelHarness.chart('harness')!
          const overlay = chart.element.querySelectorAll('canvas')[1].getBoundingClientRect()
          return chart.coordinateToPrice(pageY - overlay.top - chart.panes()[0].top)!
        },
        [hovered.y] as const,
      )
    await page.evaluate(() => {
      const chart = window.panelHarness.chart('harness')!
      const range = chart.visibleLogicalRange()!
      chart.setVisibleLogicalRange({ from: range.from - 18, to: range.to - 18 })
    })
    await expect.poll(async () => Math.abs((await priceY(page, B, await read())) - before)).toBeGreaterThan(8)
    // 价格轴停下以后，第二张的横线在第一张鼠标那一格现在的价格上，原来的位置没有线了。
    await page.waitForTimeout(1200)
    await settle(page)
    const now = await priceY(page, B, await read())
    expect(Math.abs(now - before)).toBeGreaterThan(8)
    expect((await ink(page, B, { x, y: now })).horizontal).toBeGreaterThan(100)
    expect((await ink(page, B, { x, y: before })).horizontal).toBe(0)
  })

  test('反过来悬停第二张（5 分钟）：第一张（1 分钟）在同一根的开盘时间上画', async ({ page }) => {
    await openPair(page)
    // 第二张从右数第 4 根（5 分钟的 02:45）：1 分钟那张可见的约 45 分钟里也有它。
    const hovered = await hover(page, B, 4)
    const peer = await containing(page, A, hovered.time)
    expect(peer.time).toBe(hovered.time)
    await expect.poll(() => legendClose(page, A)).toBe(fixed(peer))
    expect((await ink(page, A, { x: peer.x })).vertical).toBeGreaterThan(50)
  })

  test('不同品种只同步竖线，没有价格横线', async ({ page }) => {
    await openPair(page, { peer: { symbol: SIM2 } })
    const hovered = await hover(page, A)
    const peer = await containing(page, B, hovered.time)
    // 第二张是另一个品种：竖线在，图例读的是它自己那根。
    const line = await ink(page, B, { x: peer.x, y: 120 })
    expect(line.vertical).toBeGreaterThan(line.plotHeight * 0.3)
    await expect.poll(() => legendClose(page, B)).toBe(fixed(peer))
    // 横线：竖线以外，整条绘图区宽里几乎没有不透明像素。
    expect(line.horizontal).toBeLessThan(line.plotWidth * 0.05)
  })

  test('关掉开关不发也不收；打开又跟上；悬停中关掉，另一张的十字线收起', async ({ page }) => {
    await openPair(page, { sync: { crosshair: false, time: true } })
    await record(page)
    // 关着：悬停第一张，第二张没有十字线（反过来也一样）。
    await hover(page, A)
    expect((await ink(page, B)).total).toBe(0)
    await hover(page, B)
    // 鼠标从第一张移到第二张：第一张自己的十字线随离开收起，也没有第二张发来的。
    await expect.poll(async () => (await ink(page, A)).total).toBe(0)

    await setSync(page, { crosshair: true })
    await hover(page, A)
    expect((await ink(page, B)).total).toBeGreaterThan(100)

    // 悬停着关掉：别人摆在这张图上的十字线收起来。
    await setSync(page, { crosshair: false })
    await expect.poll(async () => (await ink(page, B)).total).toBe(0)
  })

  test('不同组、不联动的图不跟', async ({ page }) => {
    await openPair(page, { peer: { group: 'B' } })
    await hover(page, A)
    expect((await ink(page, B)).total).toBe(0)
    await leave(page)

    await openPair(page, { peer: { group: null } })
    await hover(page, A)
    expect((await ink(page, B)).total).toBe(0)
  })

  test('光标设成箭头（不画十字线）的图不发也不收', async ({ page }) => {
    // 第二张是箭头光标：第一张悬停，它不画十字线。
    await openPair(page, { peer: { settings: { cursor: 'arrow' } } })
    await hover(page, A)
    expect((await ink(page, B)).total).toBe(0)
    await leave(page)
    // 第一张是箭头光标：它不发，第二张也不画。
    await openPair(page, { settings: { cursor: 'arrow' }, peer: { settings: { cursor: 'crosshair' } } })
    await hover(page, A, 20, false)
    expect((await ink(page, A)).total).toBe(0)
    expect((await ink(page, B)).total).toBe(0)
  })

  test('光标设成圆点（也不画十字线）的图同样不发也不收', async ({ page }) => {
    await openPair(page, { peer: { settings: { cursor: 'dot' } } })
    await hover(page, A)
    expect((await ink(page, B)).total).toBe(0)
    await leave(page)
    await openPair(page, { settings: { cursor: 'dot' }, peer: { settings: { cursor: 'crosshair' } } })
    await hover(page, A, 20, false)
    expect((await ink(page, A)).total).toBe(0)
    expect((await ink(page, B)).total).toBe(0)
  })
})

/** id 那张图上价格 price 的 y（相对主图顶边）。 */
const priceY = (page: Page, id: string, price: number) =>
  page.evaluate(([id, price]) => window.panelHarness.chart(id)!.priceToCoordinate(price)!, [id, price] as const)

test.describe('时间', () => {
  test('平移、缩放一张，另一张可见范围两端的时刻跟着变，停下后对得上，也不互相拨偏', async ({ page }) => {
    await openPair(page)
    const before = await edges(page, B)
    const beforeA = await edges(page, A)

    // 第一张（1 分钟）触控板横滑到更早：第二张（5 分钟）的范围跟着往前，两端时刻对上。
    await gesture(page, A, { deltaX: -400 })
    const a1 = await edges(page, A)
    const b1 = await edges(page, B)
    expect(a1.from).toBeLessThan(beforeA.from - 5 * MIN)
    expect(b1).not.toEqual(before)
    expect(b1.from).toBeLessThan(beforeA.from - 5 * MIN)
    expect(Math.abs(b1.from - a1.from)).toBeLessThan(2000)
    expect(Math.abs(b1.to - a1.to)).toBeLessThan(2000)

    // 缩放：滚轮放大第二张，第一张的范围变窄，两端对上。
    await gesture(page, B, { deltaY: -300 })
    const a2 = await edges(page, A)
    const b2 = await edges(page, B)
    expect(b2.to - b2.from).toBeLessThan(b1.to - b1.from)
    expect(Math.abs(a2.from - b2.from)).toBeLessThan(2000)
    expect(Math.abs(a2.to - b2.to)).toBeLessThan(2000)

    // 不互相拨偏：再等一会儿，两张都不动。
    await page.waitForTimeout(800)
    expect(await edges(page, A)).toEqual(a2)
    expect(await edges(page, B)).toEqual(b2)
  })

  test('另一张放不下这个范围（间距到了上限）：正在操作的这张不被拨回来', async ({ page }) => {
    await openPair(page)
    // 第一张（1 分钟）一路放大到最大间距，可见约 7 分钟；第二张（5 分钟）同样的 7 分钟要 300 多像素一根，放不下，停在它的最大间距（约 26 分钟）。
    await gesture(page, A, { deltaY: -500 }, 40)
    const a = await edges(page, A)
    const b = await edges(page, B)
    expect(a.to - a.from).toBeLessThan(10 * MIN)
    expect(b.to - b.from).toBeGreaterThan(15 * MIN)
    // 第二张没跟上的那一部分不会再发回去把第一张拉开。
    await page.waitForTimeout(800)
    expect(await edges(page, A)).toEqual(a)
  })

  test('来了新柱引起的挪动不发：各张图自己跟着最新一根走，不带着另一张走', async ({ page }) => {
    await openPair(page)
    const before = await edges(page, B)
    const shifted = await page.evaluate(async () => {
      const chart = window.panelHarness.chart('harness')!
      const range = chart.visibleLogicalRange()!
      const last = chart.mainSeries().bars().at(-1)!
      chart.mainSeries().update({ ...last, time: last.time + 60_000 })
      await window.panelHarness.settle()
      return chart.visibleLogicalRange()!.to - range.to
    })
    // 第一张贴着最新一根，来了新柱它的范围往右挪了一根；第二张不动。
    expect(shifted).toBeCloseTo(1, 6)
    expect(await edges(page, B)).toEqual(before)
  })

  test('拖动平移：松手后的惯性滑动也跟到停下的那一刻', async ({ page }) => {
    await openPair(page)
    const box = await page.evaluate(() => {
      const rect = window.panelHarness.chart('harness')!.element.querySelectorAll('canvas')[1].getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 3 }
    })
    await page.mouse.move(box.x, box.y)
    await page.mouse.down()
    for (let k = 1; k <= 12; k++) {
      await page.mouse.move(box.x + k * 14, box.y)
      await page.waitForTimeout(16)
    }
    await page.mouse.up()
    await page.waitForTimeout(1800)
    await settle(page)
    const a = await edges(page, A)
    const b = await edges(page, B)
    expect(Math.abs(a.from - b.from)).toBeLessThan(2000)
    expect(Math.abs(a.to - b.to)).toBeLessThan(2000)
  })

  test('关掉开关、不同组的图不跟；只开十字线不开时间也不跟', async ({ page }) => {
    await openPair(page, { sync: { crosshair: true, time: false } })
    const before = await edges(page, B)
    await gesture(page, A, { deltaX: -400 })
    expect(await edges(page, B)).toEqual(before)

    await setSync(page, { time: true })
    await gesture(page, A, { deltaX: -400 })
    const followed = await edges(page, B)
    expect(followed).not.toEqual(before)
    expect(Math.abs(followed.from - (await edges(page, A)).from)).toBeLessThan(2000)

    await openPair(page, { peer: { group: 'B' } })
    const apart = await edges(page, B)
    await gesture(page, A, { deltaX: -400 })
    expect(await edges(page, B)).toEqual(apart)
  })
})

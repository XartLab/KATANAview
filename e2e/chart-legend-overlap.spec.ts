// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图例与图上的东西不重叠（#218）：窄面板里图例保持单行、不伸进右边的价格轴（照 TradingView 不换行）；极值标注不压在图例上，引线不穿过图例的字。
// 不拍截图：量用户看到的位置——图例各行在页面里的矩形（DOM），价格轴从哪里开始（引擎报的右价格轴宽），极值标注的框
// （给 roundRect、fillText 装个记录，读重画一遍时画的框和字）。模拟行情下固定在 2026-10-08 03:00 UTC。

async function openChart(page: Page, width: number, settings: Record<string, unknown> = {}) {
  await openPanel(page, { kind: 'chart', symbol: SIM1, width, height: 360, settings })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

type Box = { left: number; top: number; right: number; bottom: number }

/** 图（引擎画布）在页面里的矩形、右价格轴的宽，和主图例各行的矩形（页面坐标）。 */
const layoutOf = (page: Page) =>
  page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const frame = chart.element.getBoundingClientRect()
    const rows = [...document.querySelectorAll('.kc-legend:not(.is-pane) .kc-legend-row')].map((row) => {
      const box = row.getBoundingClientRect()
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
    })
    return { frame: { left: frame.left, top: frame.top, right: frame.right }, axis: chart.panes()[0].right, rows }
  })

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

test('窄面板：图例每行都只有一行，都在右价格轴的左边，写不下的值截掉', async ({ page }) => {
  await openChart(page, 420, { showVolume: true })
  // 价格轴的宽随字体到齐、刻度变，图例跟着它的宽重排（React 更新晚一两帧），所以等它们对上。
  await expect
    .poll(async () => {
      const { frame, axis, rows } = await layoutOf(page)
      return axis > 40 && rows.length > 0 && rows.every((row) => row.right <= frame.right - axis)
    })
    .toBe(true)
  // 每行一行高（18px），不换行；品种行里的值被截了（量写不下），悬停出全文。
  const { rows } = await layoutOf(page)
  for (const row of rows) expect(row.bottom - row.top).toBe(18)
  const values = page.locator('.kc-legend:not(.is-pane) .kc-legend-row.is-symbol .kc-legend-vals')
  expect(await values.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await values.hover()
  await expect(values).toHaveAttribute('title', /涨跌.*量/)
  // 宽的面板里一行写得下，没有截，也没有悬停提示。
  await openChart(page, 1200, { showVolume: true })
  const wide = await layoutOf(page)
  for (const row of wide.rows) expect(row.bottom - row.top).toBe(18)
  const wideValues = page.locator('.kc-legend:not(.is-pane) .kc-legend-row.is-symbol .kc-legend-vals')
  expect(await wideValues.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false)
  await wideValues.hover()
  expect(await wideValues.getAttribute('title')).toBe('')
})

/**
 * 重画一遍（滚到 shift 处），读这一遍里画在画布上的标注框：给 roundRect 装个记录（带当时的平移），给 fillText 装个记录，
 * 写着最高价的那段字，前一个 roundRect 就是它的框。坐标换成相对图表左上角的 CSS 像素。
 */
function maximaBox(page: Page, shift: number) {
  return page.evaluate(async (shift) => {
    const host = window as unknown as {
      boxes?: { x: number; y: number; w: number; h: number }[]
      texts?: unknown[]
      clips?: number
    }
    const chart = window.panelHarness.chart()!
    const dpr = devicePixelRatio
    const proto = CanvasRenderingContext2D.prototype
    if (!host.boxes) {
      const roundRect = proto.roundRect
      const fillText = proto.fillText
      host.boxes = []
      host.texts = []
      host.clips = 0
      const clip = proto.clip as (this: CanvasRenderingContext2D, rule?: CanvasFillRule) => void
      proto.clip = function (this: CanvasRenderingContext2D, rule?: CanvasFillRule) {
        // 引线从图例的边上才开始画：用 evenodd 的剪裁挖掉图例的矩形
        if (rule === 'evenodd') host.clips = (host.clips ?? 0) + 1
        clip.call(this, rule)
      } as typeof proto.clip
      proto.roundRect = function (x: number, y: number, w: number, h: number, radii?: number) {
        const m = this.getTransform()
        host.boxes!.push({ x: (x + m.e) / dpr, y: (y + m.f) / dpr, w: w / dpr, h: h / dpr })
        roundRect.call(this, x, y, w, h, radii)
      }
      proto.fillText = function (text: string, x: number, y: number) {
        host.texts!.push({ text: String(text), box: host.boxes!.at(-1) })
        fillText.call(this, text, x, y)
      }
    }
    host.boxes.length = 0
    host.texts!.length = 0
    host.clips = 0
    chart.scrollBars(shift)
    for (let i = 0; i < 4; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
    const range = chart.visibleTimeRange()!
    const visible = chart
      .mainSeries()
      .bars()
      .filter((bar) => bar.time >= range.from && bar.time <= range.to)
    const high = Math.max(...visible.map((bar) => bar.high))
    const wanted = [0, 1, 2, 3, 4].map((digits) => high.toFixed(digits))
    const found = (host.texts as { text: string; box?: { x: number; y: number; w: number; h: number } }[]).find(
      (item) => wanted.includes(item.text) && item.box && item.box.h < 30,
    )
    const rowTop = document.querySelector('.kc-legend:not(.is-pane) .kc-legend-row')!.getBoundingClientRect().bottom
    const frame = chart.element.getBoundingClientRect()
    const dot = chart.priceToCoordinate(high)
    const box = found?.box
    return {
      clips: host.clips ?? 0,
      near: dot !== null && dot - 10 < rowTop - frame.top,
      box: box ? { left: box.x, top: box.y, right: box.x + box.w, bottom: box.y + box.h } : null,
    }
  }, shift)
}

// 原来一条用例里 openChart 三次（三种宽度）、各轮询 4 个滚动位置，单 worker 安静跑 9 到 18 秒；按宽度拆成三条，每条的轮询与断言不变（#1401）。
// 「至少有一张图」的前提（最高价离图顶很近、引线被图例剪掉）原来是跨三个宽度合计的；拆开后每条各自要有：
// 行情是固定时间的模拟，2026-10-30 实测三种宽度都满足（near 都有，被剪的引线各 6 条），所以逐条断言只会更严。
for (const width of [640, 420, 900]) {
  test(`最高价标注不压在图例上：压到的话挪到图例下面（宽 ${width}）`, async ({ page }) => {
    let near = 0
    let clipped = 0
    await openChart(page, width)
    for (const shift of [0, -20, -40, -60]) {
      // 图例的矩形经 React 量好再告诉引擎，晚一两帧才重画，所以等标注框和图例对上；点在图外时标注也不画，没有框就不比。
      await expect
        .poll(
          async () => {
            const got = await maximaBox(page, shift)
            const { frame, rows } = await layoutOf(page)
            if (got.near) near = Math.max(near, 1)
            if (got.near && got.box) clipped = Math.max(clipped, got.clips)
            if (!got.box) return 0
            const box = got.box
            return rows.filter((row) =>
              overlaps(box, {
                left: row.left - frame.left,
                top: row.top - frame.top,
                right: row.right - frame.left,
                bottom: row.bottom - frame.top,
              }),
            ).length
          },
          { message: `宽 ${width}、滚 ${shift}：标注框压在图例上` },
        )
        .toBe(0)
    }
    // 前提：这张图里最高价离图顶很近（不挪的话就压在图例上）。
    expect(near).toBeGreaterThan(0)
    // 点在图例底下时引线被图例的矩形剪掉，不从字上穿过去。
    expect(clipped).toBeGreaterThan(0)
  })
}

// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import {
  FAINT,
  MAGENTA,
  RED,
  UP_BODY,
  YELLOWISH,
  change,
  count,
  expectSame,
  frames,
  near,
  openChart,
  options,
  remember,
  scan,
  steady,
} from './chart-pixels'

// 设置 › 画布（#198）：十字线样式、窗格分隔线、品种水印、坐标轴文字。每一项都断言用户看得到的：画布上的像素（线的粗细、虚实、
// 颜色与透明度、水印的位置与颜色、字的大小）和图表接口读回来的选项；改回默认后画布跟原来逐像素一样。模拟行情，时间固定在 03:00 UTC。
// 没有截图基线：这台机器生成不了官方镜像里的基线，所以「默认外观不变」靠两样证明：这里对着 main 上读出来的选项断言，
// 以及 PR 里写的改动前后画布指纹对比。

// —— 十字线 ——

type Probe = {
  /** 竖线所在行（远离标签的一行）上有笔画的设备像素数：线的粗细。 */
  thickness: number
  /** 竖线正中的像素 [r, g, b, a]。 */
  centre: number[]
  /** 沿竖线有笔画的比例：实线 1，虚线约 1/2，点线约 1/3。 */
  filled: number
  /** 横线所在列上有笔画的设备像素数。 */
  horizontal: number
  dpr: number
}

/** 摆一条十字线（竖线 + 横线），量它的粗细、颜色、虚实。 */
async function probeCrosshair(page: Page): Promise<Probe> {
  const at = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - 12]
    chart.setCrosshair({ time: bar.time, price: bar.close })
    return { x: chart.timeToCoordinate(bar.time)!, y: chart.priceToCoordinate(bar.close)! }
  })
  await frames(page)
  // 十字线在图表的下一帧才画到上层画布；按帧数等会在负载高时读到还没画的画面（#291：竖线正中读到 alpha 0）。
  // 等到用户看得到的状态：竖线所在那一段上有笔画（虚线、点线在某一点上可能是空隙，所以看整段），再等画面稳下来。
  await page.waitForFunction(
    ({ x, y }) => {
      const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[1]
      const dpr = el.width / el.getBoundingClientRect().width
      const start = Math.round((y > 100 ? 20 : y + 20) * dpr)
      const block = el.getContext('2d')!.getImageData(Math.round(x * dpr) - 8, start, 17, Math.round(60 * dpr)).data
      return block.some((value, index) => index % 4 === 3 && value > 8)
    },
    at,
    { timeout: 10_000 },
  )
  await steady(page)
  return page.evaluate(({ x, y }) => {
    const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[1]
    const ctx = el.getContext('2d')!
    const dpr = el.width / el.getBoundingClientRect().width
    const painted = (a: number) => a > 8
    // 竖线：取 y 远离横线与标签的一行量粗细，一段长 160 CSS 像素的列量虚实（横线若落在这段里，换到横线下面 40 像素起）。
    const column = Math.round(x * dpr)
    const row = Math.round((y > 100 ? 40 : y + 40) * dpr)
    const strip = ctx.getImageData(column - 8, row, 17, 1).data
    const start = Math.round((y > 100 ? 20 : y + 20) * dpr)
    const length = Math.round(60 * dpr)
    const line = ctx.getImageData(column, start, 1, length).data
    let on = 0
    for (let i = 0; i < line.length; i += 4) if (painted(line[i + 3])) on++
    // 横线：取 x 远离竖线的一列量粗细。
    const across = Math.round((x > 200 ? 60 : x + 60) * dpr)
    const height = ctx.getImageData(across, Math.round(y * dpr) - 8, 1, 17).data
    let thick = 0
    for (let i = 0; i < strip.length; i += 4) if (painted(strip[i + 3])) thick++
    let horizontal = 0
    for (let i = 0; i < height.length; i += 4) if (painted(height[i + 3])) horizontal++
    return {
      thickness: thick,
      centre: [...ctx.getImageData(column, row, 1, 1).data],
      filled: on / (line.length / 4),
      horizontal,
      dpr,
    }
  }, at)
}

test('chart-canvas-crosshair-width-and-style', async ({ page }) => {
  // 粗细：默认 1px，设成 3px 后竖线、横线都变粗（按设备像素取整，1.75 倍下 5 个设备像素）；线型：实线连续、虚线约一半、点线约三分之一。
  await openChart(page, { crosshairStyle: 'solid' })
  const thin = await probeCrosshair(page)
  expect(thin.thickness).toBe(1)
  expect(thin.horizontal).toBe(1)
  expect(thin.filled).toBeGreaterThan(0.97)
  await remember(page, 'thin')
  await change(page, { crosshairWidth: 3 })
  expect((await options(page)).crosshair).toEqual({ mode: 'normal', snap: 'off', width: 3, style: 'solid' })
  const thick = await probeCrosshair(page)
  expect(thick.thickness).toBe(Math.floor(3 * thick.dpr))
  expect(thick.horizontal).toBe(Math.floor(3 * thick.dpr))
  expect(thick.filled).toBeGreaterThan(0.97)
  await change(page, { crosshairWidth: 1, crosshairStyle: 'dashed' })
  const dashed = await probeCrosshair(page)
  expect(dashed.filled).toBeGreaterThan(0.4)
  expect(dashed.filled).toBeLessThan(0.6)
  await change(page, { crosshairStyle: 'dotted' })
  const dotted = await probeCrosshair(page)
  expect(dotted.filled).toBeGreaterThan(0.25)
  expect(dotted.filled).toBeLessThan(0.42)
  // 改回实线 1px：跟最初逐像素一样。
  await change(page, { crosshairStyle: 'solid' })
  await probeCrosshair(page)
  await expectSame(page, 'thin')
})

test('chart-canvas-crosshair-color-and-opacity', async ({ page }) => {
  // 默认是主题正文色（#ede6d6）40% 透明；改颜色与透明度后，竖线正中的像素跟着变。
  await openChart(page, { crosshairStyle: 'solid' })
  const near8 = (a: number, b: number, tolerance = 8) => Math.abs(a - b) <= tolerance
  const byDefault = (await probeCrosshair(page)).centre
  expect(near8(byDefault[3], Math.round(0.4 * 255), 3)).toBe(true)
  expect(byDefault.slice(0, 3).every((value, channel) => near8(value, [237, 230, 214][channel], 10))).toBe(true)
  await remember(page, 'default')
  await change(page, { crosshairColor: '#ff0000', crosshairOpacity: 100 })
  expect((await options(page)).colors.crosshair).toBe('rgba(255,0,0,1)')
  const red = (await probeCrosshair(page)).centre
  expect(red).toEqual([255, 0, 0, 255])
  await change(page, { crosshairOpacity: 50 })
  const half = (await probeCrosshair(page)).centre
  expect(near8(half[3], 128, 3)).toBe(true)
  expect(near8(half[0], 255, 4)).toBe(true)
  // 留空 + 40%：回到默认，逐像素一样。
  await change(page, { crosshairColor: '', crosshairOpacity: 40 })
  await probeCrosshair(page)
  await expectSame(page, 'default')
})

// —— 窗格分隔线 ——

/** 主图与副图之间那条分隔线所在的设备像素行，和这一行上 x = 100 处主层画布的像素。 */
async function separator(page: Page) {
  return page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const main = chart.panes()[0]
    const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[0]
    const dpr = el.width / el.getBoundingClientRect().width
    const row = Math.round((main.top + main.height) * dpr)
    const ctx = el.getContext('2d')!
    return {
      css: main.top + main.height,
      pixel: [...ctx.getImageData(Math.round(100 * dpr), row, 1, 1).data],
      above: [...ctx.getImageData(Math.round(100 * dpr), row - Math.round(4 * dpr), 1, 1).data],
    }
  })
}

test('chart-canvas-pane-separator', async ({ page }) => {
  // 有副图（RSI）时主图下沿有一条分隔线：默认是 8% 的白压在背景上；改了颜色与透明度后这条线变色，别处（坐标轴线）不受影响。
  await openChart(page, {}, true)
  const byDefault = await separator(page)
  // 背景 #141311 上压 8% 的白：每个通道抬高 (255 − 底) × 0.08 ≈ 19。
  expect(byDefault.pixel.slice(0, 3).every((value, channel) => Math.abs(value - [39, 38, 36][channel]) <= 3)).toBe(true)
  expect(byDefault.above).not.toEqual(byDefault.pixel)
  await remember(page, 'default')
  await change(page, { separatorColor: '#ff0000', separatorOpacity: 100 })
  expect((await options(page)).colors.paneSeparator).toBe('rgba(255,0,0,1)')
  // 选项立刻就换了，主层画布要等下一次重画；机器忙时三帧不一定够，所以等到像素变了再读。
  await expect.poll(async () => (await separator(page)).pixel).toEqual([255, 0, 0, 255])
  const red = await separator(page)
  expect(red.above).not.toEqual([255, 0, 0, 255])
  // 整张主层画布上的红色都在这一行里（占 1 个设备像素或 1.75 倍下的 2 个，宽到右轴）：竖的轴线与时间轴线还是原来的颜色。
  const everywhere = await count(page, 0, null, RED)
  const line = await count(page, 0, { x0: 0, x1: 700, y0: red.css - 1, y1: red.css + 2 }, RED)
  expect(line).toBeGreaterThan(400)
  expect(everywhere).toBe(line)
  await change(page, { separatorOpacity: 50 })
  await expect.poll(async () => (await separator(page)).pixel[0]).toBeLessThan(155)
  const half = await separator(page)
  expect(half.pixel[0]).toBeGreaterThan(120)
  await change(page, { separatorColor: '', separatorOpacity: 8 })
  await expectSame(page, 'default')
})

// —— 品种水印 ——

test('chart-canvas-watermark', async ({ page }) => {
  // 默认关。打开后图正中写「品种, 周期」，颜色与透明度可设；字在 K 线下面（图上的涨跌色没被盖住）；换周期文字跟着变；关掉后跟最初逐像素一样。
  await openChart(page, {})
  expect((await options(page)).watermark).toBeNull()
  await remember(page, 'off')
  await change(page, { watermark: true, watermarkColor: '#00ccff', watermarkOpacity: 100 })
  const on = await options(page)
  expect(on.watermark).toBe('SIM1USDT.P, 5m')
  expect(on.colors.watermark).toBe('rgba(0,204,255,1)')
  const cyan = near('#00ccff')
  expect(await count(page, 0, null, cyan)).toBeGreaterThan(300)
  // 位置：#00ccff 的像素围成的框，中心在绘图区正中（水平在图的左半偏中，垂直在主图正中）。
  const found = await scan(page, 0, null, cyan)
  const main = await page.evaluate(() => window.panelHarness.chart()!.panes()[0])
  const box = {
    cx: (found.x0 + found.x1) / 2,
    cy: (found.y0 + found.y1) / 2,
    width: found.x1 - found.x0,
    main,
    total: found.total,
  }
  expect(box.cx).toBeGreaterThan(box.total * 0.35)
  expect(box.cx).toBeLessThan(box.total * 0.55)
  expect(Math.abs(box.cy - box.main.height / 2)).toBeLessThan(20)
  expect(box.width).toBeGreaterThan(150)
  // 画在 K 线下面：涨跌色的实体照样画着（水印的青色没盖住它们）。
  expect(await count(page, 0, null, UP_BODY)).toBeGreaterThan(100)
  // 默认的颜色与透明度（主题正文色 10%）：图正中的像素比关着的时候亮，但亮得很有限。
  await change(page, { watermarkColor: '', watermarkOpacity: 10 })
  expect((await options(page)).colors.watermark).toBe('rgba(237,230,214,0.1)')
  const faint = await count(page, 0, null, FAINT)
  expect(faint).toBeGreaterThan(300)
  // 换周期：文字跟着变。
  await change(page, { timeframe: 'M15' })
  expect((await options(page)).watermark).toBe('SIM1USDT.P, 15m')
  await change(page, { timeframe: 'M5', watermark: false })
  expect((await options(page)).watermark).toBeNull()
  await expectSame(page, 'off')
})

// —— 坐标轴文字与线 ——

test('chart-canvas-scales-text', async ({ page }) => {
  // 文字颜色只改价格轴与时间轴的刻度字（留空是主题灰）；字号 11 → 14 后字更大（笔画像素多出一大截），选项里的字体跟着变。
  await openChart(page, {})
  expect((await options(page)).font).toMatch(/^11px /)
  expect(await count(page, 0, null, YELLOWISH)).toBe(0)
  await remember(page, 'default')
  await change(page, { scalesTextColor: '#ffcc00' })
  expect((await options(page)).colors.axisText).toBe('#ffcc00')
  const small = await count(page, 0, null, YELLOWISH)
  expect(small).toBeGreaterThan(150)
  await change(page, { scalesFontSize: 14 })
  expect((await options(page)).font).toMatch(/^14px /)
  const big = await count(page, 0, null, YELLOWISH)
  expect(big).toBeGreaterThan(small * 1.25)
  await change(page, { scalesTextColor: '', scalesFontSize: 11 })
  expect((await options(page)).colors.axisText).toBeNull()
  await expectSame(page, 'default')
})

test('chart-canvas-scales-line', async ({ page }) => {
  // 线颜色：价格轴左边那条竖线和时间轴上边那条横线换色（整张主层上品红的像素 = 两条线的长度），别的线不变；留空回默认。
  await openChart(page, {})
  expect(await count(page, 0, null, MAGENTA)).toBe(0)
  await remember(page, 'default')
  await change(page, { scalesLineColor: '#ff00ff' })
  expect((await options(page)).colors.axisLine).toBe('#ff00ff')
  expect(await count(page, 0, null, MAGENTA)).toBeGreaterThan(900)
  await change(page, { scalesLineColor: '' })
  await expectSame(page, 'default')
})

// —— 默认不变 ——

/**
 * main（6fd8948）上默认设置下 chart.options() 里这几项的值，2026-10-10 在 main 上读出来（测试台里主题 token 已载入）。
 * 画布设置加进来以后，默认设置下引擎拿到的这几项必须逐项相等，这是「默认不改样子」的一半证明（另一半是改动前后画布指纹对比）。
 */
const MAIN = {
  colors: {
    background: '#141311',
    text: '#8f887a',
    // 足迹、TPO、订单流里的次要文字：跟 text 同一档（ink-300）；原来的 ink-400 只有 1.8:1，#473 换掉。
    textMuted: '#8f887a',
    grid: 'rgba(255,255,255,0.045)',
    axisLine: 'rgba(255,255,255,0.08)',
    crosshair: 'rgba(237,230,214,0.4)',
    crosshairLabel: '#26231e',
    crosshairLabelText: '#ede6d6',
    up: '#5bd36b',
    down: '#ff5a5a',
    upBorder: '#5bd36b',
    downBorder: '#ff5a5a',
    upWick: '#5bd36b',
    downWick: '#ff5a5a',
    line: '#ff6a1f',
    volumeUp: 'rgba(91,211,107,0.28)',
    volumeDown: 'rgba(255,90,90,0.28)',
    bid: '#3c86d8',
    ask: '#e85a12',
  },
  font: '11px "Inter Variable", "Inter", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif',
}

test('chart-canvas-defaults-unchanged', async ({ page }) => {
  await openChart(page, {}, true)
  const now = await options(page)
  expect(now.colors).toMatchObject(MAIN.colors)
  expect(now.font).toBe(MAIN.font)
  expect(now.crosshair).toEqual({ mode: 'normal', snap: 'off', width: 1, style: 'dashed' })
  // 新加的几项在默认下是「跟以前一样」的值：水印不画、坐标轴文字跟 text、分隔线与以前的轴线同色。
  expect(now.watermark).toBeNull()
  expect(now.colors.axisText).toBeNull()
  expect(now.colors.paneSeparator).toBe(MAIN.colors.axisLine)
  // 光标设成箭头仍然藏起十字线。
  await change(page, { cursor: 'arrow' })
  expect((await options(page)).crosshair.mode).toBe('hidden')
})

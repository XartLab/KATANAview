// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 足迹的 GPU 画法（图表包决策记录 0016，#1944）：格子与字形图集走 three.js，拷进主图层；不可用时回到 Canvas2D。
// 每条断言先要求 GPU 真的画了（katanaFootprintGpu.frames > 0），否则回退到 Canvas2D 的画法也会过。

type Hook = { backend: string; frames: number; builds: number; lastBuildMs: number }

async function openFootprint(page: Page, settings: Record<string, unknown> = {}) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    width: 640,
    height: 400,
    settings: { chartType: 'footprint', timeframe: 'M1', ...settings },
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
}

const hook = (page: Page) =>
  page.evaluate(() => (globalThis as { katanaFootprintGpu?: Hook }).katanaFootprintGpu ?? null)

async function expectGpu(page: Page) {
  await expect.poll(async () => (await hook(page))?.frames ?? 0, { timeout: 15_000 }).toBeGreaterThan(0)
  expect((await hook(page))!.backend).toMatch(/WebGL2|WebGPU/)
}

const shot = (page: Page) => page.evaluate(() => window.panelHarness.chart()!.screenshot().toDataURL())

test('chart-footprint-gpu-digits', async ({ page }) => {
  // 同一份数据、同一个视图：开着数字与关掉数字各截一张，差异落在格子里就是数字画出来了。
  await openFootprint(page, { footprintContent: 'bidAsk', footprintColors: 'solid' })
  await expectGpu(page)
  const withDigits = await shot(page)
  await page.evaluate(() => window.panelHarness.settings({ footprintContent: 'none' } as never))
  await expect.poll(async () => (await shot(page)) !== withDigits).toBe(true)
  const bare = await shot(page)
  const lit = await page.evaluate(
    async ([a, b]) => {
      const load = (url: string) =>
        new Promise<ImageData>((resolve) => {
          const image = new Image()
          image.onload = () => {
            const canvas = document.createElement('canvas')
            canvas.width = image.width
            canvas.height = image.height
            const ctx = canvas.getContext('2d')!
            ctx.drawImage(image, 0, 0)
            resolve(ctx.getImageData(0, 0, image.width, image.height))
          }
          image.src = url
        })
      const [x, y] = [await load(a), await load(b)]
      const chart = window.panelHarness.chart()!
      const scale = x.width / chart.element.clientWidth
      const bars = chart.mainSeries().bars()
      const range = chart.visibleLogicalRange()!
      // 逐根完整在图里的柱：数字像素 = 开数字与不开数字差大于 60 的像素。
      const per: number[] = []
      for (
        let index = Math.max(0, Math.ceil(range.from));
        index <= Math.min(bars.length - 2, Math.floor(range.to));
        index++
      ) {
        const cx = chart.logicalToCoordinate(index)
        if (cx - 36 < 44 || cx + 36 > chart.element.clientWidth - 70) continue
        let count = 0
        for (let row = Math.round(30 * scale); row < y.height - Math.round(30 * scale); row++)
          for (let col = Math.round((cx - 36) * scale); col < Math.round((cx + 36) * scale); col++) {
            const at = (row * x.width + col) * 4
            const diff = Math.max(
              Math.abs(x.data[at] - y.data[at]),
              Math.abs(x.data[at + 1] - y.data[at + 1]),
              Math.abs(x.data[at + 2] - y.data[at + 2]),
            )
            if (diff > 60) count++
          }
        per.push(Math.round(count / (scale * scale)))
      }
      return per
    },
    [withDigits, bare],
  )
  expect(lit.length).toBeGreaterThanOrEqual(3)
  // 一根柱十几个价位、每位两个数、每个数几十个亮像素：几百个是数字，零星的十字线或现价线不到 100。
  for (const count of lit) expect(count).toBeGreaterThan(300)
})

test('chart-footprint-gpu-edges', async ({ page }, info) => {
  // 每根柱的格子列要跟柱的 x 对齐（取柱距宽的一条，两边正好落在相邻柱之间的缝里）：左右边落在 round(x) - floor(宽 / 2) 与它加宽上，宽是 round(柱距 - 2)。
  await openFootprint(page, { footprintContent: 'none', footprintColors: 'solid', footprintMode: 'fullRow' })
  await expectGpu(page)
  const result = await page.evaluate(() => {
    const chart = window.panelHarness.chart()!
    const canvas = chart.screenshot()
    const ctx = canvas.getContext('2d')!
    const dpr = canvas.width / chart.element.clientWidth
    const spacing = chart.options().timeScale.barSpacing
    const bars = chart.mainSeries().bars()
    const range = chart.visibleLogicalRange()!
    const width = Math.max(1, Math.round((spacing - 2) * dpr))
    const out: { left: number; right: number; wantLeft: number; wantRight: number }[] = []
    for (
      let index = Math.max(0, Math.ceil(range.from));
      index <= Math.min(bars.length - 2, Math.floor(range.to));
      index++
    ) {
      const x = chart.logicalToCoordinate(index)
      if (x - spacing / 2 < 44 || x + spacing / 2 > chart.element.clientWidth - 70) continue
      const x0 = Math.round((x - spacing / 2) * dpr)
      const x1 = Math.round((x + spacing / 2) * dpr)
      const top = Math.round(40 * dpr)
      const high = canvas.height - Math.round(40 * dpr)
      const data = ctx.getImageData(x0, top, x1 - x0, high - top).data
      const rows = high - top
      const stride = (x1 - x0) * 4
      // 一列里跟这一行最左边的底色差得多的像素数不少于 12 才算格子：价线、十字线只有一两个。
      const filled: number[] = []
      for (let col = 0; col < x1 - x0; col++) {
        let n = 0
        for (let row = 0; row < rows; row++) {
          const at = row * stride + col * 4
          const bg = row * stride
          const d = Math.max(
            Math.abs(data[at] - data[bg]),
            Math.abs(data[at + 1] - data[bg + 1]),
            Math.abs(data[at + 2] - data[bg + 2]),
          )
          if (d > 20) n++
        }
        if (n >= 12) filled.push(x0 + col)
      }
      if (!filled.length) continue
      const wantLeft = Math.round(x * dpr) - Math.floor(width / 2)
      out.push({ left: filled[0], right: filled[filled.length - 1] + 1, wantLeft, wantRight: wantLeft + width })
    }
    return { out, dpr }
  })
  expect(result.out.length).toBeGreaterThanOrEqual(3)
  for (const column of result.out) {
    expect(Math.abs(column.left - column.wantLeft), `dpr ${result.dpr} 左边`).toBeLessThanOrEqual(1)
    expect(Math.abs(column.right - column.wantRight), `dpr ${result.dpr} 右边`).toBeLessThanOrEqual(1)
  }
  info.annotations.push({ type: 'columns', description: JSON.stringify(result.out) })
})

/** 缩放（柱距在 60 与 130 之间来回）时每一帧的耗时：rAF 间隔，取 95 分位。 */
function zoomTimes(page: Page) {
  return page.evaluate(async () => {
    const chart = window.panelHarness.chart()!
    const gaps: number[] = []
    let last = performance.now()
    for (let i = 0; i < 90; i++) {
      const spacing = 95 + 35 * Math.sin(i / 6)
      chart.applyOptions({ timeScale: { barSpacing: spacing } } as never)
      await new Promise((resolve) => requestAnimationFrame(resolve))
      const now = performance.now()
      gaps.push(now - last)
      last = now
    }
    gaps.sort((a, b) => a - b)
    return { p95: gaps[Math.floor(gaps.length * 0.95)], median: gaps[Math.floor(gaps.length / 2)] }
  })
}

test('chart-footprint-gpu-zoom', async ({ page }, info) => {
  // 带数字缩放：GPU 画法每帧只改一组统一变量；p95 不超过两个 60Hz 帧，且不比 Canvas2D 画法差。
  await openFootprint(page, { footprintContent: 'bidAsk', footprintColors: 'heatVolume' })
  await expectGpu(page)
  const before = (await hook(page))!.builds
  const gpu = await zoomTimes(page)
  const after = (await hook(page))!
  expect(after.frames).toBeGreaterThan(30)
  expect(after.builds - before).toBeLessThan(15)
  await page.evaluate(() => {
    ;(globalThis as { katanaFootprintGpuOff?: boolean }).katanaFootprintGpuOff = true
  })
  const cpu = await zoomTimes(page)
  info.annotations.push({ type: 'zoom', description: JSON.stringify({ gpu, cpu }) })
  console.log('ZOOM', JSON.stringify({ gpu, cpu }))
  expect(gpu.p95).toBeLessThan(34)
  expect(gpu.p95).toBeLessThanOrEqual(cpu.p95 + 4)
})

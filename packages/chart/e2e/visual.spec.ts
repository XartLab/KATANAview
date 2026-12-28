// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { LINE } from './harness/heatmap-scene'
import { open, stable } from './support'

// 画面：图型、极值标注、价格轴最高 / 最低、指标与副图、比较、叠加轴、左轴、价格线，以及热力图 GPU 层。不比截图（基线让 CI 太慢），
// 读主画布的像素：涨跌色（默认 #5bd36b / #ff5a5a）画在该画的位置上、宽度对，线穿过收盘价，标签与轴上的色块出现在那根柱的高低点上。
// 数据是录下的真实行情，倒计时与脉冲关掉。热力图 GPU 层喂的是一组已知的挂单量（e2e/harness/heatmap-scene.ts）。

type Probe = {
  /** 查了几根（实体不到 5px、压在成交量柱上的不查）。 */
  checked: number
  /** 实体中心的颜色是涨 / 跌色的根数、是底色的根数。 */
  upFilled: number
  downFilled: number
  empty: number
  /** 向上影线长度够的柱里，影线的颜色对上涨跌的根数与总根数。 */
  wickOk: number
  wicks: number
  /** 实体在中心那一行上连着的宽度（CSS 像素）：最小值与最大值。 */
  widthMin: number
  widthMax: number
  /** 空心柱（收 ≥ 开）左边沿有边线颜色的根数与总根数。 */
  bordered: number
  hollowBars: number
  /** 线图：收盘价那一点上下 2px 有线的根数。 */
  online: number
  visible: number
}

/** 读主画布：按每根可见的柱，核对它画出来的样子。涨跌色照 DEFAULT_OPTIONS（up #5bd36b、down #ff5a5a）。 */
const probe = (page: Page): Promise<Probe> =>
  page.evaluate(() => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    const range = chart.visibleLogicalRange()!
    const canvas = document.querySelectorAll('canvas')[0]
    const ctx = canvas.getContext('2d')!
    const scale = canvas.width / canvas.getBoundingClientRect().width
    const paneHeight = chart.panes()[0].height
    const pixel = (x: number, y: number) => {
      const [r, g, b] = ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data
      return [r, g, b]
    }
    const isUp = ([r, g, b]: number[]) => g - r > 60 && g - b > 40
    const isDown = ([r, g, b]: number[]) => r - g > 80 && r - b > 80
    const isBackground = ([r, g, b]: number[]) => Math.max(r, g, b) < 60
    const out = {
      checked: 0,
      upFilled: 0,
      downFilled: 0,
      empty: 0,
      wickOk: 0,
      wicks: 0,
      widthMin: Infinity,
      widthMax: 0,
      bordered: 0,
      hollowBars: 0,
      online: 0,
      visible: 0,
    }
    for (
      let index = Math.max(0, Math.ceil(range.from));
      index <= Math.min(bars.length - 1, Math.floor(range.to));
      index++
    ) {
      const bar = bars[index]
      const x = chart.logicalToCoordinate(index)
      out.visible++
      const close = chart.priceToCoordinate(bar.close)!
      for (let dy = -2; dy <= 2; dy++) {
        const color = pixel(x, close + dy)
        if (!isBackground(color)) {
          out.online++
          break
        }
      }
      const top = chart.priceToCoordinate(Math.max(bar.open, bar.close))!
      const bottom = chart.priceToCoordinate(Math.min(bar.open, bar.close))!
      const middle = (top + bottom) / 2
      if (bottom - top < 5 || middle > paneHeight * 0.7 || middle < 20) continue
      out.checked++
      const center = pixel(x, middle)
      if (isUp(center)) out.upFilled++
      else if (isDown(center)) out.downFilled++
      else if (isBackground(center)) out.empty++
      // 实体在这一行上连着多宽：从中心往两边走，到颜色跟中心差得多为止。空心的柱中心是底色，量边线之间的距离。
      const tone = (color: number[]) => isUp(color) || isDown(color)
      let left = 0
      let right = 0
      if (tone(center)) {
        while (left < 60 && tone(pixel(x - left - 1, middle))) left++
        while (right < 60 && tone(pixel(x + right + 1, middle))) right++
        out.widthMin = Math.min(out.widthMin, left + right + 1)
        out.widthMax = Math.max(out.widthMax, left + right + 1)
      } else if (isBackground(center) && bar.close >= bar.open) {
        out.hollowBars++
        for (let step = 1; step < 40; step++)
          if (tone(pixel(x - step, middle))) {
            out.bordered++
            break
          }
      }
      const wickTop = chart.priceToCoordinate(bar.high)!
      if (top - wickTop >= 6) {
        out.wicks++
        const color = pixel(x, (top + wickTop) / 2)
        if (bar.close >= bar.open ? isUp(color) : isDown(color)) out.wickOk++
      }
    }
    return out
  })

const SPACING_NORMAL = 8

test('candles', async ({ page }) => {
  await open(page)
  const seen = await probe(page)
  // 蜡烛：看得见的柱里涨的实体是涨色、跌的是跌色，两种都有；向上的影线跟实体同色。
  expect(seen.checked).toBeGreaterThan(20)
  expect(seen.upFilled).toBeGreaterThan(5)
  expect(seen.downFilled).toBeGreaterThan(5)
  expect(seen.upFilled + seen.downFilled).toBe(seen.checked)
  expect(seen.wicks).toBeGreaterThan(8)
  expect(seen.wickOk).toBe(seen.wicks)
  expect(seen.widthMax).toBeLessThan(SPACING_NORMAL + 4)
})

test('candles-zoomed', async ({ page }) => {
  // 每根间距 30：实体宽约 7 成间距（21px），比默认的宽得多，也不会碰到邻居。
  await open(page, {}, { spacing: 30 })
  const seen = await probe(page)
  expect(seen.checked).toBeGreaterThan(8)
  expect(seen.upFilled + seen.downFilled).toBe(seen.checked)
  expect(seen.widthMin).toBeGreaterThan(15)
  expect(seen.widthMax).toBeLessThan(28)
})

test('hollow-zoomed', async ({ page }) => {
  // 空心蜡烛：收 ≥ 开的柱实体里是底色、只有边线；收 < 开的实心。
  await open(page, { seriesType: 'hollow' }, { spacing: 30 })
  const seen = await probe(page)
  expect(seen.checked).toBeGreaterThan(8)
  expect(seen.hollowBars).toBeGreaterThan(3)
  expect(seen.bordered).toBe(seen.hollowBars)
  expect(seen.upFilled + seen.downFilled).toBeGreaterThan(2)
  expect(seen.upFilled + seen.downFilled + seen.hollowBars).toBe(seen.checked)
})

test('line', async ({ page }) => {
  // 线图：线穿过每根柱的收盘价，没有蜡烛的实体（大实体的中心是底色）。
  await open(page, { seriesType: 'line' })
  const seen = await probe(page)
  expect(seen.visible).toBeGreaterThan(40)
  expect(seen.online / seen.visible).toBeGreaterThan(0.95)
  expect(seen.upFilled + seen.downFilled).toBeLessThan(seen.checked * 0.1)
})

/** 价格轴那一带（最右 90px）里，在这个价上下 6px 里涨色（或跌色）的像素数；主画布里这根柱两边亮字（标签）的像素数。 */
const marks = (page: Page, high: boolean) =>
  page.evaluate((high) => {
    const chart = window.harness.chart!
    const bars = window.harness.history
    const range = chart.visibleLogicalRange()!
    const visible = bars.slice(Math.max(0, Math.ceil(range.from)), Math.floor(range.to) + 1)
    const price = high ? Math.max(...visible.map((bar) => bar.high)) : Math.min(...visible.map((bar) => bar.low))
    const at = visible.findIndex((bar) => (high ? bar.high : bar.low) === price) + Math.max(0, Math.ceil(range.from))
    const canvas = document.querySelectorAll('canvas')[0]
    const ctx = canvas.getContext('2d')!
    const scale = canvas.width / canvas.getBoundingClientRect().width
    const width = canvas.width / scale
    const y = chart.priceToCoordinate(price)!
    const count = (x0: number, x1: number, rule: (r: number, g: number, b: number) => boolean) => {
      const data = ctx.getImageData(
        Math.round(x0 * scale),
        Math.round((y - 6) * scale),
        Math.round((x1 - x0) * scale),
        Math.round(12 * scale),
      ).data
      let hits = 0
      for (let i = 0; i < data.length; i += 4) if (rule(data[i], data[i + 1], data[i + 2])) hits++
      return hits
    }
    const x = chart.logicalToCoordinate(at)
    return {
      // 轴上的色块：最高是涨色（绿）、最低是跌色（红）。
      label: count(width - 90, width, (r, g, b) => (high ? g - r > 60 && g - b > 40 : r - g > 80 && r - b > 80)),
      // 柱两边写价格的字（靠左边缘的柱标签写在右边）：亮的灰白像素。
      text:
        count(x - 90, x - 8, (r, g, b) => r > 200 && g > 200 && b > 190) +
        count(x + 8, x + 90, (r, g, b) => r > 200 && g > 200 && b > 190),
    }
  }, high)

test('high-low', async ({ page }) => {
  // 价格轴最高 / 最低：轴上最高价的位置有绿色的块、最低价的位置有红色的块；极值标注（basic）在那根柱旁写价格。
  await open(page, { highLow: 'both' })
  const high = await marks(page, true)
  const low = await marks(page, false)
  expect(high.label).toBeGreaterThan(60)
  expect(low.label).toBeGreaterThan(60)
  expect(high.text).toBeGreaterThan(40)
  expect(low.text).toBeGreaterThan(40)
})

test('swing', async ({ page }) => {
  // 极值标注 advanced：标的是波段高低点与涨跌幅，不再标可见范围的最高最低价（全图最高那根旁边没有标签字）。
  await open(page, { maxima: 'basic' })
  const basic = await marks(page, true)
  await open(page, { maxima: 'advanced' })
  const advanced = await marks(page, true)
  expect(basic.text).toBeGreaterThan(40)
  expect(advanced.text).toBeLessThan(5)
  const lit = await page.evaluate(() => {
    const canvas = document.querySelectorAll('canvas')[0]
    const ctx = canvas.getContext('2d')!
    const scale = canvas.width / canvas.getBoundingClientRect().width
    const data = ctx.getImageData(0, 0, Math.round(700 * scale), Math.round(340 * scale)).data
    let hits = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 190) hits++
    return hits
  })
  // 波段标签（带涨跌幅的字）写在图中间：亮字不少。
  expect(lit).toBeGreaterThan(300)
})

/** 主画布上这块区域（CSS 像素）里满足条件的像素数。 */
const countIn = (
  page: Page,
  box: { x0: number; x1: number; y0: number; y1: number },
  rule: 'ink' | 'up' | 'down' | 'blue' | 'yellow' | 'red',
) =>
  page.evaluate(
    ({ box, rule }) => {
      const canvas = document.querySelectorAll('canvas')[0]
      const ctx = canvas.getContext('2d')!
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const x0 = Math.round(box.x0 * scale)
      const y0 = Math.round(box.y0 * scale)
      const data = ctx.getImageData(
        x0,
        y0,
        Math.round((box.x1 - box.x0) * scale),
        Math.round((box.y1 - box.y0) * scale),
      ).data
      let hits = 0
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
        const match =
          rule === 'ink'
            ? Math.max(r, g, b) > 110
            : rule === 'up'
              ? g - r > 60 && g - b > 40
              : rule === 'down'
                ? r - g > 80 && r - b > 80
                : rule === 'blue'
                  ? b - r > 60 && b - g > 20
                  : rule === 'yellow'
                    ? r > 200 && g > 150 && b < 90
                    : r > 200 && g < 110 && b < 110
        if (match) hits++
      }
      return hits
    },
    { box, rule },
  )

const size = (page: Page) =>
  page.evaluate(() => {
    const rect = document.querySelectorAll('canvas')[0].getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  })

test('studies', async ({ page }) => {
  await open(page)
  await page.evaluate(() =>
    window.harness.chart!.setStudies([
      { id: 'ema', type: 'ema' },
      { id: 'rsi', type: 'rsi' },
    ]),
  )
  await page.evaluate(() => window.harness.frames(3))
  const panes = await page.evaluate(() =>
    window.harness.chart!.panes().map((pane) => ({ id: pane.id, top: pane.top, height: pane.height })),
  )
  expect(panes.length).toBe(2)
  const [main, rsi] = panes
  const { width } = await size(page)
  // EMA 在主图上画成一条蓝线（#3c86d8）：看得见的每一列上都有，横贯主图。
  const columns = await page.evaluate(
    ({ height, plotWidth }) => {
      const canvas = document.querySelectorAll('canvas')[0]
      const ctx = canvas.getContext('2d')!
      const scale = canvas.width / canvas.getBoundingClientRect().width
      const data = ctx.getImageData(0, 0, Math.round(plotWidth * scale), Math.round(height * scale)).data
      const w = Math.round(plotWidth * scale)
      let lit = 0
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < Math.round(height * scale); y++) {
          const i = (y * w + x) * 4
          if (data[i + 2] - data[i] > 60 && data[i + 2] - data[i + 1] > 20) {
            lit++
            break
          }
        }
      }
      return lit / w
    },
    { height: main.height, plotWidth: width - 80 },
  )
  expect(columns).toBeGreaterThan(0.85)
  // RSI 副图：紫色的线画在自己那一格里（不在主图里），格里有线又有虚线的上下轨。
  const inPane = await countIn(page, { x0: 0, x1: width - 80, y0: rsi.top + 4, y1: rsi.top + rsi.height - 4 }, 'ink')
  expect(inPane).toBeGreaterThan(400)
})

test('hidden', async ({ page }) => {
  // 隐藏图型：主图不画价格（没有涨跌色的实体），只剩 EMA 线（蓝）；价格轴仍按 K 线的高低缩放。
  await open(page, { seriesType: 'hidden' })
  await page.evaluate(() => window.harness.chart!.setStudies([{ id: 'ema', type: 'ema' }]))
  await page.evaluate(() => window.harness.frames(3))
  const { width, height } = await size(page)
  const area = { x0: 0, x1: width - 80, y0: 20, y1: height * 0.7 }
  const seen = await probe(page)
  expect(seen.checked).toBeGreaterThan(20)
  expect(seen.upFilled + seen.downFilled).toBe(0)
  expect(await countIn(page, area, 'blue')).toBeGreaterThan(300)
  const { high, low } = await page.evaluate(() => {
    const chart = window.harness.chart!
    const range = chart.visibleLogicalRange()!
    const visible = window.harness.history.slice(Math.max(0, Math.ceil(range.from)), Math.floor(range.to) + 1)
    return {
      high: chart.priceToCoordinate(Math.max(...visible.map((bar) => bar.high)))!,
      low: chart.priceToCoordinate(Math.min(...visible.map((bar) => bar.low)))!,
    }
  })
  expect(high).toBeGreaterThanOrEqual(0)
  expect(high).toBeLessThan(40)
  expect(low).toBeGreaterThan(height * 0.7)
})

test('price-lines', async ({ page }) => {
  await open(page)
  const lines = await page.evaluate(async () => {
    const chart = window.harness.chart!
    const close = window.harness.history.at(-1)!.close
    chart.createPriceLine({ price: close - 120, color: '#4fa3ff', title: '委托', lineStyle: 'dashed' })
    chart.createPriceLine({ price: close - 250, color: '#ffc03a', title: '持仓', lineStyle: 'solid', lineWidth: 2 })
    chart.createPriceLine({ price: close + 40, color: '#ff5a5a', title: '告警', lineStyle: 'dotted' })
    await window.harness.frames(3)
    return [close - 120, close - 250, close + 40].map((price) => chart.priceToCoordinate(price)!)
  })
  // 三条线各在自己的价上：实线横贯、虚线、点线；价格轴上有它的色块（#4fa3ff 蓝、#ffc03a 黄、#ff5a5a 红）。
  const { width } = await size(page)
  const [dashed, solid, dotted] = lines
  const band = (y: number, x0: number, x1: number) => ({ x0, x1, y0: y - 1.5, y1: y + 1.5 })
  const near = (rule: 'blue' | 'yellow' | 'red') => (y: number) => countIn(page, band(y, 0, width - 90), rule)
  expect(await near('blue')(dashed)).toBeGreaterThan(100)
  expect(await near('yellow')(solid)).toBeGreaterThan(300)
  // 点线：只有一部分像素，比实线少得多，但有。
  expect(await near('red')(dotted)).toBeGreaterThan(20)
  expect(await near('blue')(dashed)).toBeLessThan(await near('yellow')(solid))
  // 轴上的色块。
  const label = (y: number, rule: 'blue' | 'yellow' | 'red') =>
    countIn(page, { x0: width - 90, x1: width, y0: y - 8, y1: y + 8 }, rule)
  expect(await label(dashed, 'blue')).toBeGreaterThan(100)
  expect(await label(solid, 'yellow')).toBeGreaterThan(100)
})

test('heatmap-terrain', async ({ page }) => {
  await page.goto('/heatmap.html')
  // 一个气泡浮在墙前的空地上（档 97），一个浮在最高那堵墙上（档 100）；一条线沿档 100 的墙顶走、在 20 秒跨到档 101 再走、
  // 30 秒以后虚线延伸到右边；「现在」在 30 秒。
  const bubbles = [
    { time: 25_000, level: 97, radius: 15, sell: 0.5 },
    { time: 12_000, level: 100, radius: 12, sell: 0.2 },
  ]
  const points = [
    { time: 2_000, level: 100 },
    { time: 20_000, level: 100 },
    { time: 20_000, level: 101 },
    { time: 30_000, level: 101 },
  ]
  const paths = [
    { points, color: LINE, alpha: 1 },
    {
      points: [
        { time: 30_000, level: 101 },
        { time: 40_000, level: 101 },
      ],
      color: LINE,
      alpha: 0.9,
      dash: [7, 4.5] as [number, number],
    },
  ]
  const camera = { yaw: 0.5, pitch: 0.6, distance: 1.1, target: { x: 0.6, z: 0.5 } }
  await page.evaluate(
    async ([bubbles, paths, camera]) => {
      await window.heat.draw({
        rects: [],
        bubbles,
        paths,
        now: { time: 30_000, color: '#9a9aa2' },
        camera,
      })
    },
    [bubbles, paths, camera] as const,
  )
  // 3D 地形：整幅画面里有地形的暗红墙（档 100 立起来最高、最热）、青色的路径线、两个气泡（涨绿卖红的球）。
  const stats = await page.evaluate(() => {
    let wall = 0
    let cyan = 0
    let green = 0
    let red = 0
    // 与 heat.pixel 取同一个设备像素；一帧只回读一次，避免逐点调用 getImageData 12 万次。
    const canvas = document.querySelector<HTMLCanvasElement>('#stage')!
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    const ratio = window.devicePixelRatio || 1
    for (let y = 0; y < 300; y++)
      for (let x = 0; x < 400; x++) {
        const at = 4 * (Math.round(y * ratio) * canvas.width + Math.round(x * ratio))
        const r = data[at]
        const g = data[at + 1]
        const b = data[at + 2]
        if (r > 110 && g < 30 && b < 30) wall++
        if (g > 200 && b > 200 && r < 80) cyan++
        if (g - r > 60 && g - b > 40) green++
        if (r - g > 80 && r - b > 80) red++
      }
    return { wall, cyan, green, red }
  })
  expect(stats.wall).toBeGreaterThan(5000)
  expect(stats.cyan).toBeGreaterThan(80)
  expect(stats.green).toBeGreaterThan(150)
  expect(stats.red).toBeGreaterThan(150)
})

test('compare-percent', async ({ page }) => {
  // 比较（照 TradingView）：百分比坐标，同一份行情合成的 5 分钟柱画成线（蓝 #4fa3ff），跟主序列从同一个 0% 起。
  await open(page, { priceScale: { mode: 'percent' } })
  await page.evaluate(async () => {
    window.harness.chart!.addSeries('line', { color: '#4fa3ff' }).setData(window.harness.fiveMinute)
    await window.harness.frames(3)
  })
  const { width, height } = await size(page)
  expect(await countIn(page, { x0: 0, x1: width - 80, y0: 0, y1: height }, 'blue')).toBeGreaterThan(150)
  // 价格轴写的是百分比：轴上有字，而且最低的刻度是 0 附近（百分比）——读轴上写字的位置数：右边 80px 里亮字不少。
  expect(await countIn(page, { x0: width - 80, x1: width, y0: 0, y1: height }, 'ink')).toBeGreaterThan(300)
})

test('overlay-scale', async ({ page }) => {
  // 叠加轴：累计 Delta 画成面积（蓝 #4fa3ff），自己缩放，不改主图价格轴，价格轴上不标。
  await open(page)
  const base = await page.evaluate(() => {
    const chart = window.harness.chart!
    return { top: chart.priceToCoordinate(window.harness.history.at(-1)!.close) }
  })
  const { width, height } = await size(page)
  // 不透明画布上的文字用子像素抗锯齿，字边本来就带一点蓝：比加面积前后，不数绝对个数。
  const onAxis = () => countIn(page, { x0: width - 80, x1: width, y0: 0, y1: height }, 'blue')
  const fringe = await onAxis()
  await page.evaluate(async () => {
    window.harness.chart!.addSeries('area', { color: '#4fa3ff', priceScaleId: 'cvd' }).setData(window.harness.cvd)
    await window.harness.frames(3)
  })
  expect(await countIn(page, { x0: 0, x1: width - 80, y0: 0, y1: height }, 'blue')).toBeGreaterThan(800)
  // 主图价格轴没被它改：收盘价还在原来的位置；轴上（右 80px）没有这条面积的蓝。
  const after = await page.evaluate(() => window.harness.chart!.priceToCoordinate(window.harness.history.at(-1)!.close))
  expect(after).toBeCloseTo(base.top!, 0)
  expect(Math.abs((await onAxis()) - fringe)).toBeLessThan(40)
})

test('left-axis', async ({ page }) => {
  // 左价格轴：累计 Delta 画成线放在左轴上，左轴有刻度与最新值标签；主序列在右轴上不变。
  await open(page)
  const before = await page.evaluate(() => window.harness.chart!.panes()[0].left)
  expect(before).toBe(0)
  await page.evaluate(async () => {
    window.harness.chart!.addSeries('line', { color: '#4fa3ff', priceScaleId: 'left' }).setData(window.harness.cvd)
    await window.harness.frames(3)
  })
  await expect.poll(() => page.evaluate(() => window.harness.chart!.panes()[0].left)).toBeGreaterThan(40)
  // 左轴出来时可见的那段变了，价格轴的自动缩放要缓动一会儿，等画布停稳再数像素。
  await stable(page, () =>
    page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => c.toDataURL()).join('|')),
  )
  const left = await page.evaluate(() => window.harness.chart!.panes()[0].left)
  const { height } = await size(page)
  // 左轴那一带有刻度字，最新值的标签是蓝色的块；线在左轴右边的绘图区里。
  expect(await countIn(page, { x0: 0, x1: left, y0: 0, y1: height }, 'ink')).toBeGreaterThan(300)
  expect(await countIn(page, { x0: 0, x1: left, y0: 0, y1: height }, 'blue')).toBeGreaterThan(60)
  const { width } = await size(page)
  expect(await countIn(page, { x0: left, x1: width - 80, y0: 0, y1: height }, 'blue')).toBeGreaterThan(150)
})

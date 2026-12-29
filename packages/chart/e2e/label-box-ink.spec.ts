// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import { open, waitFrames } from './support'

// 图上的标签框（指标表的悬停框、标记说明牌）：底用主题标签底，字色在画的时候按这块底选。主题把标签底与字色给成同一个颜色时字照样看得见。
// 按画布像素断言：洋红标签底的框里数近黑的像素（洋红上黑比白清楚）。用户单独设的轴标签颜色只管轴标签。

const colors = {
  crosshairLabel: '#ff00ff',
  crosshairLabelText: '#ff00ff',
  crosshairAxisLabel: '#2b2823',
  crosshairAxisLabelText: '#ede6d6',
}

/** 各层叠在一起，洋红框里近黑的像素数。 */
const inked = (page: Page) =>
  page.evaluate(() => {
    const layers = [...window.harness.chart!.element.querySelectorAll('canvas')]
    const sheet = document.createElement('canvas')
    sheet.width = layers[1]!.width
    sheet.height = layers[1]!.height
    const g = sheet.getContext('2d', { willReadFrequently: true })!
    for (const layer of layers) g.drawImage(layer, 0, 0)
    const { data } = g.getImageData(0, 0, sheet.width, sheet.height)
    const fill = (at: number) => data[at]! > 230 && data[at + 1]! < 40 && data[at + 2]! > 230
    // 框的上下内边是整条洋红：每行最长的横向连续段里，接近最长的那些行定出框（中间的行被字打断）。
    const runs = Array.from({ length: sheet.height }, (_, y) => {
      let [left, right] = [0, -1]
      for (let x = 0, from = 0; x < sheet.width; x++) {
        if (!fill((y * sheet.width + x) * 4)) from = x + 1
        else if (x - from > right - left) [left, right] = [from, x]
      }
      return { y, left, right, width: right - left }
    })
    const widest = Math.max(...runs.map((run) => run.width))
    const edges = runs.filter((run) => run.width >= widest * 0.9)
    const [top, bottom] = [edges[0]!.y, edges.at(-1)!.y]
    const { left, right } = edges.reduce((a, b) => (b.width > a.width ? b : a))
    let dark = 0
    for (let y = top + 3; y <= bottom - 3; y++)
      for (let x = left + 3; x <= right - 3; x++) {
        const at = (y * sheet.width + x) * 4
        if (data[at]! < 80 && data[at + 1]! < 80 && data[at + 2]! < 80) dark++
      }
    return { box: right - left, dark }
  })

test('簇统计的悬停框：字看得见', async ({ page }) => {
  await open(page, { colors, maxima: 'off' }, { spacing: 8 })
  await page.evaluate(() => window.harness.chart!.setStudies([{ id: 'cs', type: 'cluster-statistics' }]))
  await waitFrames(page, 3)
  const pane = await page.evaluate(() => window.harness.chart!.paneLayout())
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  // 表在最下面的副图窗格里：从底往上扫到出框为止。
  await expect
    .poll(
      async () => {
        for (let y = box.height - 30; y > box.height * 0.5; y -= 8) {
          await page.mouse.move(box.x + box.width / 2, box.y + y)
          await waitFrames(page, 3)
          const seen = await inked(page)
          if (seen.box > 20) return seen.dark
        }
        return -1
      },
      { message: JSON.stringify(pane) },
    )
    .toBeGreaterThan(20)
})

test('标记说明牌：字看得见', async ({ page }) => {
  await open(page, { colors, maxima: 'off' }, { spacing: 12 })
  const at = await page.evaluate(() => {
    const chart = window.harness.chart!
    const bars = chart.mainSeries().bars()
    const bar = bars[bars.length - 20]!
    chart.setSeriesMarkers([
      { id: 'm', time: bar.time, position: 'belowBar', shape: 'circle', color: '#00e676', tooltip: '说明 123456' },
    ])
    return { time: bar.time, low: bar.low }
  })
  await waitFrames(page, 3)
  const point = await page.evaluate(({ low, time }) => {
    const chart = window.harness.chart!
    return { y: chart.priceToCoordinate(low)!, x: chart.timeToCoordinate(time)! }
  }, at)
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await expect
    .poll(async () => {
      for (let dy = 4; dy <= 24; dy += 4) {
        await page.mouse.move(box.x + point.x, box.y + point.y + dy)
        await waitFrames(page, 3)
        const seen = await inked(page)
        if (seen.box > 20) return seen.dark
      }
      return -1
    })
    .toBeGreaterThan(20)
})

// 极值标注的框是半透明的（0.3）：字色要按框叠到图底之后的颜色选。两个相邻的标签底灰度叠在黑底上都是 #242424，都该写白字。
for (const gray of ['#777777', '#767676'])
  test(`极值标注框：标签底 ${gray} 时最高价、最低价的字看得见`, async ({ page }) => {
    await open(
      page,
      { colors: { ...colors, background: '#000000', crosshairLabel: gray, crosshairLabelText: '#ffffff' } },
      { spacing: 8 },
    )
    await waitFrames(page, 3)
    const lit = await page.evaluate(() => {
      const layers = [...window.harness.chart!.element.querySelectorAll('canvas')]
      const sheet = document.createElement('canvas')
      sheet.width = layers[1]!.width
      sheet.height = layers[1]!.height
      const g = sheet.getContext('2d', { willReadFrequently: true })!
      for (const layer of layers) g.drawImage(layer, 0, 0)
      const { width, height } = sheet
      const { data } = g.getImageData(0, 0, width, height)
      // 每个连成一片的 #242424 是一个框：数框的范围里亮的像素（字）。
      const fill = (at: number) => [0, 1, 2].every((k) => Math.abs(data[at * 4 + k]! - 36) <= 1)
      const seen = new Uint8Array(width * height)
      const boxes: number[] = []
      for (let start = 0; start < seen.length; start++) {
        if (seen[start] || !fill(start)) continue
        let [left, top, right, bottom] = [width, height, 0, 0]
        const queue = [start]
        seen[start] = 1
        while (queue.length) {
          const at = queue.pop()!
          const [x, y] = [at % width, Math.floor(at / width)]
          ;[left, top] = [Math.min(left, x), Math.min(top, y)]
          ;[right, bottom] = [Math.max(right, x), Math.max(bottom, y)]
          for (const next of [x && at - 1, x < width - 1 && at + 1, at - width, at + width])
            if (next !== false && next > 0 && next < seen.length && !seen[next] && fill(next)) {
              seen[next] = 1
              queue.push(next)
            }
        }
        if (right - left < 40 || bottom - top < 16) continue
        let bright = 0
        for (let y = top + 3; y <= bottom - 3; y++)
          for (let x = left + 3; x <= right - 3; x++) if (data[(y * width + x) * 4]! > 180) bright++
        boxes.push(bright)
      }
      return boxes
    })
    expect(lit).toHaveLength(2)
    for (const bright of lit) expect(bright).toBeGreaterThan(20)
  })

/** 主层与上层叠成一张图。 */
const sheetUrl = (page: Page) =>
  page.evaluate(() => {
    const layers = [...window.harness.chart!.element.querySelectorAll('canvas')]
    const sheet = document.createElement('canvas')
    sheet.width = layers[1]!.width
    sheet.height = layers[1]!.height
    const g = sheet.getContext('2d')!
    for (const layer of layers) g.drawImage(layer, 0, 0)
    return sheet.toDataURL()
  })

test('极值标注框：同一个颜色换种写法，画出来一样', async ({ page }) => {
  const draw = async (label: string) => {
    await open(
      page,
      { colors: { ...colors, background: '#000000', crosshairLabel: label, crosshairLabelText: '#ffffff' } },
      { spacing: 8 },
    )
    await waitFrames(page, 3)
    return sheetUrl(page)
  }
  const hex = await draw('#ffffff')
  for (const other of ['rgb(255 255 255)', 'hsl(0 0% 100%)', 'white', 'rgb(100% 100% 100% / 1)'])
    expect((await draw(other)) === hex, other).toBe(true)
})

test('极值标注框：上黑下白的渐变图底，最高价和最低价的字都看得见', async ({ page }) => {
  // 记下标注写字的位置（居中写的价格），画完按那一块的像素看字跟框分没分开。
  await page.addInitScript(() => {
    const seen: { text: string; x: number; y: number; width: number }[] = []
    Object.assign(window, { written: seen })
    const fillText = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, max) {
      if (this.textAlign === 'center' && /^\d+\.\d\d$/.test(text)) {
        const at = this.getTransform().transformPoint({ x, y })
        seen.push({ text, x: at.x, y: at.y, width: this.measureText(text).width * this.getTransform().a })
      }
      fillText.call(this, text, x, y, max)
    }
  })
  await open(
    page,
    {
      colors: {
        ...colors,
        background: '#000000',
        backgroundEnd: '#ffffff',
        crosshairLabel: '#ffffff',
        crosshairLabelText: '#ffffff',
      },
    },
    { spacing: 8 },
  )
  await waitFrames(page, 3)
  const read = await page.evaluate(
    async (url) => {
      const image = new Image()
      image.src = url
      await image.decode()
      const sheet = document.createElement('canvas')
      sheet.width = image.width
      sheet.height = image.height
      const g = sheet.getContext('2d', { willReadFrequently: true })!
      g.drawImage(image, 0, 0)
      const written = (window as unknown as { written: { text: string; x: number; y: number; width: number }[] })
        .written
      const labels = new Map(written.map((item) => [item.text, item]))
      return [...labels.values()].map(({ text, x, y, width }) => {
        const { data } = g.getImageData(x - width / 2, y - 8, width, 14)
        const reds = [...data].filter((_, i) => i % 4 === 0)
        const ground = [...reds].sort((a, b) => a - b)[reds.length >> 1]!
        return { text, y, inked: reds.filter((red) => Math.abs(red - ground) > 60).length }
      })
    },
    await sheetUrl(page),
  )
  expect(read).toHaveLength(2)
  for (const label of read) expect(label.inked, `${label.text} @${label.y}`).toBeGreaterThan(20)
})

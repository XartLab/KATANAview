// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test, type Page } from '@playwright/test'
import type { ChartColors } from '../src'
import { open, waitFrames } from './support'

// 十字线在价格轴与时间轴上的标签：字色在画的时候按最终的底色选，底色压成不透明。按画布像素断言。

type Rgb = [number, number, number]

/** 挂图、把十字线停在图中间，读价格标签（右侧轴上）与时间标签（底部轴上）：底色像素的框里有多少字色像素。 */
async function labels(page: Page, colors: Partial<ChartColors>, fill: Rgb, ink: Rgb) {
  await open(page, { colors })
  const box = (await page.locator('canvas').nth(1).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await waitFrames(page, 3)
  return page.evaluate(
    ([fill, ink]) => {
      const canvas = window.harness.chart!.element.querySelectorAll('canvas')[1]!
      const g = canvas.getContext('2d')!
      const count = (x0: number, y0: number, w: number, h: number) => {
        const { data } = g.getImageData(x0, y0, w, h)
        const near = (at: number, color: number[]) =>
          data[at + 3] === 255 && color.every((value, k) => Math.abs(data[at + k]! - value) <= 40)
        let [left, top, right, bottom] = [w, h, -1, -1]
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            if (near((y * w + x) * 4, fill)) {
              ;[left, top] = [Math.min(left, x), Math.min(top, y)]
              ;[right, bottom] = [Math.max(right, x), Math.max(bottom, y)]
            }
        let inked = 0
        for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) if (near((y * w + x) * 4, ink)) inked++
        return inked
      }
      const { width, height } = canvas
      const axis = Math.round(40 * devicePixelRatio)
      const strip = Math.round(20 * devicePixelRatio)
      return {
        price: count(width - axis, 0, axis, height - strip),
        time: count(0, height - strip, width - axis, strip),
      }
    },
    [fill, ink] as const,
  )
}

const BLACK: Rgb = [0, 0, 0]
const WHITE: Rgb = [255, 255, 255]

const cases: [string, Partial<ChartColors>, Rgb, Rgb][] = [
  [
    '只改了标签底（主题字色跟新底色撞了）',
    { crosshairLabel: '#ffffff', crosshairLabelText: '#000000', crosshairAxisLabel: '#000000' },
    BLACK,
    WHITE,
  ],
  ['主题给的字色跟标签底一样', { crosshairLabel: '#757575', crosshairLabelText: '#757575' }, [117, 117, 117], WHITE],
  ['用户设了字色就用用户的', { crosshairAxisLabel: '#000000', crosshairAxisLabelText: '#ff0000' }, BLACK, [255, 0, 0]],
  [
    '半透明的标签底压成不透明（叠在图底上是 #7f7f7f）',
    { background: '#ffffff', crosshairLabel: 'rgba(0, 0, 0, 0.5)', crosshairLabelText: '#ffffff' },
    [127, 127, 127],
    BLACK,
  ],
]

for (const [name, colors, fill, ink] of cases)
  test(`十字线轴标签：${name}`, async ({ page }) => {
    const seen = await labels(page, colors, fill, ink)
    expect(seen.price, '价格').toBeGreaterThan(10)
    expect(seen.time, '时间').toBeGreaterThan(10)
  })

// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { open } from './support'

test('画布底图正好等于设备像素：非整数缩放下也不拉伸重采样', async ({ page }) => {
  await open(page)
  const canvases = await page.evaluate(() =>
    [...document.querySelectorAll('canvas')].map((canvas) => {
      const rect = canvas.getBoundingClientRect()
      return {
        width: canvas.width,
        height: canvas.height,
        expected: [rect.width * devicePixelRatio, rect.height * devicePixelRatio],
      }
    }),
  )
  expect(canvases).toHaveLength(2)
  for (const canvas of canvases) {
    expect(Math.abs(canvas.width - canvas.expected[0])).toBeLessThanOrEqual(1)
    expect(Math.abs(canvas.height - canvas.expected[1])).toBeLessThanOrEqual(1)
  }
})

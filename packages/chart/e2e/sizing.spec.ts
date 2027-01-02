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

test('连续改变宽高时，布局完成到下一次绘制之间不露出清空的底图', async ({ page }) => {
  await open(page, { colors: { background: '#253649' }, maxFps: 30 })
  const samples = await page.evaluate(async () => {
    const host = document.getElementById('chart')!
    const root = host.querySelector<HTMLElement>('.kv-chart')!
    const canvas = root.querySelector('canvas')!
    const ctx = canvas.getContext('2d')!
    const frames: boolean[] = []
    // 观察器在布局后、合成前执行。只在拖完后读像素会错过闪黑。
    const observer = new ResizeObserver(() => {
      const pixels = ctx.getImageData(0, 0, canvas.width, 1).data
      frames.push(pixels.some((channel, i) => i % 4 !== 3 && channel !== 0))
    })
    observer.observe(root)
    await window.harness.frames(2)
    for (const gap of [40, 80, 120, 80, 40, 0]) {
      host.style.right = gap + 'px'
      host.style.bottom = gap + 'px'
      await window.harness.frames(1)
    }
    await window.harness.frames(3)
    observer.disconnect()
    return frames
  })
  expect(samples).toHaveLength(7)
  expect(samples.every(Boolean)).toBe(true)
})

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

test('横向拖动时复用两层画布，松手后恢复精确的设备像素宽度', async ({ page }) => {
  await open(page)
  const result = await page.evaluate(async () => {
    const host = document.getElementById('chart')!
    const canvases = [...host.querySelectorAll('canvas')]
    const sizes: number[] = []
    const layout = new ResizeObserver(() => {
      const visible = window.harness.chart!.screenshot()
      sizes.push(Math.abs(visible.width - host.getBoundingClientRect().width * devicePixelRatio))
    })
    layout.observe(host)
    let writes = 0
    const observer = new MutationObserver((entries) => {
      writes += entries.length
    })
    for (const canvas of canvases) observer.observe(canvas, { attributes: true, attributeFilter: ['width'] })
    for (const gap of [32, 64, 96, 128, 96, 64]) {
      host.style.right = gap + 'px'
      await window.harness.frames(1)
    }
    await window.harness.frames(5)
    observer.disconnect()
    layout.disconnect()
    return {
      sizes,
      writes,
      errors: canvases.map((canvas) => Math.abs(canvas.width - host.getBoundingClientRect().width * devicePixelRatio)),
    }
  })
  expect(result.sizes.length).toBeGreaterThan(1)
  expect(Math.max(...result.sizes)).toBeLessThanOrEqual(1)
  expect(result.writes).toBeLessThanOrEqual(2)
  expect(result.errors).toHaveLength(2)
  for (const error of result.errors) expect(error).toBeLessThanOrEqual(1)
})

test('拖动分隔线中途停顿不回收底图，松开才恢复可见宽度', async ({ page }) => {
  await open(page)
  const canvas = page.locator('#chart canvas').first()
  const width = () => canvas.evaluate((node) => (node as HTMLCanvasElement).width)
  const before = await width()
  await page.mouse.move(0, 0)
  await page.mouse.down()
  await page.evaluate(async () => {
    document.getElementById('chart')!.style.right = '120px'
    await window.harness.frames(6)
  })
  expect(await width()).toBe(before)
  await page.mouse.up()
  await expect.poll(width).toBeLessThan(before)
})

// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test'
import { parseWindowAppearance } from '../packages/desktop/src/window-appearance'
import { openPanel } from './support'

// 扩展配色允许 #fff、rgb()、oklch()、颜色名（ADR 0055）：按通道算对比度的热力图与只收 #rrggbb 的桌面外壳，换种写法结果要一样（#2734）。

const EVENING = Date.parse('2026-09-30T20:00:00+08:00')

test('扩展配色换一种颜色写法：热力图铺的底色不变，外壳收到的底色主进程认', async ({ page }) => {
  await openPanel(page, { kind: 'inbox', symbol: null, width: 400, height: 300, time: EVENING })
  const probe = (tokens: Record<string, string>) =>
    page.evaluate((value) => window.panelHarness.probePalette(value), tokens)
  const hex = await probe({ 'kc-surface': '#ffffff', 'lcd-fg': '#ede6d6', 'lcd-bg': '#1e1d19' })
  const other = await probe({ 'kc-surface': '#fff', 'lcd-fg': 'rgb(237 230 214)', 'lcd-bg': 'rgb(30, 29, 25)' })
  expect({ background: other.background, grid: other.grid }).toEqual({ background: hex.background, grid: hex.grid })
  for (const surface of ['#fff', 'rgb(255 255 255)', 'white', 'oklch(1 0 0)']) {
    const { sent } = await probe({ 'kc-surface': surface })
    expect(parseWindowAppearance(sent), surface).toEqual({ scheme: 'light', background: '#ffffff' })
  }
})

test('半透明的面色：热力图价格轴底原样留着透明度，铺给 GPU 的底是不透明色', async ({ page }) => {
  await openPanel(page, { kind: 'inbox', symbol: null, width: 400, height: 300, time: EVENING })
  const probe = (tokens: Record<string, string>, mode: 'light' | 'dark') =>
    page.evaluate(([value, scheme]) => window.panelHarness.probePalette(value, scheme), [tokens, mode] as const)
  const light = await probe({ 'kc-surface': 'rgba(255, 255, 255, 0.4)', 'ink-300': '#666666' }, 'light')
  expect(light.axis).toBe('rgba(255, 255, 255, 0.4)')
  expect(light.muted).toBe('#666666')
  const dark = await probe({ 'kc-surface': 'rgba(255, 255, 255, 0.1)' }, 'dark')
  expect(dark.axis).toBe('rgba(255, 255, 255, 0.1)')
  expect(dark.background).toMatch(/^#[0-9a-f]{6}$/)
})

test('热力图十字线的价格与时间画得出来；压在买一标签上时不透出下面的字', async ({ page }) => {
  await openPanel(page, { kind: 'inbox', symbol: null, width: 400, height: 300, time: EVENING })
  const probe = (tokens: Record<string, string>, mode: 'light' | 'dark', quotes: { bid: number; ask: number } | null) =>
    page.evaluate(([value, scheme, labels]) => window.panelHarness.probeLabelInk(value, scheme, labels), [
      tokens,
      mode,
      quotes,
    ] as const)
  const clear = await probe({ 'kc-surface': 'transparent', 'ink-200': '#eeeeee' }, 'dark', null)
  expect(clear.price, '价格').toBeGreaterThan(20)
  expect(clear.time, '时间').toBeGreaterThan(20)
  // 买一避让到十字线 120.00 的正下方，十字线标签底是半透明的、买一的底很暗。
  const tokens = {
    'kc-surface': '#ffffff',
    'ink-200': 'rgba(0, 0, 0, 0.5)',
    'pnl-up-area': '#004000',
    'bg-000': '#ffffff',
  }
  const alone = await probe(tokens, 'light', null)
  const stacked = await probe(tokens, 'light', { bid: 135, ask: 136 })
  expect(alone.price, '价格').toBeGreaterThan(20)
  expect(stacked.pixels, '下面的读数没有透上来').toBe(alone.pixels)
})

test('持仓详情框：主题的标签底与字色是同一个颜色时字照样看得见', async ({ page }) => {
  await openPanel(page, { kind: 'inbox', symbol: null, width: 400, height: 300, time: EVENING })
  await page.evaluate(() => window.panelHarness.mountHoldingStrip('#ff00ff'))
  // 各层叠在一起，洋红框里近黑的像素数；还没有框是 -1。
  const inked = () =>
    page.evaluate(() => {
      const layers = [...document.querySelectorAll<HTMLCanvasElement>('#holding-probe canvas')]
      const sheet = document.createElement('canvas')
      sheet.width = layers[1]!.width
      sheet.height = layers[1]!.height
      const g = sheet.getContext('2d', { willReadFrequently: true })!
      for (const layer of layers) g.drawImage(layer, 0, 0)
      const { data } = g.getImageData(0, 0, sheet.width, sheet.height)
      const fill = (x: number, y: number) => {
        const at = (y * sheet.width + x) * 4
        return data[at]! > 230 && data[at + 1]! < 40 && data[at + 2]! > 230
      }
      // 框的上下内边是整条洋红：每行最长的横向连续段里，接近最长的那些行定出框（中间的行被字打断）。
      const runs = Array.from({ length: sheet.height }, (_, y) => {
        let [left, right] = [0, -1]
        for (let x = 0, from = 0; x < sheet.width; x++) {
          if (!fill(x, y)) from = x + 1
          else if (x - from > right - left) [left, right] = [from, x]
        }
        return { y, left, right, width: right - left }
      })
      const widest = Math.max(...runs.map((run) => run.width))
      if (widest < 40) return -1
      const edges = runs.filter((run) => run.width >= widest * 0.9)
      const [top, bottom] = [edges[0]!.y, edges.at(-1)!.y]
      const { left, right } = edges.reduce((a, b) => (b.width > a.width ? b : a))
      const box = g.getImageData(left + 3, top + 3, right - left - 5, bottom - top - 5).data
      let dark = 0
      for (let at = 0; at < box.length; at += 4) if (box[at]! < 80 && box[at + 1]! < 80 && box[at + 2]! < 80) dark++
      return dark
    })
  await expect
    .poll(async () => {
      // 持仓条贴着时间轴上沿：从下往上扫到详情框出来。
      for (let y = 310; y > 240; y -= 4) {
        await page.mouse.move(300, y)
        const dark = await inked()
        if (dark >= 0) return dark
      }
      return -1
    })
    .toBeGreaterThan(50)
})

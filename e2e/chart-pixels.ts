// SPDX-License-Identifier: AGPL-3.0-only
import { expect, type Page } from '@playwright/test'
import { SIM1, openPanel } from './support'

// 图表画布像素断言的共用件（chart-canvas.spec.ts、chart-style-colors.spec.ts 用）：开一张模拟行情的图、改设置、
// 读图表接口里的选项、记下画布并对比「改回默认后逐像素一样」、数画布上符合条件的像素。

export type Box = { x0: number; y0: number; x1: number; y1: number }

export async function openChart(page: Page, settings: Record<string, unknown> = {}, withPane = false) {
  await openPanel(page, {
    kind: 'chart',
    symbol: SIM1,
    settings,
    layers: withPane ? [{ id: 'rsi', ref: 'rsi', hidden: false }] : undefined,
    width: 640,
    height: 400,
  })
  await page.waitForFunction(() => (window.panelHarness.chart()?.mainSeries().bars().length ?? 0) > 0, undefined, {
    timeout: 20_000,
  })
  await page.evaluate(() => window.panelHarness.settle())
  await steady(page)
}

export const frames = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })

export async function change(page: Page, patch: Record<string, unknown>) {
  await page.evaluate((next) => window.panelHarness.settings(next as never), patch)
  await frames(page)
  await steady(page)
}

/**
 * 等画布稳下来：两层画布连续一段真实时间（4 次、每次隔 80 毫秒）没有变化，最多等 8 秒。
 * 页面的帧由测试的假时钟驱动，起步或刚改过设置时图表的下一帧偶尔排在测试自己等的那几帧后面（见 harness 的 settle），
 * 按帧数等会读到还没画完的画面；按真实时间等不受假时钟影响。比对用的基线（remember）与改动后读的数都从稳定的画面取。
 */
export async function steady(page: Page) {
  const look = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')].map((c) => c.toDataURL()).join('|'),
    )
  let last = await look()
  for (let same = 0, waited = 0; same < 4 && waited < 100; waited++) {
    await page.waitForTimeout(80)
    const now = await look()
    same = now === last ? same + 1 : 0
    last = now
  }
}

export const options = (page: Page) => page.evaluate(() => window.panelHarness.chart()!.options())

/** 记下这一刻两层画布的样子，之后 same 比对：改回默认后跟原来逐像素一样。 */
export const remember = (page: Page, name: string) =>
  page.evaluate((key) => {
    const store = ((window as unknown as { shots?: Record<string, string[]> }).shots ??= {})
    store[key] = [...document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')].map((canvas) =>
      canvas.toDataURL('image/png'),
    )
  }, name)
/** only：只比这几层（0 主层、1 上层），默认两层都比。 */
export const matches = (page: Page, name: string, only: readonly number[] = [0, 1]) =>
  page.evaluate(
    ({ key, only }) => {
      const shots = (window as unknown as { shots: Record<string, string[]> }).shots
      const now = [...document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')].map((canvas) =>
        canvas.toDataURL('image/png'),
      )
      return only.every((layer) => now[layer] === shots[key][layer])
    },
    { key: name, only },
  )
/** 跟 remember 记下的逐像素一样。价格轴改了字号再改回来，纵轴的范围要缓动一阵才回到原位，所以轮询到一样为止（5 秒还不一样就是真不一样）。 */
export const expectSame = (page: Page, name: string, only?: readonly number[]) =>
  expect.poll(() => matches(page, name, only), { timeout: 5000 }).toBe(true)

/**
 * 要找的像素：named 是几类固定的颜色规则，near 是接近某个 [r, g, b] 的（每个通道差 ≤ 8；opaque：只要不透明的，
 * 上层画布上半透明的十字线跟标签同色时用它把线排除在外）。
 */
export type Match =
  | { rule: 'near'; rgb: number[]; opaque?: boolean }
  | { rule: 'yellowish' | 'magenta' | 'red' | 'body' | 'faint' | 'orangish' | 'cyanish' }

/** 偏黄的像素（#ffcc00 压在暗底上，抗锯齿的边也算）：红绿都比蓝高得多、红绿相近；涨跌色、橙线、灰字都不满足。 */
export const YELLOWISH: Match = { rule: 'yellowish' }
/** 偏品红的像素（#ff00ff）。 */
export const MAGENTA: Match = { rule: 'magenta' }
/** 纯红（#ff0000）。 */
export const RED: Match = { rule: 'red' }
/** 涨跌色的 K 线实体（涨绿跌红里偏绿的那种）。 */
export const UP_BODY: Match = { rule: 'body' }
/** 水印默认颜色压在背景上的样子（比背景亮一点点的灰）。 */
export const FAINT: Match = { rule: 'faint' }
/** 偏橙的像素（#ff6a1f 压在暗底上，抗锯齿的边也算）：红比绿比蓝依次高；涨跌色、灰字都不满足。 */
export const ORANGISH: Match = { rule: 'orangish' }
/** 偏青的像素（#00ccff 压在暗底上，抗锯齿的边也算）。 */
export const CYANISH: Match = { rule: 'cyanish' }
export const near = (hex: string, opaque = false): Match => ({
  rule: 'near',
  rgb: [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)),
  opaque,
})

export type Scan = { hits: number; x0: number; y0: number; x1: number; y1: number; total: number }

/** 画布（0 主层、1 上层）上这块区域（CSS 像素，null 是整张）里符合条件的像素：个数，和它们围成的框（CSS 像素）。 */
export function scan(page: Page, canvas: 0 | 1, box: Box | null, match: Match): Promise<Scan> {
  return page.evaluate(
    ({ canvas, box, match }) => {
      const el = document.querySelectorAll<HTMLCanvasElement>('.kc-live-chart canvas')[canvas]
      const scale = el.width / el.getBoundingClientRect().width
      const x0 = Math.max(0, Math.round((box?.x0 ?? 0) * scale))
      const y0 = Math.max(0, Math.round((box?.y0 ?? 0) * scale))
      const width = Math.min(el.width, Math.round((box?.x1 ?? el.width / scale) * scale)) - x0
      const height = Math.min(el.height, Math.round((box?.y1 ?? el.height / scale) * scale)) - y0
      const result = { hits: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1, total: el.width / scale }
      if (width <= 0 || height <= 0) return result
      const hit = (r: number, g: number, b: number, a: number) => {
        switch (match.rule) {
          case 'near':
            return (
              (!match.opaque || a === 255) &&
              Math.abs(r - match.rgb[0]) <= 8 &&
              Math.abs(g - match.rgb[1]) <= 8 &&
              Math.abs(b - match.rgb[2]) <= 8
            )
          case 'yellowish':
            return r - b > 40 && g - b > 30 && Math.abs(r - g) < 60
          case 'magenta':
            return r - g > 100 && b - g > 100
          case 'red':
            return r > 240 && g < 20 && b < 20
          case 'body':
            return g > 180 && r < 120 && b < 140
          case 'faint':
            return r > 24 && r < 60 && g > 24 && g < 60 && b > 22 && b < 58
          case 'orangish':
            return r - b > 20 && r > g + 8 && g > b + 4
          case 'cyanish':
            return b > 120 && g > 100 && r < g - 60 && Math.abs(g - b) < 80
        }
      }
      const data = el.getContext('2d')!.getImageData(x0, y0, width, height).data
      for (let at = 0; at < data.length; at += 4) {
        if (!hit(data[at], data[at + 1], data[at + 2], data[at + 3])) continue
        const x = x0 + ((at / 4) % width)
        const y = y0 + Math.floor(at / 4 / width)
        result.hits++
        result.x0 = Math.min(result.x0, x)
        result.y0 = Math.min(result.y0, y)
        result.x1 = Math.max(result.x1, x)
        result.y1 = Math.max(result.y1, y)
      }
      return { ...result, x0: result.x0 / scale, y0: result.y0 / scale, x1: result.x1 / scale, y1: result.y1 / scale }
    },
    { canvas, box, match },
  )
}
export const count = async (page: Page, canvas: 0 | 1, box: Box | null, match: Match) =>
  (await scan(page, canvas, box, match)).hits

// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'

// 画在画布上的面板（逐笔成交带、所有价格、订单簿 Delta、统计小图）没有 DOM 文字可断言：读画布的像素，数符合颜色条件的像素。
// 条件都是明确的通道差，不比整张图：涨跌色在暗底上的字、半透明的底色块、橙与琥珀各是一类。

/**
 * ink：任何看得见的字或线（有一个通道不暗于 120，背景在 20 上下）；up / down：涨（偏绿）、跌（偏红）的字与线；fillUp / fillDown：它们半透明铺出来的底色块（暗，包含 up / down 的抗锯齿边）；
 * orange：最大值高亮的橙字；amber：琥珀（黄偏橙）的字；fillAmber：琥珀底色块；blue：蓝字；fillBlue：蓝底色块。
 */
export type PaneRule =
  | 'up'
  | 'down'
  | 'fillUp'
  | 'fillDown'
  | 'orange'
  | 'amber'
  | 'fillAmber'
  | 'blue'
  | 'fillBlue'
  | 'ink'

export type PaneScan = {
  hits: number
  x0: number
  y0: number
  x1: number
  y1: number
  cx: number
  cy: number
  /** 同一列里连着符合条件的最长一段的高度（CSS 像素）：行高的底色块不会超过一行，直方图的柱才会更高。 */
  run: number
}

/** 这块画布（selector 选中的第几个）里符合条件的像素：个数、围成的框与重心（CSS 像素，原点在画布左上）。box 限定在画布的一块里。 */
export async function paneScan(
  page: Page,
  rule: PaneRule,
  options: { selector?: string; index?: number; box?: { x0: number; y0: number; x1: number; y1: number } } = {},
): Promise<PaneScan> {
  // 这些画布交给了离屏线程（getContext 取不到），像素只能从截图里读：截下这块画布，在页面里解码成位图再数。
  const shot = await page
    .locator(options.selector ?? '#pane canvas')
    .nth(options.index ?? 0)
    .screenshot()
  return page.evaluate(
    async ({ rule, png, box }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
      const el = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = el.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      const scale = window.devicePixelRatio
      const x0 = Math.max(0, Math.round((box?.x0 ?? 0) * scale))
      const y0 = Math.max(0, Math.round((box?.y0 ?? 0) * scale))
      const width = Math.min(el.width, Math.round((box?.x1 ?? el.width / scale) * scale)) - x0
      const height = Math.min(el.height, Math.round((box?.y1 ?? el.height / scale) * scale)) - y0
      const out = { hits: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1, sx: 0, sy: 0, run: 0 }
      const runs = new Array<number>(Math.max(width, 0)).fill(0)
      const hit = (r: number, g: number, b: number) => {
        switch (rule) {
          case 'up':
            return g - r > 50 && g - b > 30
          case 'down':
            return r - g > 50 && r - b > 30
          case 'fillUp':
            return g - r > 15 && g - b > 8
          case 'fillDown':
            return r - g > 15 && r - b > 8
          case 'orange':
            return r > 200 && g > 90 && g < 170 && r - g > 50 && g - b > 40
          case 'amber':
            return r > 200 && g > 150 && b < 90 && r - b > 100
          case 'fillAmber':
            return r - b > 25 && g - b > 15 && r >= g && r - g < 40
          case 'blue':
            return b > 150 && b - r > 60 && b - g > 20
          case 'ink':
            return r > 120 || g > 120 || b > 120
          case 'fillBlue':
            return b - r > 30 && b - g > 15 && b < 120
        }
      }
      if (width > 0 && height > 0) {
        const data = ctx.getImageData(x0, y0, width, height).data
        for (let at = 0; at < data.length; at += 4) {
          const column = (at / 4) % width
          if (!hit(data[at], data[at + 1], data[at + 2])) {
            runs[column] = 0
            continue
          }
          runs[column]++
          out.run = Math.max(out.run, runs[column])
          const x = x0 + column
          const y = y0 + Math.floor(at / 4 / width)
          out.hits++
          out.sx += x
          out.sy += y
          out.x0 = Math.min(out.x0, x)
          out.y0 = Math.min(out.y0, y)
          out.x1 = Math.max(out.x1, x)
          out.y1 = Math.max(out.y1, y)
        }
      }
      const css = (value: number) => value / scale
      return {
        hits: out.hits,
        x0: css(out.x0),
        y0: css(out.y0),
        x1: css(out.x1),
        y1: css(out.y1),
        cx: out.hits ? css(out.sx / out.hits) : 0,
        cy: out.hits ? css(out.sy / out.hits) : 0,
        run: css(out.run),
      }
    },
    { rule, png: shot.toString('base64'), box: options.box ?? null },
  )
}

export const paneHits = async (page: Page, rule: PaneRule, options: Parameters<typeof paneScan>[2] = {}) =>
  (await paneScan(page, rule, options)).hits

export type PaneChange = { hits: number; x0: number; y0: number; x1: number; y1: number }

/** 这块画布现在的样子（PNG），留着跟之后的比：paneChange。 */
export const paneShot = (page: Page, selector = '#pane canvas', index = 0) =>
  page.locator(selector).nth(index).screenshot()

/** 这块画布现在跟 before（paneShot 留的）比：有变化的像素（任一通道差 12 以上）的个数与围成的框（CSS 像素）。 */
export async function paneChange(
  page: Page,
  before: Buffer,
  selector = '#pane canvas',
  index = 0,
): Promise<PaneChange> {
  const after = await paneShot(page, selector, index)
  return page.evaluate(
    async ({ before, after }) => {
      const read = async (png: string) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height)
      }
      const [a, b] = await Promise.all([read(before), read(after)])
      const out = { hits: 0, x0: Infinity, y0: Infinity, x1: -1, y1: -1 }
      if (a.width !== b.width || a.height !== b.height) return { ...out, hits: a.width * a.height }
      const scale = window.devicePixelRatio
      for (let at = 0; at < a.data.length; at += 4) {
        if ([0, 1, 2].every((c) => Math.abs(a.data[at + c] - b.data[at + c]) < 12)) continue
        const x = (at / 4) % a.width
        const y = Math.floor(at / 4 / a.width)
        out.hits++
        out.x0 = Math.min(out.x0, x)
        out.x1 = Math.max(out.x1, x)
        out.y0 = Math.min(out.y0, y)
        out.y1 = Math.max(out.y1, y)
      }
      return { hits: out.hits, x0: out.x0 / scale, y0: out.y0 / scale, x1: out.x1 / scale, y1: out.y1 / scale }
    },
    { before: before.toString('base64'), after: after.toString('base64') },
  )
}

// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'

// 浏览器测试共用的对比度检查（设置窗 e2e/settings-a11y.spec.ts、OKX 一节 e2e/okx-account.spec.ts）。整页的场景检查走 axe（e2e/a11y.ts，#475）；这里按 WCAG 公式自己量，用在要逐页、逐图层量的地方。

/**
 * 一个区域里每一段文字的对比度：文字色对着往上叠好的底色（半透明的底一层层叠到不透明的）。
 * 返回不到 4.5:1 的文字（默认最多 5 条，`limit` 可放宽）。10px 以上的正文要 4.5:1（WCAG AA，axe 的 color-contrast 同此）。
 */
export const lowContrast = (page: Page, root: string, limit = 5) =>
  page.evaluate(
    ({ rootSelector, max }) => {
      type Rgba = [number, number, number, number]
      const parse = (text: string): Rgba => {
        const found = text.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]
        return [found[0], found[1], found[2], found[3] ?? 1]
      }
      const over = (top: Rgba, below: Rgba): Rgba => {
        const alpha = top[3] + below[3] * (1 - top[3])
        const mix = (a: number, b: number) => (a * top[3] + b * below[3] * (1 - top[3])) / (alpha || 1)
        return [mix(top[0], below[0]), mix(top[1], below[1]), mix(top[2], below[2]), alpha]
      }
      const luminance = ([r, g, b]: Rgba) => {
        const channel = (value: number) => {
          const unit = value / 255
          return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
        }
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
      }
      const backdrop = (element: Element): Rgba => {
        const layers: Rgba[] = []
        for (let node: Element | null = element; node; node = node.parentElement) {
          // 分段控件选中项的底画在按钮里的 .k-seg-pill 上（绝对定位铺满，文字在它上面）：算进文字的底，在按钮自己的底之上。
          const pill =
            node.tagName === 'BUTTON' && element.closest('.k-seg-text')
              ? node.querySelector(':scope > .k-seg-pill')
              : null
          if (pill) layers.push(parse(getComputedStyle(pill).backgroundColor))
          const color = parse(getComputedStyle(node).backgroundColor)
          if (color[3] > 0) layers.push(color)
          if (color[3] === 1) break
        }
        return layers.reduceRight((below, top) => over(top, below), [0, 0, 0, 1] as Rgba)
      }
      const failures: string[] = []
      const walker = document.createTreeWalker(document.querySelector(rootSelector)!, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const element = node.parentElement
        if (!element || !node.textContent?.trim() || element.closest('[aria-hidden="true"], .kc-visually-hidden'))
          continue
        const style = getComputedStyle(element)
        if (style.visibility === 'hidden' || element.getClientRects().length === 0) continue
        const foreground = over(parse(style.color), backdrop(element))
        const light = luminance(foreground)
        const dark = luminance(backdrop(element))
        const ratio = (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05)
        // 禁用的控件不要求对比度（WCAG 例外）。
        if (ratio < 4.5 && !element.closest('[disabled], [aria-disabled="true"], [data-disabled]'))
          failures.push(
            `${ratio.toFixed(2)}:1「${node.textContent.trim().slice(0, 12)}」 <${element.tagName.toLowerCase()} class="${element.className}">`,
          )
      }
      return failures.slice(0, max)
    },
    { rootSelector: root, max: limit },
  )

/**
 * 两块"填色"之间的对比度（WCAG 1.4.11 非文字对比度，要 3:1）：各自的底色对着往上叠好的底（半透明一层层叠到不透明）。
 * `pseudo` 给了就量元素 ::before 的底色（开关的轨道画在 ::before 上）。`over` 给了就量它与 `selector` 之间的对比，
 * 否则量 `selector` 与它父级往上叠好的底之间的对比。
 */
export const fillContrast = (page: Page, target: { selector: string; pseudo?: '::before'; over?: string }) =>
  page.evaluate(({ selector, pseudo, over }) => {
    type Rgba = [number, number, number, number]
    // color-mix 等算出来的颜色可能是 color(srgb 1 0.5 0.25) 这样的写法：交给画布统一成 0–255 的 RGBA。
    const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const parse = (text: string): Rgba => {
      pixel.clearRect(0, 0, 1, 1)
      pixel.fillStyle = text
      pixel.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
    const compose = (top: Rgba, below: Rgba): Rgba => {
      const alpha = top[3] + below[3] * (1 - top[3])
      const mix = (a: number, b: number) => (a * top[3] + b * below[3] * (1 - top[3])) / (alpha || 1)
      return [mix(top[0], below[0]), mix(top[1], below[1]), mix(top[2], below[2]), alpha]
    }
    const luminance = ([r, g, b]: Rgba) => {
      const channel = (value: number) => {
        const unit = value / 255
        return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }
    const stack = (first: Rgba | null, from: Element | null) => {
      const layers: Rgba[] = first ? [first] : []
      for (let node = from; node && !layers.some((layer) => layer[3] === 1); node = node.parentElement) {
        const color = parse(getComputedStyle(node).backgroundColor)
        if (color[3] > 0) layers.push(color)
      }
      return layers.reduceRight((below, top) => compose(top, below), [0, 0, 0, 1] as Rgba)
    }
    const element = document.querySelector(selector)!
    const fill = pseudo
      ? stack(parse(getComputedStyle(element, pseudo).backgroundColor), element.parentElement)
      : stack(null, element)
    const neighbor = over ? stack(null, document.querySelector(over)!) : stack(null, element.parentElement)
    const [a, b] = [luminance(fill), luminance(neighbor)]
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  }, target)

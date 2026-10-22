// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'

// 浏览器测试共用的对比度检查（设置窗 e2e/settings-a11y.spec.ts、OKX 一节 e2e/okx-account.spec.ts）。整页的场景检查走 axe（e2e/a11y.ts，#475）；这里按 WCAG 公式自己量，用在要逐页、逐图层量的地方。

/**
 * 一个区域里每一段文字的对比度：文字色对着往上叠好的底色（半透明的底一层层叠到不透明的）。
 * 返回不到 4.5:1 的文字（最多 5 条）。10px 以上的正文要 4.5:1（WCAG AA，axe 的 color-contrast 同此）。
 */
export const lowContrast = (page: Page, root: string) =>
  page.evaluate((rootSelector) => {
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
    return failures.slice(0, 5)
  }, root)

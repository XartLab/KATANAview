// SPDX-License-Identifier: AGPL-3.0-only
import type { Page } from '@playwright/test'

// WCAG 1.4.12 文字间距（#572，审计 #470 的 P-10）：用户把行高、段距、字距、词距加大到下面的值后，内容不许丢。
// 四项覆盖值与 W3C 的 Understanding 1.4.12 一致（2026-10-23 读自 https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html）：
// 行高 1.5 倍字号、段后距 2 倍字号、字距 0.12em、词距 0.16em。
export const TEXT_SPACING_CSS =
  '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important } ' +
  'p { margin-bottom: 2em !important }'

export async function injectTextSpacing(page: Page) {
  await page.addStyleTag({ content: TEXT_SPACING_CSS })
  await page.evaluate(() => document.fonts.ready)
}

export type Clipped = {
  /** 页面里给它打的标记，用 `[data-ts="<n>"]` 找回这个元素。 */
  mark: number
  tag: string
  className: string
  text: string
  /** 自身或祖先的 title / aria-label 已含全文。 */
  hasFullText: boolean
}

/**
 * 找出当前页面上被截断的文字元素：文字被 overflow 剪掉（宽度或行数），而且元素本身有字。
 * root 是只扫哪一块的选择器（弹层打开时背后的页面是惰性的、鼠标够不着，不属于这个场景）。
 * 只看可见的、overflow 为 hidden / clip 的元素（auto / scroll 的滚得到，不算丢）。
 * 「有全文途径」：自己或祖先的 title、aria-label 含这段文字的全文。
 */
export async function findClippedText(page: Page, root = 'body'): Promise<Clipped[]> {
  return page.evaluate((rootSelector) => {
    const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
    const out: Clipped[] = []
    let n = 0
    for (const old of document.querySelectorAll('[data-ts]')) old.removeAttribute('data-ts')
    for (const el of document.querySelectorAll<HTMLElement>(`${rootSelector} *`)) {
      if (el instanceof SVGElement || el.closest('svg')) continue
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.display === 'contents' || style.visibility === 'hidden') continue
      const clipX = style.overflowX === 'hidden' || style.overflowX === 'clip'
      const clipY = style.overflowY === 'hidden' || style.overflowY === 'clip'
      if (!clipX && !clipY) continue
      const text = norm(el.textContent)
      if (!text) continue
      // 只看直接带字的元素：自己有文字节点，或者是 line-clamp / ellipsis 的盒子。
      const own = [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && norm(node.textContent) !== '')
      const marked = style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none'
      if (!own && !marked) continue
      const rect = el.getBoundingClientRect()
      if (rect.width <= 1 || rect.height <= 1) continue // 1px 的是只给读屏的隐藏文字
      const wide = clipX && el.scrollWidth > el.clientWidth + 1
      const tall = clipY && el.scrollHeight > el.clientHeight + 1
      if (!wide && !tall) continue
      let hasFullText = false
      for (let node: HTMLElement | null = el; node; node = node.parentElement) {
        const labels = [norm(node.getAttribute('title')), norm(node.getAttribute('aria-label'))]
        if (labels.some((label) => label !== '' && label.includes(text))) {
          hasFullText = true
          break
        }
      }
      el.setAttribute('data-ts', String(n))
      out.push({ mark: n, tag: el.tagName.toLowerCase(), className: el.className.toString(), text, hasFullText })
      n++
    }
    return out
  }, root)
}

/**
 * 悬停到一处被截断的文字上，看它（或祖先）此刻有没有全文：鼠标进入才会写提示，所以要悬停之后立刻在同一步里读，
 * 不要等下一轮扫描（列表一滚动就换了 DOM，写上的提示跟着没了）。
 */
export async function hoverHasFullText(page: Page, item: Clipped): Promise<boolean> {
  if (item.hasFullText) return true
  const target = page.locator(`[data-ts="${item.mark}"]`)
  await target.hover({ force: true })
  return target.evaluate((el, text) => {
    const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim()
    for (let node: Element | null = el; node; node = node.parentElement) {
      const labels = [norm(node.getAttribute('title')), norm(node.getAttribute('aria-label'))]
      if (labels.some((label) => label !== '' && label.includes(text))) return true
    }
    return false
  }, item.text)
}

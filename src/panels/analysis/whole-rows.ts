// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, type RefObject } from 'react'

// 看板格子里能滚的一段，停在最上面时底边不切半行：露一半的那行先整行不画，一滚就照常画。
// 只收画面（clip-path），不改高度：不触发排版，也不改滚动位置，手怎么滚就怎么走。

export type Block = { top: number; bottom: number; children: () => readonly Block[] }

/** 收掉的一行最高占这一段的多少；再高的当容器，往里找。至少容得下一行（24px）。 */
const ROW_SHARE = 0.4
const ROW_MIN_PX = 24
/** 看板里最高的一行是题材龙头的 45px；比这再高的（时间轴的一排卡片）收掉会空出一大块，往里找。 */
const ROW_MAX_PX = 56
/** 收掉一行以后，旁边一列可能又被切在半行：最多再收两次。 */
const PASSES = 3

/** 底边切在哪些行上：返回能让这些行整行不露的新底边；没有切到就是原来的底边。 */
export function wholeBottom(blocks: readonly Block[], bottom: number, height: number): number {
  const limit = Math.min(ROW_MAX_PX, Math.max(ROW_MIN_PX, height * ROW_SHARE))
  const cut = (items: readonly Block[], edge: number): number => {
    let next = edge
    for (const item of items) {
      if (item.top >= edge - 1 || item.bottom <= edge + 1) continue
      next = Math.min(next, item.bottom - item.top <= limit ? item.top : cut(item.children(), edge))
    }
    return next
  }
  let edge = bottom
  for (let pass = 0; pass < PASSES; pass += 1) {
    const next = cut(blocks, edge)
    // 收掉的比一行还多就停在上一次：宁可露半行也不留一片空。
    if (next === edge || bottom - next > limit) break
    edge = next
  }
  return edge
}

const blockOf = (node: Element): Block => {
  const { top, bottom } = node.getBoundingClientRect()
  // 里面的内容伸出了自己的框（格子给的高不够）：按伸出去的底边算。
  return {
    top,
    bottom: bottom > top ? Math.max(bottom, top + node.scrollHeight) : bottom,
    children: () => blocksOf(node),
  }
}
const blocksOf = (node: Element): Block[] =>
  node instanceof SVGElement
    ? []
    : [...node.children].flatMap((child) => {
        const item = blockOf(child)
        // display: contents 的壳没有自己的框：直接看它里面的。
        return item.bottom > item.top ? [item] : blocksOf(child)
      })

/** 这一格里纵向能滚、而且真的放不下的几段；滚动区里面套的不再找。 */
function scrollersOf(root: Element): HTMLElement[] {
  const found: HTMLElement[] = []
  const walk = (node: Element) => {
    for (const child of node.children) {
      if (!(child instanceof HTMLElement)) continue
      const overflow = getComputedStyle(child).overflowY
      if ((overflow === 'auto' || overflow === 'scroll') && child.scrollHeight > child.clientHeight + 2) {
        found.push(child)
      } else walk(child)
    }
  }
  walk(root)
  return found
}

/** 内容变了隔多久量（毫秒）：一批数据会连着改很多次，合成一次。不等它停：行情一直在跳时会一直等不到。 */
const SETTLE_MS = 120

export function useWholeRows(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const node = root.current
    if (!node) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        measure()
      }, SETTLE_MS)
    }
    const size = new ResizeObserver(later)
    const clipped = new Set<HTMLElement>()
    const scrolled = new Set<HTMLElement>()
    const show = (item: HTMLElement) => {
      item.style.clipPath = ''
      clipped.delete(item)
    }
    // 表自己收高（use-table-room）、图变矮时格子的尺寸不变、节点也不增减：滚动区和它里面第一层的尺寸也要看。
    const watched = new Set<Element>()
    const watch = (scrollers: readonly HTMLElement[]) => {
      const now = new Set<Element>(scrollers.flatMap((item) => [item, ...item.children]))
      for (const item of watched) if (!now.has(item)) size.unobserve(item)
      for (const item of now) if (!watched.has(item)) size.observe(item)
      watched.clear()
      for (const item of now) watched.add(item)
    }
    const measure = () => {
      const scrollers = scrollersOf(node)
      for (const item of scrolled) if (!item.isConnected) scrolled.delete(item)
      watch(scrollers)
      for (const item of clipped) if (!scrollers.includes(item)) show(item)
      for (const item of scrollers) {
        if (item.scrollTop > 0) continue
        const box = item.getBoundingClientRect()
        const cut = Math.round(box.bottom - wholeBottom(blocksOf(item), box.bottom, box.height))
        if (cut > 0) {
          item.style.clipPath = `inset(0 0 ${cut}px 0)`
          clipped.add(item)
        } else if (clipped.has(item)) show(item)
      }
    }
    const onScroll = (event: Event) => {
      const item = event.target
      if (!(item instanceof HTMLElement)) return
      if (item.scrollTop > 0) {
        scrolled.add(item)
        if (clipped.has(item)) show(item)
      } else {
        scrolled.delete(item)
        later()
      }
    }
    size.observe(node)
    // 滚开的列表边滚边换行，不用收口，也就不用量。
    const content = new MutationObserver((records) => {
      if (
        records.some(
          ({ target }) => !(target instanceof SVGElement) && ![...scrolled].some((item) => item.contains(target)),
        )
      )
        later()
    })
    content.observe(node, { childList: true, subtree: true })
    node.addEventListener('scroll', onScroll, { capture: true, passive: true })
    later()
    return () => {
      clearTimeout(timer)
      size.disconnect()
      content.disconnect()
      node.removeEventListener('scroll', onScroll, { capture: true })
      for (const item of clipped) show(item)
    }
  }, [root])
}

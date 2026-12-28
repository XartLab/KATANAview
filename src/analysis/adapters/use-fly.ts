// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef } from 'react'

/**
 * 拖时间时块从旧位置飞到新位置（带 data-fly 的元素），新出来的淡入。换了容器（元素重建）也接得上：记的是上一次的位置。
 * cause 没变（只是数据刷新）不动：行情类的面不加装饰动效（docs/agents/ui-skills.md）。
 */
export function useFly<T extends HTMLElement>(sign: string, cause: string) {
  const ref = useRef<T>(null)
  const last = useRef<{ spots: Map<string, { x: number; y: number }>; cause: string } | null>(null)
  useLayoutEffect(() => {
    const host = ref.current
    if (!host) return
    const spots = new Map<string, { x: number; y: number }>()
    const blocks = [...host.querySelectorAll<HTMLElement>('[data-fly]')]
    for (const block of blocks) spots.set(block.dataset.fly!, { x: block.offsetLeft, y: block.offsetTop })
    const before = last.current
    last.current = { spots, cause }
    if (!before || before.cause === cause || typeof host.animate !== 'function') return
    const style = getComputedStyle(host)
    const duration = Number.parseFloat(style.getPropertyValue('--dur-reorder'))
    const easing = style.getPropertyValue('--ease-snappy').trim()
    if (!(duration > 0)) return
    for (const block of blocks) {
      const now = spots.get(block.dataset.fly!)!
      const from = before.spots.get(block.dataset.fly!)
      if (!from) block.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing })
      else if (from.x !== now.x || from.y !== now.y)
        block.animate(
          [
            { transform: `translate(${from.x - now.x}px, ${from.y - now.y}px)`, zIndex: 1 },
            { transform: 'none', zIndex: 1 },
          ],
          { duration, easing },
        )
    }
  }, [sign, cause])
  return ref
}

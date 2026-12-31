// SPDX-License-Identifier: AGPL-3.0-only
import type { PointerEvent as ReactPointerEvent } from 'react'

type Leave = (event: PointerEvent) => void

/** 正被指着的元素（一层套一层时不止一个）和各自的「离开」。 */
const inside = new Map<Element, Leave>()

function release(event: PointerEvent, over: Node | null) {
  for (const [element, leave] of inside) {
    if (over && element.contains(over)) continue
    inside.delete(element)
    leave(event)
  }
  if (inside.size > 0) return
  document.removeEventListener('pointerover', onOver, true)
  document.removeEventListener('pointerout', onOut, true)
}
const onOver = (event: PointerEvent) => release(event, event.target as Node)
/** 指针出了窗口（触屏是抬起手指）：没有下一个元素，也就等不到下一个 pointerover。 */
const onOut = (event: PointerEvent) => {
  if (event.relatedTarget === null) release(event, null)
}

/**
 * 会增删、重排的列表里，一行（或整个列表）的悬停：`<li {...hoverProps(进来, 离开)}>`，代替 onPointerEnter / onPointerLeave。
 * 鼠标停着、指针下的行被移除或挪走时，浏览器只给补上来的元素派 pointerover，旧行没有 pointerout；
 * React 要等那个 pointerout 才派 enter / leave，于是新行收不到进来、旧行收不到离开（#3667、#3670）。
 * 这里只认 pointerover：指针到了哪个元素上，不含它的那些就都离开了。
 */
export function hoverProps<E extends Element = HTMLElement>(
  enter: (event: ReactPointerEvent<E>) => void,
  leave: Leave = () => {},
) {
  return {
    onPointerOver: (event: ReactPointerEvent<E>) => {
      const element = event.currentTarget
      // 浮层在 React 里算这一行的后代，在页面上不是：指针在浮层上不算指着这一行。
      if (inside.has(element) || !element.contains(event.target as Node)) return
      if (inside.size === 0) {
        document.addEventListener('pointerover', onOver, true)
        document.addEventListener('pointerout', onOut, true)
      }
      inside.set(element, leave)
      enter(event)
    },
  }
}

/**
 * 边打字边筛的列表里，鼠标挑中一行：`<div {...pointerPick(() => 选中它)}>`，代替 onMouseEnter。
 * 选中同时归键盘管（回车用的就是它），所以只有鼠标真动了才跟过去；停着的鼠标下换了一行，不抢走选中。
 */
export const pointerPick = (pick: () => void) => ({ onPointerMove: pick })

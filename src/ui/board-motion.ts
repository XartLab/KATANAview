// SPDX-License-Identifier: AGPL-3.0-only
// 看板的动画只在这一处（2027-01-01 用户定：要苹果那种连着动的感觉，但不做成苹果的样子）。规矩四条：
// 1. 动画说明「东西从哪儿来」：页从点的那一侧进、放大从原来那一格长出来、个股从点的那一行飞进右栏。没有来处的不动。
// 2. 只有用户用鼠标或手指点出来的才动。行情自己变、键盘切换都立刻到位。
// 3. 随时能打断：新动画从当前看到的位置接着走，不从头来，也不挡点击。
// 4. 只动 translate、scale、opacity（不碰 transform：网格用它摆格子）；时长和弹簧曲线取组件库的令牌。
// 不跟 prefers-reduced-motion（AGENTS.md）。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

const POINTER_MS = 1200
const STAGGER_MS = 22
const MAX_STAGGER = 7

type Origin = { node: Element; rect: DOMRect }
let pointerAt = Number.NEGATIVE_INFINITY
let logo: Origin | null = null
let armed = false

/** 点的那一行里的图标：往外找，头一个只含一枚图标的祖先就是那一行。 */
function logoNear(target: Element): Origin | null {
  let at: Element | null = target
  for (let depth = 0; at && depth < 6; depth++, at = at.parentElement) {
    const found = at.matches('.kc-an-logo') ? [at] : at.querySelectorAll('.kc-an-logo')
    if (found.length > 1) return null
    if (found.length === 1) return { node: found[0], rect: found[0].getBoundingClientRect() }
  }
  return null
}

function arm() {
  if (armed || typeof document === 'undefined') return
  armed = true
  document.addEventListener(
    'pointerdown',
    (event) => {
      pointerAt = performance.now()
      logo = event.target instanceof Element ? logoNear(event.target) : null
    },
    true,
  )
  document.addEventListener('keydown', () => (pointerAt = Number.NEGATIVE_INFINITY), true)
}

const pointed = () => performance.now() - pointerAt <= POINTER_MS

function spring(element: Element): KeyframeAnimationOptions {
  const style = getComputedStyle(element)
  return {
    duration: Number.parseFloat(style.getPropertyValue('--dur-snappy')) || 333,
    easing: style.getPropertyValue('--ease-snappy').trim() || 'cubic-bezier(0.23, 1, 0.32, 1)',
  }
}

export type From = { x?: number; y?: number; scale?: [number, number]; opacity?: number }
const running = new WeakMap<Element, Animation>()

/** 从 from 走到原位。上一个还没走完就从它此刻的位置接着走。 */
export function glide(element: HTMLElement, from: From, delay = 0, options = spring(element)) {
  if (typeof element.animate !== 'function') return null
  const last = running.get(element)
  let start: Keyframe = {
    translate: `${from.x ?? 0}px ${from.y ?? 0}px`,
    scale: (from.scale ?? [1, 1]).join(' '),
    opacity: from.opacity ?? 1,
  }
  if (last?.playState === 'running') {
    const now = getComputedStyle(element)
    start = { translate: now.translate === 'none' ? '0px 0px' : now.translate, scale: '1 1', opacity: now.opacity }
    last.cancel()
  }
  const next = element.animate([start, { translate: '0px 0px', scale: '1 1', opacity: 1 }], {
    ...options,
    delay,
    fill: 'backwards',
  })
  running.set(element, next)
  return next
}

/** 换页：新的一页从点的那一侧进来，格子一个接一个。 */
export function usePageMotion(root: { current: HTMLElement | null }, page: number) {
  const before = useRef(page)
  useEffect(arm, [])
  useLayoutEffect(() => {
    const side = Math.sign(page - before.current)
    before.current = page
    const tiles = root.current?.querySelectorAll<HTMLElement>('.kc-board-page[data-shown="true"] .kc-board-tile')
    if (side === 0 || !tiles?.length || !pointed()) return
    const options = spring(tiles[0])
    tiles.forEach((tile, index) =>
      glide(tile, { x: side * 36, opacity: 0 }, Math.min(index, MAX_STAGGER) * STAGGER_MS, options),
    )
  }, [root, page])
}

/** 一格里换页签：内容从新页签那一侧进来。 */
export function useSwapMotion(body: { current: HTMLElement | null }, index: number) {
  const before = useRef(index)
  useLayoutEffect(() => {
    const side = Math.sign(index - before.current)
    before.current = index
    if (side !== 0 && body.current && pointed()) glide(body.current, { x: side * 20, opacity: 0 })
  }, [body, index])
}

/** 放大与还原：从上一刻的那一块长到这一刻的那一块。返回的函数在改状态之前调，记下现在的位置。 */
export function useZoomMotion(root: { current: HTMLElement | null }, maximized: string | null) {
  const from = useRef<{ id: string; rect: DOMRect } | null>(null)
  const tileOf = useCallback(
    (id: string) => root.current?.querySelector<HTMLElement>(`.kc-board-page[data-shown="true"] [data-tile="${id}"]`),
    [root],
  )
  useLayoutEffect(() => {
    const was = from.current
    from.current = null
    const tile = was && pointed() ? tileOf(was.id) : null
    if (!was || !tile) return
    // 量的是落定后的位置：上一程没走完的先撤掉，起点已经记在 was 里。
    running.get(tile)?.cancel()
    const now = tile.getBoundingClientRect()
    if (now.width === 0 || now.height === 0) return
    const cell = tile.parentElement
    tile.style.transformOrigin = '0 0'
    cell?.style.setProperty('z-index', '3')
    const motion = glide(tile, {
      x: was.rect.left - now.left,
      y: was.rect.top - now.top,
      scale: [was.rect.width / now.width, was.rect.height / now.height],
    })
    const done = () => {
      tile.style.transformOrigin = ''
      cell?.style.removeProperty('z-index')
    }
    if (motion) motion.finished.then(done, done)
    else done()
  }, [maximized, tileOf])
  return useCallback(
    (id: string) => {
      const rect = tileOf(id)?.getBoundingClientRect()
      from.current = rect ? { id, rect } : null
    },
    [tileOf],
  )
}

/** 右栏：头一次打开从右边进来；换一只票，图标从点的那一行飞到栏头，内容跟着落下。 */
export function useRailMotion(rail: { current: HTMLElement | null }, symbol: string) {
  const before = useRef<string | null>(null)
  useLayoutEffect(() => {
    const first = before.current === null
    if (before.current === symbol) return
    before.current = symbol
    const element = rail.current
    if (!element || !pointed()) return
    if (first) glide(element, { x: 40, opacity: 0 })
    else
      for (const part of element.children)
        if (part instanceof HTMLElement && !part.matches('.kc-stock-rail-head')) glide(part, { y: 10, opacity: 0 })
    const from = logo
    const slot = element.querySelector<HTMLElement>('.kc-stock-rail-logo')
    logo = null
    if (!from || !slot || from.rect.width === 0 || typeof slot.animate !== 'function') return
    const to = slot.getBoundingClientRect()
    const copy = from.node.cloneNode(true) as HTMLElement
    Object.assign(copy.style, {
      position: 'fixed',
      left: `${from.rect.left}px`,
      top: `${from.rect.top}px`,
      width: `${from.rect.width}px`,
      height: `${from.rect.height}px`,
      margin: '0',
      transformOrigin: '0 0',
      pointerEvents: 'none',
      zIndex: '60',
    })
    const options = spring(slot)
    document.body.append(copy)
    slot.style.opacity = '0'
    const fly = copy.animate(
      [
        { translate: '0px 0px', scale: '1' },
        {
          translate: `${to.left - from.rect.left}px ${to.top - from.rect.top}px`,
          scale: String(to.width / from.rect.width),
        },
      ],
      { ...options, fill: 'forwards' },
    )
    const land = () => {
      copy.remove()
      slot.style.opacity = ''
    }
    fly.finished.then(land, land)
    return () => fly.cancel()
  }, [rail, symbol])
}

/** 一排里有一个展开或收起（key 变了）：别的从原来的位置让开。 */
export function useListMotion(list: { current: HTMLElement | null }, key: string) {
  const before = useRef<{ key: string; at: Map<Element, number> }>({ key, at: new Map() })
  useLayoutEffect(() => {
    const box = list.current
    if (!box) return
    const at = new Map<Element, number>()
    for (const item of box.children) if (item instanceof HTMLElement) at.set(item, item.offsetLeft)
    const was = before.current
    before.current = { key, at }
    if (was.key === key || !pointed()) return
    const options = spring(box)
    for (const [item, left] of at) {
      const old = was.at.get(item)
      if (old !== undefined && old !== left) glide(item as HTMLElement, { x: old - left }, 0, options)
    }
    const opened = box.querySelector<HTMLElement>('[data-open]')
    if (opened) glide(opened, { x: -12, opacity: 0 }, 60, options)
  })
}

/** 选中的页签下面那条线：一条线滑到新页签（样式在 theme-focus.css 的 [data-mark]）。返回值当 ref 给页签列外面的一层。 */
export function useTabMark(shown: number, count: number) {
  const [host, setHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const list = host?.querySelector<HTMLElement>('[role="tablist"]')
    if (!list) return
    const measure = () => {
      const on = list.querySelector<HTMLElement>('[aria-selected="true"]')
      if (!on) return
      list.style.setProperty('--tab-x', `${on.offsetLeft}px`)
      list.style.setProperty('--tab-width', String(on.offsetWidth))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [host, shown, count])
  return setHost
}

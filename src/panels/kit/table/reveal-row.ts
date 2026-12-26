// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react'

// 从别处打开一张表、落到其中一行（「在交易日志里打开」）：把那一行滚进可见区。
// 只改滚动位置，不进 React 状态、不动焦点：DataGrid 的 restoreRow 挂上来就把焦点抢到表上，人这时正开着的菜单会被关掉
// （日志晚一拍挂上来、面板菜单已经打开时，「最大化」点不到），那是给「从详情返回」用的。

/** 一行在滚动内容里的位置；head 是粘在顶上的表头高度，它盖着的不算看见。 */
type RowSpot = { top: number; height: number; head: number }
/** 滚动区：滚到哪、多高。 */
type RowView = { top: number; height: number }

export const inView = (row: RowSpot, view: RowView): boolean =>
  row.top >= view.top + row.head && row.top + row.height <= view.top + view.height

/** 要看见这一行该滚到哪；已经整行看得见就原样返回。滚动区矮得放不下整行时露出行的上沿。 */
export function revealTop(row: RowSpot, view: RowView): number {
  if (inView(row, view)) return view.top
  const above = row.top - row.head
  return Math.max(0, row.top < view.top + row.head ? above : Math.min(above, row.top + row.height - view.height))
}

const TAKE_OVER = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const

/**
 * 让第 index 行（-1 是还没有这一行：数据没到、被筛掉）看得见：
 * - 人还没碰这张表：行到了、行的位置变了、滚动区变了大小，都滚到它；
 * - 人碰过以后归人：只在滚动区变大小（最大化、还原、改窗口）时，把变之前看得见的那一行留住。
 */
export function useRevealRow(box: RefObject<HTMLElement | null>, index: number) {
  const view = useRef({ touched: false, seen: false, height: 0 })
  const scroller = () => box.current?.querySelector<HTMLElement>('.kc-dt-scroll') ?? null
  const spot = (node: HTMLElement): RowSpot | null => {
    // 行高固定，虚拟列表只画看得见的行：拿画出来的任意一行量高度，按次序算位置
    const height = node.querySelector<HTMLElement>('.kc-dt-row')?.offsetHeight ?? 0
    const head = node.querySelector<HTMLElement>('.kc-dt-head')?.offsetHeight ?? 0
    return index < 0 || height === 0 ? null : { top: head + index * height, height, head }
  }
  const place = useEffectEvent((resized: boolean) => {
    const node = scroller()
    const row = node && spot(node)
    // 高度是 0：面板还藏着，等它露出来（那时大小会变）
    if (!node || !row || node.clientHeight === 0) return
    const now = view.current
    now.height = node.clientHeight
    if (now.touched && !(resized && now.seen)) return
    const top = revealTop(row, { top: node.scrollTop, height: node.clientHeight })
    if (top !== node.scrollTop) node.scrollTop = top
    now.seen = true
  })
  const onScroll = useEffectEvent(() => {
    const node = scroller()
    const row = node && spot(node)
    // 用上一次量到的高度：滚动区刚变小、还没来得及处理时，不能把「被挤出去」当成「人滚走了」；矮得放不下一行时不判
    if (node && row && view.current.height >= row.head + row.height)
      view.current.seen = inView(row, { top: node.scrollTop, height: view.current.height })
  })
  const active = index >= 0
  useLayoutEffect(() => {
    if (active) place(false)
  }, [active, index])
  useEffect(() => {
    const node = scroller()
    if (!active || !node) return
    const touch = () => void (view.current.touched = true)
    const scrolled = () => onScroll()
    const watch = new ResizeObserver(() => place(true))
    watch.observe(node)
    node.addEventListener('scroll', scrolled, { passive: true })
    const root = box.current
    for (const type of TAKE_OVER) root?.addEventListener(type, touch, { passive: true })
    return () => {
      watch.disconnect()
      node.removeEventListener('scroll', scrolled)
      for (const type of TAKE_OVER) root?.removeEventListener(type, touch)
    }
    // oxlint-disable-next-line react/exhaustive-deps
  }, [active])
}

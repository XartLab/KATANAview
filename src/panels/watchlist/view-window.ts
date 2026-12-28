// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react'

// 自选小图的「看得见的行」（#2978）：整张表一个窗口，按滚动位置算出现在看得见第几行到第几行（上下各多 PREFETCH_PX 预取），
// 小图格子只在窗口里才挂上真正的图，挂上待够 DWELL_MS 才取数；窗口外的格子是一个空的占位，不取数、不量尺寸、不订阅缓存。
// 不给每个格子开 IntersectionObserver（两列小图就是行数 × 2 个观察目标、每格一个状态）：按滚动位置二分查行，一次只读十几个 offsetTop。
// 行是表格元素的直接子元素（第 0 个是吸顶的列头，最后一个可能是吸底的汇总行；行多时上下还有行窗口顶高度的两块空白，row-window.ts），
// 按 offsetTop 二分找到看得见的头尾两个子元素，再换成它们的 aria-rowindex：格子按自己行的 aria-rowindex 问在不在窗口里。

/**
 * 上下预取多少像素：120，约三行（宽松行高 40）。Chrome 的滚轮一格 deltaY 是 100 像素，预取比一格多一点，滚一格时新露出来的行已经取着了。
 */
const PREFETCH_PX = 120
/**
 * 进了窗口待多久才挂图、取数（毫秒）：150。按住滚动条快速拖、或连续甩滚轮时，40 像素的一行在视口里只待几十毫秒；
 * 150 毫秒以下一划而过的行（每秒滚过 7 行以上）不发请求。推导值，没有实测，待定。
 */
const DWELL_MS = 150

export type ViewWindow = {
  subscribe(listener: () => void): () => void
  /** aria-rowindex 是 index 的那一行在不在窗口里。 */
  has(index: number): boolean
  /** 行变了（列表换了、筛选了）再算一次。 */
  update(): void
  disconnect(): void
}

/** 二分找第一个下沿在 top 之下的行、最后一个上沿在 bottom 之上的行。first、last 是可找的子元素序号范围。 */
function rangeOf(rows: HTMLCollection, first: number, last: number, top: number, bottom: number): [number, number] {
  const at = (i: number) => rows[i] as HTMLElement
  let lo = first
  let hi = last
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const row = at(mid)
    if (row.offsetTop + row.offsetHeight < top) lo = mid + 1
    else hi = mid
  }
  const from = lo
  hi = last
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (at(mid).offsetTop > bottom) hi = mid - 1
    else lo = mid
  }
  return [from, lo]
}

/** 建一份：body 是滚动区，grid 是表格元素（行是它的子元素）。 */
export function createViewWindow(body: HTMLElement, grid: HTMLElement): ViewWindow {
  let from = 0
  let to = -1
  let frame = 0
  const listeners = new Set<() => void>()
  const set = (first: number, last: number) => {
    if (first === from && last === to) return
    from = first
    to = last
    for (const listener of listeners) listener()
  }
  const measure = () => {
    frame = 0
    const rows = grid.children
    // 跳过吸顶的列头；吸底的汇总行（有的话）也在范围里，量不到它也无妨：它不画小图。
    if (rows.length < 2) return
    // 面板藏着（display:none）时滚动区高 0、每行的 offsetTop 都是 0，按位置找会把整张表算进来：一行都不算看得见。
    if (body.clientHeight === 0) {
      set(0, -1)
      return
    }
    const [nextFrom, nextTo] = rangeOf(
      rows,
      1,
      rows.length - 1,
      body.scrollTop - PREFETCH_PX,
      body.scrollTop + body.clientHeight + PREFETCH_PX,
    )
    // 换成 aria-rowindex：空白块没有，往里找最近的一行。
    const rowIndexOf = (i: number, step: 1 | -1) => {
      for (let k = i; k >= 1 && k < rows.length; k += step) {
        const value = rows[k].getAttribute('aria-rowindex')
        if (value !== null) return Number(value)
      }
      return null
    }
    const first = rowIndexOf(nextFrom, 1)
    const lastRow = rowIndexOf(nextTo, -1)
    if (first === null || lastRow === null) return
    set(first, lastRow)
  }
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(measure)
  }
  const resize = new ResizeObserver(schedule)
  resize.observe(body)
  body.addEventListener('scroll', schedule, { passive: true })
  schedule()
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    has: (index) => index >= from && index <= to,
    update: schedule,
    disconnect() {
      cancelAnimationFrame(frame)
      resize.disconnect()
      body.removeEventListener('scroll', schedule)
      listeners.clear()
    },
  }
}

const never = () => () => {}

/** 第 index 行在不在窗口里（一进窗口就挂图：缓存里有的马上画出来）。没有窗口（还没挂上）是 false。 */
export function useInWindow(view: ViewWindow | null, index: number): boolean {
  return useSyncExternalStore(view ? view.subscribe : never, () => view?.has(index) ?? false)
}

/** 挂上之后待够 DWELL_MS 才是 true：取数用它，一划而过的行挂了图也不发请求。 */
export function useSettled(): boolean {
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), DWELL_MS)
    return () => clearTimeout(timer)
  }, [])
  return settled
}

/** 格子内容区的宽高（整数像素）；只给挂着图的格子用（几十个），不给每一行开。 */
export function useBoxSize(ref: RefObject<Element | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width)
      const height = Math.floor(entry.contentRect.height)
      setSize((before) => (before.width === width && before.height === height ? before : { width, height }))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

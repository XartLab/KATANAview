// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef } from 'react'

// 「一行一条当天带子、上面一根能拖的时间刻度」这种画法共用的零件（封得牢吗、轮到谁，#3124）：列宽与外观在 styles/day-tape.css，刻度在 DayScrub.tsx。

/** 一天的交易分钟：09:30 是 0，15:00 是 240，午休不占。 */
export const DAY = 240
/** 一行的高（px），跟 day-tape.css 的 .kc-daytape-row 一致；格子高时「轮到谁」的行会长高（board-relay.css），滑动按量到的算。 */
export const ROW_H = 24

/** 交易分钟（可以带秒）→ 时刻。正好 120 是上午收盘那一刻，过了一点就是下午的。 */
export function clockOfMinute(m: number): string {
  const wall = Math.floor(m <= 120 ? 570 + m : 660 + m)
  return `${String(Math.floor(wall / 60)).padStart(2, '0')}:${String(wall % 60).padStart(2, '0')}`
}

/** 时刻（「10:42」）→ 交易分钟；午休两头（11:30、13:00）都是 120。 */
export function minuteOfClock(clock: string): number {
  const [hour = 0, minute = 0] = clock.split(':').map(Number)
  const wall = hour * 60 + minute
  return Math.min(DAY, Math.max(0, wall <= 690 ? wall - 570 : Math.max(120, wall - 660)))
}

/** 拖到的那一格 → 时刻。看的是那一分钟结束时，11:30 与 13:00 共用的一格已经含着 13:00 的，写 13:00。 */
export const clockOfPull = (at: number): string => (at === 120 ? '13:00' : clockOfMinute(at))

/**
 * 拖动时换序：行从旧名次滑到新名次。连着拖时每一段位移叠加（composite: add），不会一跳一跳。
 * cause 没变（只是数据刷新）不动：行情类的面不加装饰动效（docs/agents/ui-skills.md）。每一行要带 data-key。
 */
export function useSlide(order: readonly string[], cause: string) {
  const list = useRef<HTMLUListElement>(null)
  const last = useRef<{ tops: Map<string, number>; cause: string } | null>(null)
  useLayoutEffect(() => {
    const before = last.current
    const host = list.current
    // 量每一行真实的位置，不按行高乘名次算：行可以不一样高（题材龙头）。
    const tops = new Map<string, number>()
    for (const element of host?.children ?? [])
      tops.set((element as HTMLElement).dataset.key ?? '', (element as HTMLElement).offsetTop)
    last.current = { tops, cause }
    const scroller = host?.closest('.kc-daytape-scroll')
    if (!before || before.cause === cause || !host || !scroller || typeof host.animate !== 'function') return
    const style = getComputedStyle(host)
    const duration = Number.parseFloat(style.getPropertyValue('--dur-reorder'))
    const easing = style.getPropertyValue('--ease-snappy').trim()
    if (!(duration > 0)) return
    const top = scroller.scrollTop - ROW_H
    const bottom = scroller.scrollTop + scroller.clientHeight
    const seen = (y: number) => y >= top && y <= bottom
    for (const element of host.children) {
      const key = (element as HTMLElement).dataset.key ?? ''
      const now = tops.get(key)
      const from = before.tops.get(key)
      if (now === undefined || from === undefined || now === from || (!seen(now) && !seen(from))) continue
      element.animate([{ transform: `translateY(${from - now}px)` }, { transform: 'none' }], {
        duration,
        easing,
        composite: 'add',
      })
    }
  }, [order, cause])
  return list
}

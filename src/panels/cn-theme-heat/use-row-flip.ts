// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useLayoutEffect, useRef } from 'react'

// 换序时行的位移过渡（六条之四「换视角时东西不消失」，#3145）：FLIP。点排序开关那一刻记下每行在屏幕上的位置（含正在走的位移），
// 件按新次序重排 DOM 之后，每行从旧位置用 Web Animations 滑到新位置；中途再换序，从当前画面上的位置接着走，不跳。
// 时长与曲线读 token（--dur-snappy / --ease-snappy，屏上位移用 snappy，见 @katana-ui/react 的 motion.ts），不跟 prefers-reduced-motion（AGENTS.md 产品底线）。
// 只在点排序时记位置：数据刷新带来的次序变化直接落位（那时用户没在看换序）。该搬回 KatanaUI：件加换序过渡，见 PR 正文。

const ROW = '.k-theme-heat-row[data-theme]'
const FLIP_ID = 'kc-cth-flip'

/** '333ms' / '0.333s' → 毫秒；读不出用 333（token 的默认值）。 */
function durationMs(text: string): number {
  const value = Number.parseFloat(text)
  if (!Number.isFinite(value)) return 333
  return text.trim().endsWith('ms') ? value : value * 1000
}

export function useRowFlip(plot: HTMLElement | null) {
  const before = useRef<Map<string, number> | null>(null)

  /** 换序之前调：记下每行现在画面上的纵向位置。 */
  const capture = useCallback(() => {
    if (!plot) return
    before.current = new Map(
      [...plot.querySelectorAll<HTMLElement>(ROW)].map((row) => [
        row.dataset.theme ?? '',
        row.getBoundingClientRect().top,
      ]),
    )
  }, [plot])

  useLayoutEffect(() => {
    const old = before.current
    if (!plot || !old) return
    before.current = null
    const style = getComputedStyle(plot)
    const duration = durationMs(style.getPropertyValue('--dur-snappy'))
    const easing = style.getPropertyValue('--ease-snappy').trim() || 'ease-out'
    for (const row of plot.querySelectorAll<HTMLElement>(ROW)) {
      for (const running of row.getAnimations()) if (running.id === FLIP_ID) running.cancel()
      const from = old.get(row.dataset.theme ?? '')
      if (from === undefined) continue
      const dy = from - row.getBoundingClientRect().top
      if (Math.abs(dy) < 0.5) continue
      const animation = row.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
        duration,
        easing,
      })
      animation.id = FLIP_ID
    }
  })

  return capture
}

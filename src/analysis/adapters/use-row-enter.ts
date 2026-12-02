// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, type RefObject } from 'react'

// 表格换行时的淡入（2026-11-30，寻龙看盘视觉打磨）：用户点了药丸、题材卡这类控件，表里的行换了一批，新的行淡入并轻轻上移。
// 动效守则（Emil Kowalski 的动效原则、Kubai 的连续性 UI，2026-11-30 读）：短（这里 180ms 加每行 16ms 错开，最多错 8 行）、ease-out、
// 只动 opacity 与 transform；行本身是绝对定位（用 top 摆），所以动 transform 不跟 DataGrid 的摆法打架。
// 不跟 prefers-reduced-motion（AGENTS.md：不做「减少动态效果」）。
// 只在「用户刚动过」之后才动：行榜、异动流这类行数据自己每秒换的表，行一换就闪一遍是干扰；判断就是整个页面 1.2 秒内有过点击或按键。
// 不在表第一次出现时比较「上一回有哪些行」：点了控件后表要先走一遍加载态（Loading 把表卸掉再装回来，2026-11-30 实测），
// 装回来的表没有上一回，所以装上时与行变了时用同一条判断——刚有人动过就动。

/** 用户动了控件之后多久内换的行算「他换的」。 */
const USER_WINDOW_MS = 1200
const DURATION_MS = 180
const STAGGER_MS = 16
const MAX_STAGGER_ROWS = 8
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'

let lastInput = Number.NEGATIVE_INFINITY
let armed = false
/** 整个页面只挂一份监听：捕获阶段记下最近一次点击或按键的时刻。 */
function arm() {
  if (armed || typeof document === 'undefined') return
  armed = true
  const mark = () => {
    lastInput = performance.now()
  }
  document.addEventListener('click', mark, true)
  document.addEventListener('keydown', mark, true)
}

/** identity 是这张表现在有哪些行（行的身份拼起来）；它变了、或表刚装上，而且用户刚动过，行淡入。 */
export function useRowEnter(root: RefObject<HTMLElement | null>, identity: string) {
  useEffect(() => {
    const element = root.current
    const recent = performance.now() - lastInput <= USER_WINDOW_MS
    arm()
    if (!recent || !element || typeof element.animate !== 'function') return
    // 刚装上的表，DataGrid 的虚拟列表要过一两帧才把行画出来：等到有行（最多十帧）再动。
    let frame = 0
    let tries = 0
    const play = () => {
      const rows = element.querySelectorAll<HTMLElement>('.k-grid-row')
      if (rows.length === 0 && tries++ < 10) {
        frame = requestAnimationFrame(play)
        return
      }
      rows.forEach((row, i) => {
        row.animate(
          [
            { opacity: 0, transform: 'translateY(4px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          {
            duration: DURATION_MS,
            delay: Math.min(i, MAX_STAGGER_ROWS) * STAGGER_MS,
            easing: EASE_OUT,
            fill: 'backwards',
          },
        )
      })
    }
    play()
    return () => cancelAnimationFrame(frame)
  }, [root, identity])
}

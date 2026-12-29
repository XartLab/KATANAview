// SPDX-License-Identifier: AGPL-3.0-only
import { use, useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { UpDownContext } from './board-cell'
import { createPortal } from 'react-dom'

/** 悬停小卡的内容：标题一行，下面一列「名字 → 值」。 */
export type HoverInfo = { title: string; lines: readonly (readonly [label: string, value: string])[] }

/**
 * 悬停小卡（#2194，学 OpenBB Workspace 的 hoverCard 渲染（#2194 的补充评论引它的 widgets.json 文档，2026-11-21 读），只学「悬停一格出一张小卡」的做法，没抄代码）：
 * 钉住的 KatanaUI 的题材卡成员行与涨停时间线的个股小卡都没有悬停能力，也不开口子，所以在适配层做最小的一份：
 * 指针停在带 data-code 的小卡（题材卡成员行 theme-member、时间线个股卡 timeline-card）上 400ms，或键盘焦点进了它，就在它下面出一张小卡。
 * 小卡是补充，主要信息在页面里另有一份；不放要操作的东西（触屏没有悬停）。升到带悬停的 KatanaUI 件后删掉这一层。
 * 400ms 是照 KatanaUI 悬停卡「别急着弹」的思路取的短一点的值（它默认 700ms，radix-ui 1.8.1 的默认值，2026-11-26 读 primitives/hover-card.tsx 的注释），没有实测。
 */
const HOVER_DELAY_MS = 400
const SELECTOR = '[data-slot="theme-member"][data-code], [data-slot="timeline-card"][data-code]'

export function HoverLayer({
  cards,
  children,
  root,
}: {
  /** 代码 → 小卡内容；没有的代码不出小卡。 */
  cards: ReadonlyMap<string, HoverInfo>
  children: ReactNode
  root?: Ref<HTMLDivElement>
}) {
  const updown = use(UpDownContext)
  const [open, setOpen] = useState<{ code: string; left: number; top: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  const show = (target: EventTarget | null) => {
    const element = (target as Element | null)?.closest?.(SELECTOR) as HTMLElement | null
    const code = element?.dataset.code
    clear()
    if (!element || !code || !cards.has(code)) return
    timer.current = setTimeout(() => {
      const box = element.getBoundingClientRect()
      setOpen({ code, left: box.left, top: box.bottom + 4 })
    }, HOVER_DELAY_MS)
  }
  const hide = () => {
    clear()
    setOpen(null)
  }
  const info = open ? cards.get(open.code) : undefined
  return (
    <div
      ref={root}
      className="kc-an-hover-root"
      onPointerOver={(event) => show(event.target)}
      onPointerOut={hide}
      onFocus={(event) => show(event.target)}
      onBlur={hide}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          hide()
        }
      }}
    >
      {children}
      {open && info
        ? createPortal(
            <div
              className="kc-an-hovercard"
              data-updown={updown}
              role="tooltip"
              style={{ left: Math.max(8, Math.min(open.left, window.innerWidth - 288)), top: open.top }}
            >
              <b className="kc-an-hovercard-title">{info.title}</b>
              <dl>
                {info.lines.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

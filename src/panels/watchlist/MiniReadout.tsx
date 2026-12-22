// SPDX-License-Identifier: AGPL-3.0-only
import type { PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { formatChange } from '../kit/symbol/watchlist-model'

// 自选小图（#2978）的悬停读数：一行字跟着指针，挂在格子所在文档的 body 上；分时与日 K 共用。

/**
 * 指针停在哪一根上、在屏幕上的位置、在哪个文档里（读数挂在那个文档的 body 上）。index 是 -1 时指着竞价窄栏。
 * y 是格子的上沿（读数放在它上面）；below 不是 null 时读数改放在格子下面（y = below）：放上面会盖住吸顶的列头。
 */
export type Hover = { index: number; x: number; y: number; below: number | null; doc: Document }

/** 读数一行的高（像素）：12 像素的数据字、上下各 2 像素内边距、上下边框，取整到 24；放上面要这么高的空。 */
const TIP_HEIGHT = 24

/** 指针在图上时的悬停状态：格子上面到列头下沿放不下一行读数，就放到格子下面（#2981 评审：第一行的读数盖住了列头）。 */
export function hoverAt(event: PointerEvent<SVGSVGElement>, index: number): Hover {
  const box = event.currentTarget.getBoundingClientRect()
  const head = event.currentTarget.closest('.kc-wl-grid')?.querySelector('.kc-wl-head')
  const ceiling = head ? head.getBoundingClientRect().bottom : 0
  const cell = event.currentTarget.closest('.kc-wl-row')?.getBoundingClientRect() ?? box
  return {
    index,
    x: event.clientX,
    y: cell.top,
    below: cell.top - TIP_HEIGHT < ceiling ? cell.bottom : null,
    doc: event.currentTarget.ownerDocument,
  }
}

/** 读数里的一段字；带 tone 的按涨跌上色。 */
export type Part = { text: string; tone?: 'up' | 'down' }

export const changePart = (change: number): Part => ({
  text: formatChange(change),
  ...(change > 0 ? { tone: 'up' as const } : change < 0 ? { tone: 'down' as const } : {}),
})

/** 读数离指针多远（像素）、离窗口右边不到多宽就翻到指针左边：一行读数最宽约 260 像素（日 K 的开高低收）。 */
const TIP_GAP = 12
const TIP_ROOM = 260

/** 悬停读数：一行字，跟着指针，挂在格子所在文档的 body 上（面板拆到新窗口时也对）；靠窗口右边时翻到指针左边。 */
export function MiniReadout({ at, parts }: { at: Hover; parts: readonly Part[] }) {
  const view = at.doc.defaultView
  const flip = view !== null && at.x + TIP_GAP + TIP_ROOM > view.innerWidth
  return createPortal(
    <div
      className={`kc-mini-tip${flip ? ' is-flip' : ''}${at.below === null ? '' : ' is-below'}`}
      role="tooltip"
      data-testid="wl-mini-tip"
      style={{ left: flip ? at.x - TIP_GAP : at.x + TIP_GAP, top: at.below === null ? at.y - 4 : at.below + 4 }}
    >
      {parts.map((part, i) => (
        <span key={i} className={part.tone ? `is-${part.tone}` : undefined}>
          {part.text}
        </span>
      ))}
    </div>,
    at.doc.body,
  )
}

// SPDX-License-Identifier: AGPL-3.0-only
import { useId, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// 星系的聚焦压暗（六条之五「聚焦时别的退后」，#3129）：悬停或键盘聚焦一团时，在图上盖一层面板底色的纱，只在这一团的圈上开个洞。
// KatanaUI 的 SymbolGalaxy（锁定提交 0a7c496）没有「当前聚焦的团」这个受控属性，点多时还画在 canvas 上（拿不到单个点的元素），
// 所以不改件，在应用里叠一层：纱挂进件的 .k-galaxy-plot（它是 position: relative、宽高比 800:520，跟件的 viewBox 一样），
// 洞的圆心与半径读件给团圈写的目标位置（style 里的 translate 与 r，件用 CSS 过渡往那里走，读目标值不受过渡中途影响）。
// 这一团的团名与悬停提示抬到纱上面（data-kc-active，见 cn-galaxy.css）。该搬回 KatanaUI：件加 focusGroup / dimOthers，见 PR 正文。

/** 件的画布坐标（galaxy-model 的 FRAME）：800 × 520。 */
const VIEW_W = 800
const VIEW_H = 520
/** 洞比团圈大几个单位，团圈的虚线与选中标记（r + 2）不被纱压住。 */
const HOLE_PAD = 4

type Hole = { x: number; y: number; r: number }

/** 件给团圈写的目标位置：style="transform: translate(Xpx, Ypx); r: Rpx"。读不出是 null。 */
function holeOf(ring: SVGCircleElement): Hole | null {
  const move = /translate\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px\s*\)/.exec(ring.style.transform)
  const r = Number.parseFloat(ring.style.getPropertyValue('r'))
  if (!move || !Number.isFinite(r)) return null
  return { x: Number(move[1]), y: Number(move[2]), r }
}

export function GalaxyVeil({ host, group }: { host: HTMLElement | null; group: string | null }) {
  const plot = host?.querySelector<HTMLElement>('.k-galaxy-plot') ?? null
  const [hole, setHole] = useState<Hole | null>(null)
  // 一个工作区里能开几个星系，遮罩的 id 要各不相同。
  const mask = `kc-cng-veil-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  useLayoutEffect(() => {
    if (!plot || group === null) return
    const key = CSS.escape(group)
    const ring = plot.querySelector<SVGCircleElement>(`.k-galaxy-group[data-group="${key}"] .k-galaxy-ring`)
    const name = plot.querySelector<HTMLElement>(`[data-group-name="${key}"]`)
    const read = () => setHole(ring ? holeOf(ring) : null)
    read()
    // 数据刷新、换口径、面板改宽都会让件重排，团圈的 style 跟着改：听它，洞跟着走。
    const observer = new MutationObserver(read)
    if (ring) observer.observe(ring, { attributes: true, attributeFilter: ['style'] })
    name?.setAttribute('data-kc-active', '')
    return () => {
      observer.disconnect()
      name?.removeAttribute('data-kc-active')
    }
  }, [plot, group])

  if (!plot || group === null || !hole) return null
  return createPortal(
    <svg
      className="kc-cng-veil"
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      data-veil-group={group}
    >
      <defs>
        <mask id={mask}>
          <rect width={VIEW_W} height={VIEW_H} fill="white" />
          <circle cx={hole.x} cy={hole.y} r={hole.r + HOLE_PAD} fill="black" />
        </mask>
      </defs>
      <rect className="kc-cng-veil-fill" width={VIEW_W} height={VIEW_H} mask={`url(#${mask})`} />
    </svg>,
    plot,
  )
}

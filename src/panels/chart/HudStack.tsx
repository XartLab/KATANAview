// SPDX-License-Identifier: AGPL-3.0-only
import type { HudAnchor, StudyReadout } from '@katanaview/chart'
import type { Ref } from 'react'
import { hudCards } from './hud'
import { HudCard } from './HudCard'

/** 贴在一个角上的几张 HUD 卡，按指标加入的先后从角往里排；没有卡不出节点。ref 给那一叠卡的根节点（量宽用）。 */
export function HudStack({
  studies,
  anchor,
  ref,
}: {
  studies: readonly StudyReadout[] | undefined
  anchor: HudAnchor
  ref?: Ref<HTMLDivElement>
}) {
  const cards = hudCards(studies, anchor)
  if (cards.length === 0) return null
  return (
    <div ref={ref} className={`kc-hud-stack is-${anchor}`} data-hud-anchor={anchor}>
      {cards.map((card) => (
        <HudCard key={card.id} hud={card.hud} />
      ))}
    </div>
  )
}

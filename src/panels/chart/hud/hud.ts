// SPDX-License-Identifier: AGPL-3.0-only
import type { HudAnchor, HudColor, StudyHud, StudyReadout } from '@katanaview/chart'
import type { LcdTone } from '../../../ui/Lcd'

// 指标的 HUD 读数卡（#589，照 OpenMarket wrun 的 render.hud、Pine 的 table.new(position.top_right, …)，2026-10-23 读自其公开文档）：
// 引擎只经 studyReadout 交出这一根（最新一根或指针那根，跟图例同一根）的卡，这里挑出贴在某个角上的。

/** 贴在 anchor 角上的卡，按指标加入的先后（studyReadout 的顺序就是图层的顺序）。 */
export function hudCards(
  studies: readonly StudyReadout[] | undefined,
  anchor: HudAnchor,
): { id: string; hud: StudyHud }[] {
  return (studies ?? []).flatMap((item) =>
    item.hud && item.hud.anchor === anchor && (item.hud.tiles.length || item.hud.title)
      ? [{ id: item.id, hud: item.hud }]
      : [],
  )
}

/** 一格的颜色意思 → LCD 读数窗的数值颜色（都落到 token：涨跌 pnl-up / pnl-down，关注 signal-orange，警告 signal-amber）。 */
export const hudTone = (color: HudColor | undefined): LcdTone => color ?? 'neutral'

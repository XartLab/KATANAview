// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { useSelector } from '@tanstack/react-store'
import { ArrowRightToLine } from 'lucide-react'
import { PanelToolButton } from '../kit/toolbar/PanelToolbar'
import type { PanelContext } from '../kit/types'
import { heatmapFollowing, heatmapViews } from './HeatmapBody'

/** 回到实时：时间轴、价格重新跟着实时走（缩放不变）。正跟着实时时按不了。 */
export const goLive = (ctx: PanelContext) => heatmapViews.get(ctx.instance.id)?.live()

/** 工具条上的「回到实时」（离开实时后可点；双击热力区也一样）。 */
export function LiveTool({ ctx }: { ctx: PanelContext }) {
  useLingui()
  const following = useSelector(heatmapFollowing, (state) => state[ctx.instance.id] ?? true)
  return (
    <PanelToolButton
      label={t`回到实时`}
      title={
        following
          ? t({ message: '回到实时：正在跟随实时', context: 'tooltip' })
          : t({ message: '回到实时（也可以双击热力区）', context: 'tooltip' })
      }
      disabled={following}
      onClick={() => goLive(ctx)}
    >
      <ArrowRightToLine />
    </PanelToolButton>
  )
}

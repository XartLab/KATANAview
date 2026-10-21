// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../kit/types'
import { timeframeLabel } from './shared'
import { TimeframePopover } from './TimeframePopover'

// 工具条上的周期按钮：点开是周期面板（弹层外壳和图例上的周期共用，见 TimeframePopover）。

export function TimeframeTool({ ctx }: { ctx: PanelContext }) {
  return (
    <TimeframePopover
      ctx={ctx}
      className="kc-tool kc-tool-text"
      label={`时间框架：${timeframeLabel(ctx)}`}
      title="时间框架（Alt+1–0 切到收藏，图上直接敲数字改周期）"
    >
      {timeframeLabel(ctx)}
      <span className="kc-caret" aria-hidden="true">
        ▾
      </span>
    </TimeframePopover>
  )
}

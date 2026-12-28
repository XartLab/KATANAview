// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { PanelContext } from '../../kit/types'
import { timeframeLabel } from '../shared'
import { TimeframePopover } from './TimeframePopover'
import { currentInterval, intervalKey } from '../../kit/chart-interval'
import { favoriteIntervals } from './timeframes'

// 工具条上的周期下拉：点开是周期面板（弹层外壳和图例上的周期共用，见 TimeframePopover）。
// 照 TradingView：当前周期已经在收藏的那几个按钮里时，下拉只画 ▾（再写一遍周期名是重复，评审：「M5 H1 D」后面又跟一个「M5 ▾」）；
// 当前周期不在收藏里（自定义的、非时间柱）才在下拉上写它的名字，这样一眼看得出现在是什么周期。

export function TimeframeTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const current = intervalKey(currentInterval(ctx.settings))
  const listed =
    ctx.settings.chartType !== 'orderFlow' &&
    favoriteIntervals(ctx.settings.favoriteTimeframes).some((item) => intervalKey(item) === current)
  return (
    <TimeframePopover
      ctx={ctx}
      className={`k-tool ${listed ? 'kc-tool-caret' : 'kc-tool-text'}`}
      label={t`时间框架：${timeframeLabel(ctx)}`}
      title={t({ message: '时间框架（Alt+1–0 切到收藏，图上直接敲数字改周期）', context: 'tooltip' })}
    >
      {!listed && timeframeLabel(ctx)}
      <span className="kc-caret" aria-hidden="true">
        ▾
      </span>
    </TimeframePopover>
  )
}

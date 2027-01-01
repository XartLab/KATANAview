// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { openSourceIds } from '../../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { Rewind } from 'lucide-react'
import { useServiceSources } from '../../../connections/sources/data-sources'
import { usePanelHost } from '../../kit/host'
import { PanelToolButton } from '../../kit/toolbar/PanelToolbar'
import type { PanelContext } from '../../kit/types'
import { useReplayMode } from '../../kit/replay/replay-mode'
import { enterReplay, exitReplay, replayProblem } from './replay-session'

// 工具条上的回放按钮（#251，照 TradingView 图表顶部的 Bar Replay 按钮）：按下进回放模式，图底部出控制条、先选起点；再按一次退出（保存会话）。
// 同一时间只有一张图在回放：别的图在回放时这个按钮置灰。

/** 回放按钮现在的状态：按下了没有、点了干什么、不能点的原因。工具条和 ⋮ 菜单共用。 */
export function useReplayButton(ctx: PanelContext) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  // 服务的数据源清单到了才认得到经服务的数据源（replayProblem 按它找），要订阅。
  useServiceSources()
  const mode = useReplayMode()
  const on = mode?.owner === ctx.instance.id
  const problem = on ? null : mode ? t`另一张图正在回放` : replayProblem(ctx, connections)
  return { on, problem, toggle: () => (on ? exitReplay(ctx) : enterReplay(ctx)) }
}

export function ReplayTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { on, problem, toggle } = useReplayButton(ctx)
  return (
    <PanelToolButton
      label={t`回放`}
      title={problem ? t`回放（${problem}）` : on ? t`退出回放` : t`回放：从过去的某一刻重放行情`}
      pressed={on}
      disabled={problem !== null}
      onClick={toggle}
    >
      <Rewind />
    </PanelToolButton>
  )
}

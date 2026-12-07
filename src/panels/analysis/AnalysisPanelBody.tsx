// SPDX-License-Identifier: AGPL-3.0-only
import { isBoardPanel } from '../../analysis/board'
import { isPageKey } from '../../analysis/user-page'
import type { PanelContext } from '../kit/types'
import { AnalysisBody } from './AnalysisBody'
import { BoardBody } from './BoardBody'
import { PageBody } from './PageBody'

// 分析面板的正文：设置里有看板布局（board）、又没有给定义，就是看板（一张网格，每格一份工具）；工具是自建分析页（page:…，#2783）就画那张页；
// 否则是单独一份工具。
export function AnalysisPanelBody({ ctx }: { ctx: PanelContext }) {
  if (isBoardPanel(ctx.settings)) return <BoardBody ctx={ctx} />
  if (isPageKey(ctx.settings.tool) && !ctx.settings.definition) return <PageBody ctx={ctx} />
  return <AnalysisBody ctx={ctx} />
}

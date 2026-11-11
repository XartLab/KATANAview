// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../kit/types'
import { AnalysisBody } from './AnalysisBody'
import { BoardBody } from './BoardBody'

// 分析面板的正文：设置里有看板布局（board）就是看板（一张网格，每格一份工具），没有就是单独一份工具。
export function AnalysisPanelBody({ ctx }: { ctx: PanelContext }) {
  return ctx.settings.board ? <BoardBody ctx={ctx} /> : <AnalysisBody ctx={ctx} />
}

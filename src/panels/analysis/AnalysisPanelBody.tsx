// SPDX-License-Identifier: AGPL-3.0-only
import { isBoardPanel } from '../../analysis/board'
import { isPageKey } from '../../analysis/user-page'
import type { PanelContext } from '../kit/types'
import { AnalysisBody } from '../kit/analysis-body/AnalysisBody'
import { AshareTone } from '../kit/analysis-body/AshareTone'
import { BoardBody } from './BoardBody'
import { FinAiProvider } from '../kit/fin-ai/FinAiProvider'
import { PageBody } from './PageBody'
import { setPanelFetch } from './panel-fetch'

// 分析面板的正文：设置里有看板布局（board）、又没有给定义，就是看板（一张网格，每格一份工具）；工具是自建分析页（page:…，#2783）就画那张页；
// 否则是单独一份工具。单独一份时取数状况报给工具条上的新鲜度徽标（panel-fetch.ts，#2720）；看板的每格自己在格头画。
// 「财务分析」件工具条上的「AI 财务分析」（#3009）由这里放进件的插口，看板与单独一份都有。
export function AnalysisPanelBody({ ctx }: { ctx: PanelContext }) {
  const id = ctx.instance.id
  const board = isBoardPanel(ctx.settings)
  if (!board && isPageKey(ctx.settings.tool) && !ctx.settings.definition) return <PageBody ctx={ctx} />
  return (
    <FinAiProvider openDialog={ctx.openDialog}>
      {board ? (
        <BoardBody ctx={ctx} />
      ) : (
        <AshareTone settings={ctx.settings}>
          <AnalysisBody ctx={ctx} onFetch={(summary, retry) => setPanelFetch(id, { summary, retry })} />
        </AshareTone>
      )}
    </FinAiProvider>
  )
}

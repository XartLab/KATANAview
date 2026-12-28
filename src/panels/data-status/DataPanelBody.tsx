// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../kit/types'
import { ClosePipelineBody } from './ClosePipelineBody'
import { DataHealthBody } from './DataHealthBody'
import { DataStatusBody } from './DataStatusBody'

// 「数据」面板的三页：「数据集」（#2377 的覆盖、缺口、最近取数）、「体检」（#2787，A 股日 K 自检、停牌、分钟缺口与批量重取）、
// 「盘后」（#2998，A 股盘后管道的状态与运行记录）。
// 切页是面板设置 page（工具条上的分段按钮，走 ctx.dispatch，跟着模板存）；各页各管各的数据，不共用状态。

export function DataPanelBody({ ctx }: { ctx: PanelContext }) {
  if (ctx.settings.page === 'health') return <DataHealthBody ctx={ctx} />
  if (ctx.settings.page === 'close') return <ClosePipelineBody />
  return <DataStatusBody ctx={ctx} />
}

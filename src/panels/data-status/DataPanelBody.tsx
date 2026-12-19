// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../kit/types'
import { DataHealthBody } from './DataHealthBody'
import { DataStatusBody } from './DataStatusBody'

// 「数据」面板的两页（#2787）：「数据集」（#2377 的覆盖、缺口、最近取数）与「体检」（A 股日 K 自检、停牌、分钟缺口与批量重取）。
// 切页是面板设置 page（工具条上的分段按钮，走 ctx.dispatch，跟着模板存）；两页各管各的数据，不共用状态。

export function DataPanelBody({ ctx }: { ctx: PanelContext }) {
  return ctx.settings.page === 'health' ? <DataHealthBody ctx={ctx} /> : <DataStatusBody ctx={ctx} />
}

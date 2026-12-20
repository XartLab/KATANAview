// SPDX-License-Identifier: AGPL-3.0-only
import { FreshnessIndicator } from '../kit/market/FreshnessIndicator'
import type { PanelContext } from '../kit/types'
import { usePanelFetch } from './panel-fetch'

// 单放的分析面板工具条上的新鲜度徽标（#2720）：读正文报上来的取数状况（panel-fetch.ts），没有取数的工具（纯按行情现算的）不占位。
// 点一下走正文的「重试」（整块重建、重新取），跟看板格头的徽标同一条路。
export function FreshnessTool({ ctx }: { ctx: PanelContext }) {
  const fetch = usePanelFetch(ctx.instance.id)
  if (!fetch?.summary || fetch.summary.queries.length === 0) return null
  return <FreshnessIndicator sources={fetch.summary.queries} onReload={fetch.retry} />
}

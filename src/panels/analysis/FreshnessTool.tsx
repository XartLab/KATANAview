// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { RotateCw } from 'lucide-react'
import { FreshnessIndicator } from '../kit/market/FreshnessIndicator'
import type { PanelContext } from '../kit/types'
import { reloadable, usePanelFetch } from './panel-fetch'

// 单放的分析面板工具条上的新鲜度徽标（#2720）：读正文报上来的取数状况（panel-fetch.ts），没有取数的工具（纯按行情现算的）不占位。
// 点一下走正文的「重试」（整块重建、重新取），跟看板格头的徽标同一条路。
// 每一路都是「本来就没有」时没有新鲜度可写，徽标不出；只取一次的数据集不会自己再取，所以原处换成一个「重新取数」的钮。

export function FreshnessTool({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const fetch = reloadable(usePanelFetch(ctx.instance.id))
  if (!fetch) return null
  const { queries } = fetch
  if (queries.some((query) => !query.absent)) return <FreshnessIndicator sources={queries} onReload={fetch.retry} />
  return (
    <button type="button" className="kc-tool" aria-label={t`重新取数`} title={t`重新取数`} onClick={fetch.retry}>
      <RotateCw aria-hidden="true" />
    </button>
  )
}

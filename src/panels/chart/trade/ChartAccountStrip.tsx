// SPDX-License-Identifier: AGPL-3.0-only
import { Trans } from '@lingui/react/macro'
import { Button } from '../../../ui/Button'
import type { PanelContext } from '../../kit/types'
import { useTradeScope } from './use-trade-scope'

// 图下方「连接您的交易账户以进行交易」的提示条（设置 › 交易 › 交易面板）：这张图正在回放交易时，买卖已经在图例下面了，不再提示去连账户。

export function ChartAccountStrip({ ctx }: { ctx: PanelContext }) {
  const { scope } = useTradeScope(ctx)
  if (scope) return null
  return (
    <div className="kc-chart-account" role="status">
      <span>
        <Trans>连接您的交易账户以进行交易</Trans>
      </span>
      <Button size="sm" onClick={() => ctx.openDialog({ type: 'connections', page: 'connections' })}>
        <Trans context="动作">连接</Trans>
      </Button>
    </div>
  )
}

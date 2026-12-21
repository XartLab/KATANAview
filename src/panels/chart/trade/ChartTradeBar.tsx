// SPDX-License-Identifier: AGPL-3.0-only
import type { PanelContext } from '../../kit/types'
import { TradeBar } from './trade-bar/TradeBar'
import { useTradeBar } from './use-trade-bar'

export function ChartTradeBar({ ctx }: { ctx: PanelContext }) {
  const bar = useTradeBar(ctx)
  return bar ? <TradeBar {...bar} /> : null
}

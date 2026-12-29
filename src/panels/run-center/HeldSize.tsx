// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { heldSize } from './held-size'

/** 一处持仓数量：币数带单位，张数在悬停里。 */
export function HeldSize({
  instruments,
  instrumentId,
  quantity,
}: {
  instruments: EngineSnapshot['instruments']
  instrumentId: string
  quantity: string
}) {
  const { text, hint } = heldSize(instruments, instrumentId, quantity)
  return <span title={hint}>{text}</span>
}

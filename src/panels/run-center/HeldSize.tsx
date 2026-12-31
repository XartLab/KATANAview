// SPDX-License-Identifier: AGPL-3.0-only
import { useDirectoryView } from '../../connections/sources/data-sources'
import { heldSize, type HeldUnits } from './held-size'

/** 一处持仓数量：币数带单位，张数在悬停里。 */
export function HeldSize({
  instruments,
  instrumentId,
  quantity,
}: {
  instruments: HeldUnits
  instrumentId: string
  quantity: string
}) {
  const { text, hint } = heldSize(instruments, instrumentId, quantity, useDirectoryView().byRef)
  return <span title={hint}>{text}</span>
}

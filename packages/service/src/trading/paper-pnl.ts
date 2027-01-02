// SPDX-License-Identifier: AGPL-3.0-only
import type { ExecutionGateway } from '@katanaview/execution'
import { unrealizedPnl, ZERO, type InstrumentInput } from '@katanaview/ledger'

type Exposure = ReturnType<ExecutionGateway['paperPosition']>['exposure']

/** 一条策略的总盈亏：已实现加浮动，再扣手续费（用标的币付的按现价折算）。 */
export function paperPnl(exposure: Exposure, spec: InstrumentInput, price: string | null) {
  let pnl = exposure?.realized ?? ZERO
  if (exposure) {
    const mark = unrealizedPnl(
      exposure.position,
      {
        ...spec,
        tickSize: spec.tickSize ?? '0',
        contractSize: spec.contractSize ?? '1',
        allowShort: spec.allowShort ?? spec.kind !== 'spot',
      },
      price,
    )
    pnl = pnl.plus(mark?.amount ?? '0')
    for (const [currency, fee] of exposure.fees)
      pnl = pnl.minus(currency === spec.base && currency !== spec.quote && price ? fee.times(price) : fee)
  }
  return pnl
}

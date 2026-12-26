// SPDX-License-Identifier: AGPL-3.0-only
import type { InstrumentSpec } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { baseUnitOf } from '../kit/order/order-qty'
import { faceValueOf } from '../kit/order/order-ticket-qty'
import { ticketLot } from './paper-instrument'

/** 面板上这张单要的品种规格里用得到的几项。 */
export type TicketSpec = Pick<InstrumentSpec, 'tickSize' | 'contractSize' | 'qtyStep' | 'base'> & {
  /** 最小下单量（基础币）：默认数量取它，不是 1。 */
  minQty?: string
  /** 一张合约折多少基础币（品种目录的合约乘数）；没有就不能按「张」下单。 */
  faceValue?: string
  /** 永续 / 期货（有杠杆和保证金）：数量单位多「张」和「保证金」两个。 */
  margin?: boolean
  demoAvailable?: string | null
}

/** 品种目录里的规格：回放、模拟盘、交易所账户都用它，同一个品种的单位、步长、默认数量就都一样。 */
export function catalogTicketSpec(instrument: Instrument, now: number): TicketSpec {
  const faceValue = faceValueOf(instrument)
  return {
    tickSize: String(instrument.tickSize),
    // 数量按基础币记（决策记录 #1659），永续的面值已经换算进数量步长
    contractSize: '1',
    ...ticketLot(instrument, now),
    base: baseUnitOf(instrument),
    margin: instrument.product !== 'spot',
    ...(faceValue === null ? {} : { faceValue }),
  }
}

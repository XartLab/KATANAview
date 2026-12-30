// SPDX-License-Identifier: AGPL-3.0-only
// 按张成交的品种（品种目录给了合约大小）：台账里的数量是币数，写上单位，张数放在悬停里。目录没给合约大小就什么都不加，不猜。
import { t } from '@lingui/core/macro'
import { canon, dec } from '@katanaview/ledger'
import { contractSize, hasContractSize, type Instrument } from '@katanaview/market/instruments'

export interface ContractLot {
  /** 币数的单位，如 'ETH'。 */
  unit: string
  /** 每张合约折多少个单位。 */
  size: number
}

export function contractLot(instrument: Instrument | undefined): ContractLot | null {
  if (!instrument?.unitOfMeasure || !hasContractSize(instrument)) return null
  const size = contractSize(instrument)
  return size > 0 ? { unit: instrument.unitOfMeasure, size } : null
}

export function contractsHint(quantity: string, lot: ContractLot): string {
  const contracts = canon(
    dec(quantity)
      .abs()
      .div(dec(String(lot.size))),
  )
  return t`${contracts} 张`
}

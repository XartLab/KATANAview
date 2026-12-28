// SPDX-License-Identifier: AGPL-3.0-only
import type { InstrumentSpec } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'

/**
 * 能否开空：台账规格的 allowShort（现货、股票默认不能；能借币卖空的现货品种规格写 true）。
 * 还没下过单、台账里没有规格时看品种目录：现货不能。A 股账户只有股票，一律不能。
 */
export function canShort(
  market: 'ashare' | 'crypto',
  spec: Pick<InstrumentSpec, 'allowShort'> | undefined,
  instrument: Pick<Instrument, 'product'> | undefined,
): boolean {
  if (market === 'ashare') return false
  return spec?.allowShort ?? instrument?.product !== 'spot'
}

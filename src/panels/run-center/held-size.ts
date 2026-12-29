// SPDX-License-Identifier: AGPL-3.0-only
// 持仓数量的写法：引擎报的是它自己的单位（OKX 永续是张），这里按快照里的合约乘数折成币数，张数放在悬停里。
// 乘数读不到就写明是「张」，不猜。
import { t } from '@lingui/core/macro'
import { canon, parseDec } from '@katanaview/ledger'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { okxSymbol } from '../kit/engine-symbol'

export function heldSize(
  instruments: EngineSnapshot['instruments'],
  instrumentId: string,
  quantity: string,
): { text: string; hint?: string } {
  const found = instruments.find((item) => item.instrumentId === instrumentId)
  const multiplier = found ? parseDec(found.multiplier) : null
  const value = parseDec(quantity)
  const size = value && multiplier?.gt(0) ? canon(value.times(multiplier)) : null
  const okx = okxSymbol.exec(instrumentId)
  if (okx) {
    const [, base, quote, swap] = okx
    if (!swap) return { text: `${size ?? quantity} ${base}` }
    if (size === null) return { text: t`${quantity} 张`, hint: t`读不到合约乘数，没有折成币数` }
    // 币本位合约（-USD-SWAP）一张值若干美元，乘出来是美元数，不是币数
    return { text: `${size} ${quote === 'USD' ? quote : base}`, hint: t`${quantity} 张` }
  }
  if (/\.(XSHG|XSHE|BJSE)$/.test(instrumentId)) return { text: t`${size ?? quantity} 股` }
  return { text: t`${quantity} 原量` }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { symbolCode } from '../kit/symbol/symbol-identity'

// 下单面板的空态写出是哪个品种（#2357）：同组里只有主面板画品种框，这一格的头部只剩组的色点与字母，
// 不写的话屏幕上看不出它跟着哪个品种。表单自己带品种，只有空态要写。
export function TicketSymbol({ symbol }: { symbol: string | null }) {
  return symbol ? <p>{symbolCode(symbol)}</p> : null
}

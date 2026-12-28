// SPDX-License-Identifier: AGPL-3.0-only
import { parseImport } from '../../panels/watchlist/import-codes'

// 多股对比的手输代码（命令搜索「多股对比…」打开的框，#3005）：空白、逗号、分号、顿号都算分隔。
// A 股的写法（600519、SH600519、600519.SH、600519.XSHG）照自选导入的同一套规则认（panels/watchlist/import-codes.ts），
// 已经是「代码.场所」的品种 id（BTCUSDT.BINANCE、605990.XSHG）原样收；别的列进 bad，框下写出来，不静默丢。纯函数。

const SEPARATOR = /[\s,，;；、]+/
/** 品种 id 的样子：代码.场所（决策记录 0044），两段都是字母数字与 -、_。 */
const SYMBOL_ID = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

export function parseCompareInput(text: string): { symbols: string[]; bad: string[] } {
  const symbols: string[] = []
  const bad: string[] = []
  for (const token of text.split(SEPARATOR)) {
    if (token === '') continue
    const ref = parseImport(token)[0]?.ref ?? (SYMBOL_ID.test(token) ? token : null)
    if (ref === null) bad.push(token)
    else if (!symbols.includes(ref)) symbols.push(ref)
  }
  return { symbols, bad }
}

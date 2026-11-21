// SPDX-License-Identifier: AGPL-3.0-only
import { parseSymbolRef, refOfDisplayCode, SIM_VENUE, VENUES } from '@katanaview/market/catalog'
import { MAX_REF } from './watchlists'

// 自选列表的 .txt 导入导出（#703，照 TradingView 的 Upload a watchlist：纯文本，品种带交易所前缀、逗号分隔，
// 2026-10-26 读帮助页「Mastering the TradingView watchlists」）。一个品种写成 `交易所:代码`（交易所是我们的交易所搜索主词大写，
// 如 `BINANCE:BTCUSDT`、`SIM:SIM1USDT.P`），之间用逗号；导入时逗号、换行都算分隔。TradingView 导出的分区标题写成 `###名字`，
// 我们的列表没有分区，导入时跳过这一项。不认识的（没有交易所前缀、交易所不认识、代码写法不对）一个个列出来，不静默丢。

/** 代码只认字母、数字与 . _ - / 这几个符号（交易所的代码写法），长度跟品种代码的上限一样。 */
const CODE = /^[A-Za-z0-9._\-/]{1,32}$/

/** 一个品种在文件里的写法；没有交易所的品种只写代码。 */
export function symbolText(ref: string): string {
  const { code, venue } = parseSymbolRef(ref)
  return venue ? `${venue.word.toUpperCase()}:${code}` : code
}

/** 导出：一行，逗号分隔。 */
export const watchlistText = (refs: readonly string[]): string => refs.map(symbolText).join(',')

export type ParsedWatchlist = {
  /** 认出来的品种（品种 id「代码.场所」），去重、保持文件里的顺序。 */
  symbols: string[]
  /** 认不出的项，原样列出。 */
  unknown: string[]
  /** 跳过的分区标题个数。 */
  sections: number
}

/** 导入：逗号、换行分隔；空项跳过，分区标题（###）跳过并计数，其余每一项要么认出来、要么进 unknown。 */
export function parseWatchlistText(text: string): ParsedWatchlist {
  const symbols: string[] = []
  const unknown: string[] = []
  let sections = 0
  for (const raw of text.replace(/^﻿/, '').split(/[,\r\n]+/)) {
    const token = raw.trim()
    if (token === '') continue
    if (token.startsWith('###')) {
      sections += 1
      continue
    }
    const colon = token.indexOf(':')
    const prefix = token.slice(0, colon).toLowerCase()
    const venue = colon > 0 ? [...VENUES, SIM_VENUE].find((item) => item.word === prefix) : undefined
    const code = token.slice(colon + 1)
    const ref = venue && CODE.test(code) ? refOfDisplayCode(code, venue.id) : null
    // 整个品种 id（带 .场所）超长的也算认不出：列表存不下它，别让它拖累同一个文件里能导入的
    if (!ref || ref.length > MAX_REF) {
      unknown.push(token)
      continue
    }
    if (!symbols.includes(ref)) symbols.push(ref)
  }
  return { symbols, unknown, sections }
}

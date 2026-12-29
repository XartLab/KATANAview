// SPDX-License-Identifier: AGPL-3.0-only
import { symbolFits } from '@katanaview/market/formula'
import { t } from '@lingui/core/macro'

// 品种的私人笔记（#703，照 TradingView 自选里给品种写的 private text note，2026-10-26 读帮助页「Mastering the TradingView watchlists」：
// 「You can also add a private text note for the symbol, which you can access anytime later」）。纯文本，按品种 id（代码.场所）存，
// 跟账户走（个人偏好），所有工作区共用；自选的右键菜单和图表图例上都能打开。

export const MAX_NOTE_LENGTH = 2000
export const MAX_NOTES = 500

export type SymbolNotes = Record<string, string>

/** 偏好里读回来的笔记：键不是品种代码、值不是文字或超长的丢掉，空的不留。 */
export function decodeSymbolNotes(value: unknown): SymbolNotes {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: SymbolNotes = {}
  for (const [ref, text] of Object.entries(value as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_NOTES) break
    if (ref.trim() === '' || !symbolFits(ref)) continue
    if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_NOTE_LENGTH) continue
    out[ref] = text
  }
  return out
}

/** 写一个品种的笔记：空白的等于删掉。超长、满了回原因。 */
export function writeSymbolNote(notes: SymbolNotes, ref: string, text: string): SymbolNotes | string {
  const symbol = ref.trim()
  if (!symbolFits(symbol)) return t`品种代码长度 1–32`
  if (text.length > MAX_NOTE_LENGTH) return t`笔记最长 ${MAX_NOTE_LENGTH} 个字`
  const { [symbol]: old, ...rest } = notes
  if (text.trim() === '') return old === undefined ? notes : rest
  if (old === undefined && Object.keys(notes).length >= MAX_NOTES)
    return t`笔记满了（最多 ${MAX_NOTES} 个品种），先删几条`
  return old === text ? notes : { ...rest, [symbol]: text }
}

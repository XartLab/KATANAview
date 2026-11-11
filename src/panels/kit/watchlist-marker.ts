// SPDX-License-Identifier: AGPL-3.0-only
import type { FlagColor } from './watchlists'

// 列表的标记：旗标列表画那种颜色的旗；名字以表情开头的画那个表情；其余画名字的第一个字母（大写）。
// 三种标记照 TradingView 自选面板头下面那排圆钮和列表名菜单（用户 2026-11-11 的截图；tradingview.com/chart 未登录只有一个列表，
// 看不到表情与字母标记，这两种照 OpenTrader 的 ListMarker：旗标，否则表情，否则首字母，eee20f8，2026-11-11 读）。
// OpenTrader 的表情是列表上单独存的字段；我们没有这个字段，用名字开头的表情（改名时在名字前面写一个表情就是设标记），不另加存档字段。

export type ListMarker =
  | { kind: 'flag'; color: FlagColor }
  | { kind: 'emoji'; text: string }
  | { kind: 'initial'; text: string }

const firstGrapheme = (name: string): string =>
  new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name)[Symbol.iterator]().next().value?.segment ??
  ''

export function listMarker(list: { name: string; flag?: FlagColor }): ListMarker {
  if (list.flag) return { kind: 'flag', color: list.flag }
  const glyph = firstGrapheme(list.name.trimStart())
  // 数字、# 和 * 也带 Emoji 属性，但它们是字母数字，不当表情；要求带 Extended_Pictographic（真正的图画表情）。
  if (/\p{Extended_Pictographic}/u.test(glyph)) return { kind: 'emoji', text: glyph }
  return { kind: 'initial', text: glyph.toLocaleUpperCase() }
}

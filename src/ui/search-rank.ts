// SPDX-License-Identifier: AGPL-3.0-only

// 可搜索下拉的排序：名字完全相同 > 开头匹配 > 词开头匹配 > 包含 > 按顺序凑得出（模糊）。keywords 里的词（id、别名）按低一档算。
// 分数交给 cmdk 排：行内按分数降序，分组按组里最高分排，所以搜 "RSI" 时叫 RSI 的那一组在最上面、那一行在最上面。

const EXACT = 1
const PREFIX = 0.8
const WORD = 0.6
const INCLUDES = 0.4
const FUZZY = 0.1
const KEYWORD_PENALTY = 0.7

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim()

function rankText(name: string, search: string): number {
  if (name === search) return EXACT
  if (name.startsWith(search)) return PREFIX
  if (name.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(search))) return WORD
  if (name.includes(search)) return INCLUDES
  let at = 0
  for (const char of search) {
    at = name.indexOf(char, at) + 1
    if (at === 0) return 0
  }
  return FUZZY
}

/** `names`：这一项的各个名字（例如中文名、英文名）；`keywords`：id 与别名。0 表示不匹配。 */
export function rankOption(names: readonly string[], keywords: readonly string[], search: string): number {
  const needle = fold(search)
  if (!needle) return 1
  const byName = names.map((name) => rankText(fold(name), needle))
  const byKeyword = keywords.map((word) => rankText(fold(word), needle) * KEYWORD_PENALTY)
  return Math.max(0, ...byName, ...byKeyword)
}

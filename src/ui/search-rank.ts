// SPDX-License-Identifier: AGPL-3.0-only
import { defaultFilter } from 'cmdk'

const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\s-]+/g, ' ')
    .trim()

/** cmdk 用整行（名字、id）和别名决定匹配范围。只把名字命中的项提到对应档，同档沿用 cmdk 的次序。 */
export function rankOption(
  names: readonly string[],
  keywords: string[],
  search: string,
  value = names.join(' '),
): number {
  if (!search.trim()) return 1
  const score = defaultFilter(value, search, keywords)
  if (!score) return 0
  const needle = fold(search)
  let tier = 0
  for (const text of names) {
    const name = fold(text)
    if (name === needle) return 1
    if (name.startsWith(needle)) tier = 2
    else if (tier === 0 && name.replace(/[^\p{L}\p{N}]+/gu, ' ').includes(` ${needle}`)) tier = 1
  }
  return (tier + score) / 3
}

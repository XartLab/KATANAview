// SPDX-License-Identifier: AGPL-3.0-only

// 在图上敲完代码又敲了回车（dialog.enter）：搜索框里自动选中的判断。
// 只认「现在框里的词」就是敲的那 6 位、且第一行代码正好是它（6 位精确命中）；之后词再有任何改动（含退格，哪怕改回原样）就作废；
// 结果还没出来（first 是 null）接着等，出来了不中就作废，留着让用户自己挑。

/** 返回要选中的品种（ref 是它的 id）；'wait' 是还要等结果；null 是不选（作废，不再判）。 */
export function autoEnterTarget(input: {
  /** 图上敲的那一串（dialog.query）。 */
  typed: string
  /** 搜索框里现在的词。 */
  query: string
  /** 敲回车以后用户又改过搜索词。 */
  edited: boolean
  first: { code: string; ref: string } | null
}): { ref: string } | 'wait' | null {
  if (input.edited || input.query !== input.typed || !/^\d{6}$/.test(input.typed)) return null
  if (!input.first) return 'wait'
  return input.first.code === input.typed ? { ref: input.first.ref } : null
}

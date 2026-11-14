// SPDX-License-Identifier: AGPL-3.0-only
// 字号表的档名（@katana-ui/tokens 的 tokens.json 的 type.scale；生成 --text-<档> 变量）。画布取字号、测试对表时用。
export const TEXT_TIERS = [
  'display',
  'title',
  'body',
  'data',
  'caption',
  'micro',
  'lcd',
  'num-sm',
  'display-dense',
  'tag',
  'tag-md',
] as const
export type TextTier = (typeof TEXT_TIERS)[number]

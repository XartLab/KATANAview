// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT）src/window/drawings/overlay/text-edit.tsx，取自 28b5ede（2026-10-22）：
// 文字类图形各自的输入提示（它的 TEXT_PLACEHOLDER）与编辑结果的取舍。

import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import type { DrawingKind } from '@katanaview/chart'

/** 行内编辑框里的提示字，一种文字类图形一句（界面字串中文；OpenTrader 是英文）。 */
export const TEXT_HINTS: Partial<Record<DrawingKind, MessageDescriptor>> = {
  text: msg`文字`,
  note: msg`便签内容`,
  pin: msg`备注`,
  comment: msg`评论`,
  'price-note': msg`价格便签`,
  signpost: msg`路标`,
  callout: msg`标注内容`,
}

export const textHint = (kind: DrawingKind): MessageDescriptor => TEXT_HINTS[kind] ?? TEXT_HINTS.text!

/** 编辑框怎么收场的：Enter / 失焦是确认，Esc 是取消。 */
export type TextEditEnd = 'commit' | 'cancel'

/**
 * 编辑结果对图形做什么。
 * 新落下的图形（created）：照 OpenTrader，Esc 也收下已经打的字；但一个字没打就不留空图形，删掉它（#1038 验收：Esc 取消不留空图形）。
 * 已有的图形：确认改字（没改就不动），Esc 放弃这次改动。
 */
export function textEditResult(
  created: boolean,
  end: TextEditEnd,
  before: string,
  typed: string,
): 'remove' | 'set' | 'keep' {
  if (created) return typed.trim() === '' ? 'remove' : typed === before ? 'keep' : 'set'
  if (end === 'cancel') return 'keep'
  return typed === before ? 'keep' : 'set'
}

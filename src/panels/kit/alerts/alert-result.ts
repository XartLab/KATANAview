// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import type { AlertResult } from '@katanaview/alerts'
import type { ActionResult } from '../types'

/** 告警包给的结果里文字是消息描述符（#1537，包不引 Lingui）：在应用这一侧翻成当前界面语言，没有译文的显示描述符里的中文源文。 */
export function alertActionResult(result: AlertResult): ActionResult {
  if (!result.ok) return { ok: false, message: i18n._(result.message) }
  return {
    ok: true,
    ...(result.message ? { message: i18n._(result.message) } : {}),
    ...(result.id ? { id: result.id } : {}),
  }
}

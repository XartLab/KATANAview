// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'

// 读屏摘要里的标点：随界面语言变（中文全角、英文半角），所以走宏，不在各面板里写死。

/** 同一句里并列的几项。 */
export const joinClauses = (parts: readonly string[]): string => parts.join(t`；`)

/** 两句话接成一段。 */
export const joinSentences = (first: string, second: string): string => `${first}${t`。`}${second}`

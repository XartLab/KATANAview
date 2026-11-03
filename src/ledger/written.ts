// SPDX-License-Identifier: AGPL-3.0-only
import type { Message } from '@katanaview/ledger'
import { translateMessage } from '../i18n/translate-message'

/**
 * 台账里系统自动写的文字（订单备注、资金流水说明）存的是标记（`commentMark` / `noteMark`，消息描述符），显示时按当前界面语言再翻
 * （docs/contributing/i18n.md「新建数据的名字」）。没有标记的是用户自己写的，或旧台账里已经写死的文字，照原样显示。
 */
export const writtenText = (text: string, mark: Message | undefined): string => (mark ? translateMessage(mark) : text)

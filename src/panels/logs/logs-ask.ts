// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { LEVEL_NAMES, sourceLabel, type LogEntry } from '../../logging/log'
import { displayZone } from '../../time/current'
import type { DisplayZone } from '../../time/zone'
import { clock, inZone, orNone, zoneTag } from '../kit/ask-text'

// 日志面板「问 Agent」（#786）：选中的一行写成一段话放进 Agent 对话的输入框。时间写到毫秒（日志行上也是毫秒），正文原样、不截断。
// 级别与来源的名字是日志自己的（日志的文字不翻，见 docs/contributing/i18n.md）。

/** 一条日志的摘要文字；没有选中的行是 null（只打开对话面板）。 */
export function logAskText(entry: LogEntry | null, zone: DisplayZone = displayZone()): string | null {
  if (!entry) return null
  const level = LEVEL_NAMES[entry.level]
  const source = orNone(sourceLabel(entry.source))
  const time = inZone(clock(entry.at, zone, 'millisecond'), zoneTag(zone, entry.at))
  return [t`[日志 #${entry.id}] ${level} · ${source} · ${time}`, orNone(entry.message)].join('\n')
}

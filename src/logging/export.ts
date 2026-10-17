// SPDX-License-Identifier: AGPL-3.0-only
import { LEVEL_NAMES, sourceLabel, type LogEntry } from './log'

// 日志导出的文本（代替 ATAS 的「打开日志目录」，#235）：一行一条，时间用 ISO 8601（UTC），最新的在前，跟面板里一样。

export function exportText(entries: readonly LogEntry[]): string {
  return entries
    .slice()
    .reverse()
    .map(
      (entry) =>
        `${new Date(entry.at).toISOString()}\t${LEVEL_NAMES[entry.level]}\t${sourceLabel(entry.source)}\t${entry.message.replace(/\s*\n\s*/g, ' ')}`,
    )
    .join('\n')
}

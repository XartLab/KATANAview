// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { PanelContext } from '../kit/types'
import { exportText } from '../../logging/export'
import { formatDate, formatTime } from '../../time/format'
import type { DisplayZone } from '../../time/zone'
import {
  LEVEL_NAMES,
  LOG_LEVELS,
  logSources,
  sourceDepth,
  sourceWithin,
  type LogEntry,
  type LogLevel,
} from '../../logging/log'

// 日志面板的纯逻辑（#235）：哪些行显示、列表只画看得见的那一段、自动滚动关着时怎么稳住视线、导出文件。
// 列与表现照 ATAS X 8.0.15 Menu › Help › Logs，2026-10-11 实测（#232）：Time（倒序）、Source、Message，按级别着色。

export const ROW_HEIGHT = 22

// 函数：文字现读，切语言后下一次渲染就是新的（#1536）。
export const levelOptions = (): readonly (readonly [LogLevel, string])[] =>
  LOG_LEVELS.map((level) => [level, LEVEL_NAMES[level]])

/** 来源筛选的选项：「全部来源」加整棵来源树，子来源前面缩进。选一个来源连它下面的子来源一起显示。 */
export const sourceOptions = (): readonly (readonly [string, string])[] => [
  ['all', t`全部来源`],
  ...logSources().map((source): readonly [string, string] => [
    source.id,
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 来源树缩进用的全角空格
    `${'　'.repeat(sourceDepth(source.id))}${source.label}`,
  ]),
]

export type LogFilter = { levels: readonly string[]; source: string; query: string }

/** 筛过的行，最新的在前。搜索只看消息，不分大小写。 */
export function visibleRows(entries: readonly LogEntry[], filter: LogFilter): LogEntry[] {
  const query = filter.query.trim().toLowerCase()
  const rows: LogEntry[] = []
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index]
    if (!filter.levels.includes(entry.level)) continue
    if (filter.source !== 'all' && !sourceWithin(entry.source, filter.source)) continue
    if (query && !entry.message.toLowerCase().includes(query)) continue
    rows.push(entry)
  }
  return rows
}

/**
 * 新行来了，原来最上面的那一行现在排第几：就是上面多出来的行数。找不到（筛选变了、那一行被挤掉了）是 null。
 * 自动滚动关着时，滚动位置加上这个数乘行高，视线就停在原来看的那几行上。
 */
export function addedAbove(rows: readonly LogEntry[], previousNewestId: number | null): number | null {
  if (previousNewestId === null) return null
  const index = rows.findIndex((row) => row.id === previousNewestId)
  return index < 0 ? null : index
}

const stamp = (at: number, zone?: DisplayZone) =>
  `${formatDate(at, zone)}T${formatTime(at, false, zone).replace(/:/g, '-')}`

/** 导出的文件：保留着的全部日志（不受面板上的筛选影响），文件名带导出的时刻。 */
export function exportFile(
  entries: readonly LogEntry[],
  now: number,
  zone?: DisplayZone,
): { name: string; text: string } {
  return { name: `katana-logs-${stamp(now, zone)}.txt`, text: exportText(entries, zone) }
}

/** 现在开着哪几级；顺序固定成由严重到不严重。 */
export const activeLevels = (ctx: PanelContext): LogLevel[] =>
  levelOptions()
    .map(([level]) => level)
    .filter((level) => (ctx.settings.levels as string[]).includes(level))

/** 开关一级：改完仍按由严重到不严重排。 */
export const toggleLevel = (ctx: PanelContext, level: LogLevel) => {
  const on = activeLevels(ctx)
  const next = levelOptions()
    .map(([id]) => id)
    .filter((id) => (id === level ? !on.includes(id) : on.includes(id)))
  ctx.dispatch({ type: 'set', key: 'levels', value: next })
}

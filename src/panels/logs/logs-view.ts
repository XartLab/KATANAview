import type { PanelContext } from '../kit/types'
import { exportText } from '../../logging/export'
import {
  LEVEL_NAMES,
  LOG_LEVELS,
  LOG_SOURCES,
  sourceDepth,
  sourceWithin,
  type LogEntry,
  type LogLevel,
} from '../../logging/log'

// 日志面板的纯逻辑（#235）：哪些行显示、列表只画看得见的那一段、自动滚动关着时怎么稳住视线、导出文件。
// 列与表现照 ATAS X 8.0.15 Menu › Help › Logs，2026-10-11 实测（#232）：Time（倒序）、Source、Message，按级别着色。

export const ROW_HEIGHT = 22
const OVERSCAN = 8

export const LEVEL_OPTIONS: readonly (readonly [LogLevel, string])[] = LOG_LEVELS.map((level) => [
  level,
  LEVEL_NAMES[level],
])

/** 来源筛选的选项：「全部来源」加整棵来源树，子来源前面缩进。选一个来源连它下面的子来源一起显示。 */
export const SOURCE_OPTIONS: readonly (readonly [string, string])[] = [
  ['all', '全部来源'],
  ...LOG_SOURCES.map((source): readonly [string, string] => [
    source.id,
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

/** 滚动区里要画的那一段 [start, end)：看得见的行加上下各几行余量。 */
export function windowRange(scrollTop: number, viewport: number, total: number): { start: number; end: number } {
  const first = Math.floor(scrollTop / ROW_HEIGHT)
  const last = Math.ceil((scrollTop + viewport) / ROW_HEIGHT)
  return { start: Math.max(0, Math.min(total, first - OVERSCAN)), end: Math.max(0, Math.min(total, last + OVERSCAN)) }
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

const stamp = (at: number) =>
  new Date(at)
    .toISOString()
    .replace(/\.\d+Z$/, '')
    .replace(/:/g, '-')

/** 导出的文件：保留着的全部日志（不受面板上的筛选影响），文件名带导出的时刻。 */
export function exportFile(entries: readonly LogEntry[], now: number): { name: string; text: string } {
  return { name: `katana-logs-${stamp(now)}.txt`, text: exportText(entries) }
}

/** 现在开着哪几级；顺序固定成由严重到不严重。 */
export const activeLevels = (ctx: PanelContext): LogLevel[] =>
  LEVEL_OPTIONS.map(([level]) => level).filter((level) => (ctx.settings.levels as string[]).includes(level))

/** 开关一级：改完仍按由严重到不严重排。 */
export const toggleLevel = (ctx: PanelContext, level: LogLevel) => {
  const on = activeLevels(ctx)
  const next = LEVEL_OPTIONS.map(([id]) => id).filter((id) => (id === level ? !on.includes(id) : on.includes(id)))
  ctx.dispatch({ type: 'set', key: 'levels', value: next })
}

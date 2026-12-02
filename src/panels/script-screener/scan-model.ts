// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition } from '@katanaview/alerts'
import type { ScanRow } from '../../connections/research'

// 脚本扫描的条件（M3，#1993；照 TradingView Pine Screener 的过滤胶囊：每个输出一个，运算符 Above / Below / Crosses，比较对象是数值或另一个输出，
// 主会话 2026-11-15 在 tradingview.com/pine-screener/ 实测的描述，见 #1993 评论）。服务交回每个品种最后两根的输出，条件在这里判。纯函数。

export const SCAN_OPS = ['above', 'below', 'crossUp', 'crossDown'] as const
export type ScanOp = (typeof SCAN_OPS)[number]
export type ScanTarget = { kind: 'value'; value: number } | { kind: 'output'; index: number }
/** 第 output 个输出 op target。 */
export type ScanCondition = { output: number; op: ScanOp; target: ScanTarget }

/** 一个输出最多挂几个条件之和：面板设置里存成 JSON，最多 MAX_CONDITIONS 个（同脚本输出的上限 16）。 */
export const MAX_CONDITIONS = 16

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function readTarget(value: unknown): ScanTarget | null {
  if (!isRecord(value)) return null
  if (value.kind === 'value' && typeof value.value === 'number' && Number.isFinite(value.value))
    return { kind: 'value', value: value.value }
  if (value.kind === 'output' && Number.isInteger(value.index) && (value.index as number) >= 0)
    return { kind: 'output', index: value.index as number }
  return null
}

/** 面板设置里存的条件（JSON 文本）；坏的项丢掉（不迁移）。 */
export function parseScanConditions(text: unknown): ScanCondition[] {
  if (typeof text !== 'string') return []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  return raw.slice(0, MAX_CONDITIONS).flatMap((item): ScanCondition[] => {
    if (!isRecord(item) || !Number.isInteger(item.output) || (item.output as number) < 0) return []
    if (!SCAN_OPS.includes(item.op as ScanOp)) return []
    const target = readTarget(item.target)
    return target ? [{ output: item.output as number, op: item.op as ScanOp, target }] : []
  })
}

type Values = { values: readonly (number | null)[]; previous: readonly (number | null)[] }

/** 这一行满不满足条件：上穿是前一根不高于、这一根高于（照 Pine 的 ta.crossover），下穿反过来；缺值算不满足。 */
export function passes(row: Values, condition: ScanCondition): boolean {
  const now = row.values[condition.output] ?? null
  const before = row.previous[condition.output] ?? null
  const target = condition.target
  const level = target.kind === 'value' ? target.value : (row.values[target.index] ?? null)
  const levelBefore = target.kind === 'value' ? target.value : (row.previous[target.index] ?? null)
  if (now === null || level === null) return false
  switch (condition.op) {
    case 'above':
      return now > level
    case 'below':
      return now < level
    case 'crossUp':
      return before !== null && levelBefore !== null && before <= levelBefore && now > level
    case 'crossDown':
      return before !== null && levelBefore !== null && before >= levelBefore && now < level
  }
}

export type ScanHit = Extract<ScanRow, { values: unknown }>

/** 全部条件都满足的行（没有条件就是全部算出值的行）；取不到数据的行单独交回，表下写原因。 */
export function filterScan(rows: readonly ScanRow[], conditions: readonly ScanCondition[]) {
  const hits: ScanHit[] = []
  const failed: Extract<ScanRow, { error: string }>[] = []
  for (const row of rows) {
    if ('error' in row) failed.push(row)
    else if (conditions.every((condition) => passes(row, condition))) hits.push(row)
  }
  return { hits, failed }
}

/**
 * 条件能挂成哪种价位告警：比较对象是数值时，告警按价判（现在只有价位类告警；脚本条件本身挂告警要服务端按根判定，#1991）。
 * 上穿 → above、下穿 → below、高于 → greater、低于 → less；比的是另一个输出时挂不了，返回 null。
 */
export function alertOf(condition: ScanCondition): { condition: AlertCondition; price: number } | null {
  if (condition.target.kind !== 'value') return null
  const map: Record<ScanOp, AlertCondition> = { above: 'greater', below: 'less', crossUp: 'above', crossDown: 'below' }
  return { condition: map[condition.op], price: condition.target.value }
}

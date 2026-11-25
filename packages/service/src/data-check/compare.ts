// SPDX-License-Identifier: AGPL-3.0-only
import type { RecordOf, SchemaName } from '@katanaview/market/wire/standard/records'

// 跨源对比（决策记录 0046）：同一品种同一段，两边都能给的，逐条、逐字段比。
// 默认每个字段都要求逐位相等。允许差只有写在 TOLERANCES 里的才算，每一项必须带依据（basis：单位口径、取整规则、出处），
// 类型上 basis 是必填，单测守着它不是空的；没有依据的差一律算失败，报告里写清差多少。

export type Tolerance = {
  schema: SchemaName | '*'
  /** 字段名，嵌套的用点（hd.ts_event）。 */
  field: string
  /** 允许的最大绝对差（定点整数的单位，1e-9）。 */
  max: bigint
  /** 为什么能差这么多：单位口径、取整规则或出处。必填。 */
  basis: string
}

/**
 * 现在没有允许差：现有的两边对比是「上游新取的」对「仓库里存的」，两边走同一层转换（bars-standard.ts，按 1e-9 取整）与同一套落盘编码，没有取整的来源；
 * 暂定的最后一根不在仓库的覆盖里，不参与对比。以后接第二个上游（通达信本地文件、自定义源）时，有口径差的字段在这里加一项并写依据。
 */
export const TOLERANCES: readonly Tolerance[] = []

export type Difference = { ts: bigint; field: string; a: string; b: string; delta?: bigint }

export type Comparison = {
  onlyA: bigint[]
  onlyB: bigint[]
  /** 超出允许差（或根本没有允许差）的字段。 */
  diffs: Difference[]
  /** 落在允许差里的字段，连同依据（给报告的提示）。 */
  tolerated: { diff: Difference; basis: string }[]
}

type Flat = Map<string, string>

function flatten(value: unknown, prefix: string, out: Flat) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? `${prefix}.${key}` : key, out)
  } else out.set(prefix, typeof value === 'bigint' ? `${value}n` : JSON.stringify(value))
}

const flat = (record: unknown): Flat => {
  const out: Flat = new Map()
  flatten(record, '', out)
  return out
}

const asBigint = (text: string | undefined) => (text?.endsWith('n') ? BigInt(text.slice(0, -1)) : undefined)

/** 两批记录（都按 ts_event 升序、一个时间一条）逐条比。 */
export function compareRecords(
  schema: SchemaName,
  a: readonly RecordOf<SchemaName>[],
  b: readonly RecordOf<SchemaName>[],
  tolerances: readonly Tolerance[] = TOLERANCES,
): Comparison {
  const out: Comparison = { onlyA: [], onlyB: [], diffs: [], tolerated: [] }
  const byB = new Map(b.map((record) => [record.hd.ts_event, record]))
  const seen = new Set<bigint>()
  for (const left of a) {
    const ts = left.hd.ts_event
    const right = byB.get(ts)
    seen.add(ts)
    if (!right) {
      out.onlyA.push(ts)
      continue
    }
    const l = flat(left)
    const r = flat(right)
    for (const field of new Set([...l.keys(), ...r.keys()])) {
      const x = l.get(field)
      const y = r.get(field)
      if (x === y) continue
      const [lx, ry] = [asBigint(x), asBigint(y)]
      const delta = lx !== undefined && ry !== undefined ? lx - ry : undefined
      const diff: Difference = {
        ts,
        field,
        a: x ?? '（没有）',
        b: y ?? '（没有）',
        ...(delta === undefined ? {} : { delta }),
      }
      const rule = tolerances.find((t) => (t.schema === '*' || t.schema === schema) && t.field === field)
      if (rule && delta !== undefined && (delta < 0n ? -delta : delta) <= rule.max)
        out.tolerated.push({ diff, basis: rule.basis })
      else out.diffs.push(diff)
    }
  }
  for (const record of b) if (!seen.has(record.hd.ts_event)) out.onlyB.push(record.hd.ts_event)
  return out
}

const iso = (ns: bigint) => new Date(Number(ns / 1_000_000n)).toISOString().replace('.000Z', 'Z')

/** 对比结果写成报告里的样本行（最多 limit 条）。 */
export function describeComparison(comparison: Comparison, names: { a: string; b: string }, limit: number): string[] {
  const lines: string[] = []
  for (const diff of comparison.diffs)
    lines.push(
      `${iso(diff.ts)} ${diff.field}：${names.a} ${diff.a}，${names.b} ${diff.b}${diff.delta === undefined ? '' : `，差 ${diff.delta}`}`,
    )
  for (const ts of comparison.onlyA) lines.push(`${iso(ts)} 只有${names.a}有`)
  for (const ts of comparison.onlyB) lines.push(`${iso(ts)} 只有${names.b}有`)
  return lines.slice(0, limit)
}

export const totalDifferences = (c: Comparison) => c.diffs.length + c.onlyA.length + c.onlyB.length

// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { DatasetSpec, DatasetTable } from '@katanaview/market/wire/dataset'
import type { Source } from '../ui/Cite'

// 来源角标的来源（#1069）：数与结论句旁边的角标，写的是产出这个数的那一次 query 的来源。
// 同源靠函数链带着走，不为角标另取一次（定时刷新的数据集，两次取数的 asOf 会不一样）：
// - query 取到表时，把这一次的来源登记在这张表的 rows 数组上（WeakMap，按数组本身认；Agent 写在数据模型里的假表登记不上）；
// - transform 的输出继承输入的来源；
// - field 从表里取出一个数时，从同一张表的 rows 读来源，写进数据模型的 /cite/<键>，Headline、Readout 按路径读。
// A2UI 把参数交给函数前会拷一遍对象，但 rows 数组本身原样传到（2026-10-26 在 @a2ui/web_core 0.12.0 上实测）。

/** 一个被引的来源：除了弹层要写的，还带这次取数的参数，「打开原表」用同一份参数开。 */
export type CitedSource = Source & { params: Readonly<Record<string, unknown>> }

const registry = new WeakMap<object, readonly CitedSource[]>()

/** 登记这张表（rows 数组）的来源；返回 rows 本身。 */
export function registerSources<T extends object>(rows: T, sources: readonly CitedSource[]): T {
  registry.set(rows, sources)
  return rows
}

/** 这张表（rows 数组，或带 rows 的表对象）登记过的来源；没登记过的是空。 */
export function sourcesOf(rows: unknown): readonly CitedSource[] {
  if (typeof rows !== 'object' || rows === null) return []
  const direct = registry.get(rows)
  if (direct) return direct
  const inner = (rows as { rows?: unknown }).rows
  return typeof inner === 'object' && inner !== null ? (registry.get(inner) ?? []) : []
}

/** 多个来源合并：同一个数据集、同一份参数只留一个。 */
export function mergeSources(...lists: readonly (readonly CitedSource[])[]): CitedSource[] {
  const seen = new Set<string>()
  const out: CitedSource[] = []
  for (const source of lists.flat()) {
    const key = `${source.kind}:${source.id}:${JSON.stringify(source.params)}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(source)
  }
  return out
}

/** 一次 query 的来源：实际用的提供方（可能是备用来源）、官方与否按数据集声明的、数据时点、字段名按给人看的列名。 */
export function datasetSource(
  spec: DatasetSpec,
  table: Pick<DatasetTable, 'asOf' | 'availableAt' | 'source'>,
  params: Readonly<Record<string, unknown>>,
): CitedSource {
  const fallback = table.source.fallback
  const difference = fallback ? table.source.difference : ''
  return {
    kind: 'dataset',
    id: spec.id,
    name: spec.name,
    provider: table.source.provider,
    // 备用来源的官方与否数据集没有声明：不当官方。
    official: !fallback && spec.origin.official,
    asOf: table.asOf,
    availableAt: table.availableAt,
    fields: spec.fields.map((field) => field.label),
    note: fallback ? t`备用来源，口径差：${difference}` : undefined,
    params,
  }
}

/** 回复里脚注引的数据集：只知道数据集的说明，没有这一次取数，所以没有时点与参数。 */
export function footnoteSource(spec: DatasetSpec): CitedSource {
  return {
    kind: 'dataset',
    id: spec.id,
    name: spec.name,
    provider: spec.origin.provider,
    official: spec.origin.official,
    fields: spec.fields.map((field) => field.label),
    note: t`回复里的脚注不带时点与参数，原表按默认参数打开。`,
    params: {},
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 数据模型 /cite/* 里读出来的值（一个数组的数组，或还没写的 null、undefined）→ 去重的来源清单；不认识的形状丢掉。 */
export function citedFrom(value: unknown): CitedSource[] {
  const flat = (Array.isArray(value) ? value : [value]).flatMap((item) => (Array.isArray(item) ? item : [item]))
  return mergeSources(
    flat.filter(
      (item): item is CitedSource =>
        isRecord(item) && item.kind === 'dataset' && typeof item.id === 'string' && typeof item.name === 'string',
    ),
  )
}

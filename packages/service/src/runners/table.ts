// SPDX-License-Identifier: AGPL-3.0-only
// 运行器与服务之间的约定（#2059，数据集契约见决策记录 0030）：
// - 一个 tool = 一个数据集。tool 的 _meta["katana/dataset"] 写数据集的说明：{ id, name, fields, refresh?, origin? }（字段的名字、类型、单位、角色同 0030）；
//   参数的 JSON Schema 就是 tool 的 inputSchema。服务把它登记成数据集（SourceInfo.datasets）。
// - tool 的返回是一张表：structuredContent（没有就取第一段文本按 JSON 读）= { asOf, availableAt, fields, rows, source? }。
//   fields 是带字段说明的表头（必须跟登记时的字段一一对上，对不上就是运行器改了口径，不静默收），asOf / availableAt 是毫秒 epoch，
//   source 是 { provider, fallback, difference?, incomplete? }，不写就是 { provider: <运行器编号>, fallback: false }。
// - 不合约定的回复一律是 bad_result 带说明，不回空表冒充（决策记录 0005）。
// _meta 的键用 katana/ 前缀：MCP 规范要求 _meta 键带前缀，保留的是第二段为 mcp 或 modelcontextprotocol 的（2026-11-15 读 2025-06-18 版规范）。

import { createHash } from 'node:crypto'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { CN_DATASETS } from '@katanaview/market/wire/cn/datasets'
import { datasetSpecSchema, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { z } from 'zod'
import { RunnerError } from './errors.ts'

export const DATASET_META_KEY = 'katana/dataset'

const metaSchema = datasetSpecSchema.omit({ params: true, refresh: true, origin: true }).extend({
  refresh: datasetSpecSchema.shape.refresh.optional(),
  origin: datasetSpecSchema.shape.origin.optional(),
})

/** 一个 tool 登记出来的数据集：说明 + 取它用的 tool 名。 */
export type RunnerDataset = { spec: DatasetSpec; tool: string }

/** 一个运行器最多登记几个数据集：SourceInfo 的 schema 上限（protocol.ts 的 datasets max 256），超了前端整个丢掉这个数据源，所以装载时就拒绝。 */
export const MAX_DATASETS = 256
/** 一个 tool 的 inputSchema 序列化后最多多大（字节）：它随 SourceInfo 推给每个客户端；起步值（待定，#2063，没有实测）。 */
export const MAX_INPUT_SCHEMA_BYTES = 64 * 1024

/**
 * 非标准数据集编号必须带的扩展前缀：包 id 的小驼峰（demo-pack → demoPack）；编号形状见 market 包 wire/dataset.ts 的 datasetId。
 * 小驼峰丢信息（x-1 与 x1 都是 x1）：包 id 变回去不等于自己时，后面加包 id 的 sha256 前 8 位十六进制，
 * 让两个不同的包不会拿到同一个前缀（复审 #2067）；撞了哈希的另有 host 里跨包查重复兜底。
 */
export function datasetPrefix(packId: string): string {
  const words = packId.split(/[^A-Za-z0-9]+/).filter(Boolean)
  const joined = words
    .map((word, index) => (index === 0 ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1)))
    .join('')
  const camel = /^[a-z]/.test(joined) ? joined : `x${joined}`
  const back = camel.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
  return back === packId ? camel : `${camel}${createHash('sha256').update(packId).digest('hex').slice(0, 8)}`
}

/** 编号属于标准集合（0030，CN_DATASETS）就必须按标准的字段、类型、单位、角色；不属于就必须带扩展前缀，不能冒充标准、也不会撞别的扩展。 */
function checkId(runnerId: string, packId: string, spec: DatasetSpec): void {
  const fail = (why: string) => new RunnerError('bad_result', `Runner ${runnerId} dataset ${spec.id}: ${why}`)
  const standard = CN_DATASETS.find((item) => item.id === spec.id)
  if (!standard) {
    if (!spec.id.startsWith(`${datasetPrefix(packId)}.`))
      throw fail(`a non-standard dataset id must start with "${datasetPrefix(packId)}."`)
    return
  }
  const want = new Map(standard.fields.map((field) => [field.name, field]))
  const same =
    spec.fields.length === want.size &&
    spec.fields.every((field) => {
      const known = want.get(field.name)
      return known !== undefined && known.type === field.type && known.unit === field.unit && known.role === field.role
    })
  if (!same)
    throw fail('it claims a standard dataset but its fields, types, units or roles differ from the standard (0030)')
}

/** 列到的 tool 里挑出数据集；没写 katana/dataset 的 tool 不是数据集，跳过；写了但不合格式、超限、冒充标准的整个失败（说明在哪个 tool）。 */
export function datasetsOf(runnerId: string, packId: string, tools: readonly Tool[]): RunnerDataset[] {
  const found: RunnerDataset[] = []
  for (const tool of tools) {
    const raw = tool._meta?.[DATASET_META_KEY]
    if (raw === undefined) continue
    const where = `Runner ${runnerId} tool ${tool.name.slice(0, 64)}`
    if (found.length >= MAX_DATASETS)
      throw new RunnerError('bad_result', `${where}: more than ${MAX_DATASETS} datasets`)
    if (JSON.stringify(tool.inputSchema).length > MAX_INPUT_SCHEMA_BYTES)
      throw new RunnerError('bad_result', `${where}: inputSchema larger than ${MAX_INPUT_SCHEMA_BYTES} bytes`)
    const meta = metaSchema.safeParse(raw)
    if (!meta.success)
      throw new RunnerError(
        'bad_result',
        `${where}: bad dataset description: ${meta.error.issues[0]?.path.join('.') ?? ''} ${meta.error.issues[0]?.message ?? ''}`,
      )
    const parsed = datasetSpecSchema.safeParse({
      ...meta.data,
      params: tool.inputSchema,
      refresh: meta.data.refresh ?? { kind: 'once' },
      origin: meta.data.origin ?? { provider: runnerId, official: false, note: '' },
    })
    if (!parsed.success)
      throw new RunnerError('bad_result', `${where}: bad dataset description: ${parsed.error.issues[0]?.message ?? ''}`)
    const spec = parsed.data
    checkId(runnerId, packId, spec)
    if (found.some((one) => one.spec.id === spec.id))
      throw new RunnerError('bad_result', `Runner ${runnerId} describes dataset ${spec.id} twice`)
    found.push({ spec, tool: tool.name })
  }
  return found
}

const cell = z.union([z.string(), z.number(), z.boolean(), z.null()])
const tableSchema = z.object({
  asOf: z.number().finite(),
  availableAt: z.number().finite(),
  fields: datasetSpecSchema.shape.fields,
  rows: z.array(z.record(z.string(), cell)),
  source: z
    .object({
      provider: z.string().min(1).max(64),
      fallback: z.boolean(),
      difference: z.string().max(500).optional(),
      incomplete: z.string().max(500).optional(),
    })
    .optional(),
})

const CELL_TYPE = { text: 'string', number: 'number', time: 'number', boolean: 'boolean' } as const

/** tool 的返回换成一张标准表；对不上登记的就抛 bad_result。 */
export function tableOf(runnerId: string, spec: DatasetSpec, result: CallToolResult): DatasetTable {
  const fail = (why: string) => new RunnerError('bad_result', `Runner ${runnerId} dataset ${spec.id}: ${why}`)
  if (result.isError === true) {
    const text = result.content.find((part) => part.type === 'text')
    throw new RunnerError(
      'tool_error',
      `Runner ${runnerId} dataset ${spec.id}: ${text && 'text' in text ? text.text : 'the tool failed'}`,
    )
  }
  let body: unknown = result.structuredContent
  if (body === undefined) {
    const text = result.content.find((part) => part.type === 'text')
    if (!text || !('text' in text)) throw fail('no table in the reply')
    try {
      body = JSON.parse(text.text)
    } catch {
      throw fail('the reply is not a table')
    }
  }
  const parsed = tableSchema.safeParse(body)
  if (!parsed.success)
    throw fail(
      `the reply is not a table (${parsed.error.issues[0]?.path.join('.') ?? ''}: ${parsed.error.issues[0]?.message ?? ''})`,
    )
  const table = parsed.data
  const declared = new Map(spec.fields.map((field) => [field.name, field]))
  const same =
    table.fields.length === declared.size &&
    table.fields.every((field) => {
      const known = declared.get(field.name)
      return known !== undefined && known.type === field.type && known.unit === field.unit && known.role === field.role
    })
  if (!same) throw fail('the fields in the reply differ from the registered description')
  if (table.availableAt < table.asOf) throw fail('availableAt is earlier than asOf')
  for (const [index, row] of table.rows.entries()) {
    for (const key of Object.keys(row))
      if (!declared.has(key)) throw fail(`row ${index} has an undeclared column ${key}`)
    for (const field of spec.fields) {
      const value = row[field.name] ?? null
      if (value !== null && typeof value !== CELL_TYPE[field.type])
        throw fail(`row ${index} column ${field.name} is not ${field.type}`)
    }
  }
  const source = table.source ?? { provider: runnerId, fallback: false }
  if (source.fallback && source.difference === undefined) throw fail('a fallback source must say what differs')
  return {
    dataset: spec.id,
    asOf: table.asOf,
    availableAt: table.availableAt,
    source: source.fallback
      ? {
          provider: source.provider,
          fallback: true,
          difference: source.difference ?? '',
          ...(source.incomplete ? { incomplete: source.incomplete } : {}),
        }
      : { provider: source.provider, fallback: false, ...(source.incomplete ? { incomplete: source.incomplete } : {}) },
    rows: table.rows.map((row) =>
      Object.fromEntries(spec.fields.map((field) => [field.name, row[field.name] ?? null])),
    ),
  }
}

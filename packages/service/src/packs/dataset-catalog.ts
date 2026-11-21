// SPDX-License-Identifier: AGPL-3.0-only
// 数据集目录（#2237）：部件能 `host.query` 的标准数据集有哪些、字段与单位是什么、参数怎么写，机器可读，不用翻服务端代码。
// 两处用：本机服务的 `GET /datasets`（要 token），和 `katana-pack types`（从它生成 TypeScript 类型）。
// 目录列的是标准数据集的定义（编号、名字、参数、字段在 @katanaview/market/wire 里只定义一处，决策记录 0030）：它不随「现在连了哪些数据源」变；
// 一个数据集此刻有没有连接提供，查的时候才知道（没有就抛「没有连接提供」，不回空表冒充）。扩展自带的运行器数据集不在目录里（待做：目录接上运行器登记表）。
import {
  CN_DATASETS,
  CRYPTO_FUNDING,
  CRYPTO_OPEN_INTEREST,
  CRYPTO_TICKERS,
  DATASET_SHAPES,
  FIELD_ROLES,
  FIELD_TYPES,
  MACRO_DATASETS,
  US_SESSIONS,
  describeDataset,
  type DatasetDefinition,
} from '@katanaview/market/wire'
import { WIDGET_DATASET_NAMESPACES } from '@katana/widget-sdk'
import { z } from 'zod'

export const DATASETS_PATH = '/datasets'

/** 目录里一个字段（同 DatasetField；单位照标准定义写明，不猜）。 */
const fieldSchema = z
  .object({
    name: z.string().min(1).max(64),
    label: z.string().min(1).max(100),
    type: z.enum(FIELD_TYPES),
    unit: z.string().min(1).max(32).optional(),
    role: z.enum(FIELD_ROLES),
  })
  .strict()

export const datasetCatalogEntrySchema = z
  .object({
    id: z.string().min(1).max(64),
    name: z.string().min(1).max(100),
    /** 一行代表什么（决策记录 0058）。 */
    shape: z.enum(DATASET_SHAPES),
    /** 数据集编号的第一段（cn、us、crypto、macro）。 */
    namespace: z.string().min(1).max(16),
    /** 数据对应的市场（ISO 10383 市场标识码）；不属于某个交易所的（加密、宏观）是空。 */
    markets: z.array(z.string().regex(/^[A-Z0-9]{4}$/)).max(8),
    /** 参数的 JSON Schema（draft-07，输入形状：带默认值的参数不必给）。 */
    params: z.record(z.string(), z.unknown()),
    fields: z.array(fieldSchema).min(1).max(64),
  })
  .strict()
export type DatasetCatalogEntry = z.infer<typeof datasetCatalogEntrySchema>

export const datasetCatalogSchema = z.object({ datasets: z.array(datasetCatalogEntrySchema) }).strict()
export type DatasetCatalog = z.infer<typeof datasetCatalogSchema>

/**
 * 按命名空间给市场：cn 是 A 股三所（跟 A 股市场包的 markets、cn.snapshot 的 venue 一致），us 是美股两大所（us.sessions 的日历覆盖的常规市场，
 * 照 Alpaca 日历；待核对），加密与宏观不绑交易所。
 */
const MARKETS_BY_NAMESPACE: Readonly<Record<string, readonly string[]>> = {
  cn: ['XSHG', 'XSHE', 'BJSE'],
  us: ['XNYS', 'XNAS'],
}

const DEFINITIONS: readonly DatasetDefinition[] = [
  ...CN_DATASETS,
  ...MACRO_DATASETS,
  CRYPTO_TICKERS,
  CRYPTO_FUNDING,
  CRYPTO_OPEN_INTEREST,
  US_SESSIONS,
]

/** 目录：只列部件查得到的命名空间（WIDGET_DATASET_NAMESPACES，宿主按同一份拦），按编号排序，同一份输入永远同一份输出。 */
let cached: DatasetCatalog | undefined
export function datasetCatalog(): DatasetCatalog {
  cached ??= buildCatalog()
  return cached
}

function buildCatalog(): DatasetCatalog {
  const datasets = DEFINITIONS.filter((definition) => WIDGET_DATASET_NAMESPACES.has(definition.id.split('.')[0] ?? ''))
    .map((definition): DatasetCatalogEntry => {
      // 借 describeDataset 把参数的 zod 转成 JSON Schema（并核对形状对字段的要求）；刷新方式与来源是数据源的事，目录不要。
      const spec = describeDataset(definition, {
        refresh: { kind: 'once' },
        origin: { provider: 'catalog', official: false, note: '' },
      })
      const namespace = definition.id.split('.')[0]!
      return datasetCatalogEntrySchema.parse({
        id: definition.id,
        name: definition.name,
        shape: definition.shape,
        namespace,
        markets: MARKETS_BY_NAMESPACE[namespace] ?? [],
        params: spec.params,
        fields: definition.fields,
      })
    })
    .sort((a, b) => a.id.localeCompare(b.id))
  return { datasets }
}

// ---- 生成 TypeScript 类型 ----

type Schema = {
  type?: string | string[]
  enum?: unknown[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  anyOf?: Schema[]
  oneOf?: Schema[]
  description?: string
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const key = (name: string) => (IDENTIFIER.test(name) ? name : JSON.stringify(name))
/** 单引号字符串字面量（仓库的风格），里面的 \ 与 ' 转义。 */
const literal = (value: unknown) =>
  typeof value === 'string' ? `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'` : JSON.stringify(value)
// 文字放进块注释前，把会提前结束注释的那个符号拆开，并去掉换行。
const comment = (text: string) => text.replaceAll('*/', '* /').replaceAll('\n', ' ')

/** 参数的 JSON Schema 转成 TS 类型：目录里的参数只用到对象、字符串（含 enum）、数、整数、布尔与数组，别的写成 unknown。 */
export function schemaToType(schema: Schema): string {
  if (schema.enum) return schema.enum.map(literal).join(' | ') || 'never'
  const variants = schema.anyOf ?? schema.oneOf
  if (variants) return variants.map(schemaToType).join(' | ')
  switch (schema.type) {
    case 'string':
      return 'string'
    case 'number':
    case 'integer':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'array': {
      const item = schemaToType(schema.items ?? {})
      return item.includes(' ') ? `(${item})[]` : `${item}[]`
    }
    case 'object': {
      const required = new Set(schema.required ?? [])
      const members = Object.entries(schema.properties ?? {}).map(
        ([name, property]) => `${key(name)}${required.has(name) ? '' : '?'}: ${schemaToType(property)}`,
      )
      return members.length ? `{ ${members.join('; ')} }` : '{}'
    }
    default:
      return 'unknown'
  }
}

const CELL_TYPES = { text: 'string', number: 'number', time: 'number', boolean: 'boolean' } as const

/** 目录生成的声明文件：往 `@katana/widget-sdk` 的 KatanaDatasets 里按编号加 { params, row }。同一份目录永远生成同一份文本。 */
export function renderDatasetTypes(catalog: DatasetCatalog): string {
  const lines: string[] = [
    '// Generated by `katana-pack types` from the dataset catalog (GET /datasets on the local service). Do not edit; run the command again to refresh.',
    '// After this file is in your widget sources, `host.query(<id>, <params>)` is typed: the id, its params and the rows it returns.',
    '// Cells are `null` when the upstream has no value; `time` fields are epoch milliseconds; units are in the doc comment of each field.',
    "import '@katana/widget-sdk'",
    '',
    "declare module '@katana/widget-sdk' {",
    '  interface KatanaDatasets {',
  ]
  for (const entry of catalog.datasets) {
    const markets = entry.markets.length ? `; markets: ${entry.markets.join(', ')}` : ''
    lines.push(
      `    /** ${comment(entry.name)} (shape: ${entry.shape}${markets}) */`,
      `    ${literal(entry.id)}: {`,
      `      params: ${schemaToType(entry.params as Schema)}`,
      '      row: {',
    )
    for (const field of entry.fields) {
      const unit = field.unit ? `, unit: ${field.unit}` : ''
      lines.push(
        `        /** ${comment(field.label)} (${field.role}${unit}) */`,
        `        ${key(field.name)}: ${CELL_TYPES[field.type]} | null`,
      )
    }
    lines.push('      }', '    }')
  }
  lines.push('  }', '}', '')
  return lines.join('\n')
}

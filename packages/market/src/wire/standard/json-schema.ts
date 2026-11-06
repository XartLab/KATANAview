// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { RECORD_SCHEMAS, SCHEMA_INFO, SCHEMA_NAMES } from './records.ts'
import { capabilitySchema, DATA_STANDARD_VERSION, recordRequestSchema, subscriptionSchema } from './source.ts'

// 导出 JSON Schema 给外部（插件、别的语言写的源、体检命令）：描述线上形状（64 位整数是十进制字符串）。
// 用 zod 4 自带的转换（z.toJSONSchema，draft-07，取输入形状）；生成的文件在 packages/market/schema/，
// 由 scripts/data-schema.mjs 写出，wire/standard 的测试检查文件与这里的输出一致，改了 schema 没重新生成会红。

const convert = (schema: z.ZodType): Record<string, unknown> => {
  const json = z.toJSONSchema(schema, { target: 'draft-07', io: 'input' }) as Record<string, unknown>
  delete json.$schema
  return json
}

export function dataStandardJsonSchema(): Record<string, unknown> {
  const records = Object.fromEntries(
    SCHEMA_NAMES.map((name) => [
      name,
      {
        ...convert(RECORD_SCHEMAS[name]),
        'x-katana-kind': SCHEMA_INFO[name].kind,
        'x-katana-implemented': SCHEMA_INFO[name].implemented,
      },
    ]),
  )
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'KATANA data interface standard',
    description:
      'Records follow the DBN schema system (databento/dbn, Apache-2.0) with 1e-9 fixed-point integers; ' +
      '64-bit integers are decimal strings on the wire. See docs/architecture/adr/0044-data-interface-standard-v1.md.',
    'x-katana-version': DATA_STANDARD_VERSION,
    definitions: {
      ...records,
      recordRequest: convert(recordRequestSchema),
      subscription: convert(subscriptionSchema),
      capability: convert(capabilitySchema),
    },
  }
}

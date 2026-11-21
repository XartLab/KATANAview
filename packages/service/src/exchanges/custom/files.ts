// SPDX-License-Identifier: AGPL-3.0-only
// 本地文件作为用户源的历史（#2258 第 5 步）：配置顶层的 dir 是目录，records.<schema>.file.path 是它下面的相对路径模板（{code} 换成品种的代码）。
// 只读：只读这个目录下的文件，路径换算之后（含符号链接）必须还在目录里面，品种代码也只许字母数字与 . _ -（config.ts 校验过，这里再核一遍）。
// 格式：dbn（Databento 的二进制，dbn-read.ts）、parquet（hyparquet）、csv（csv-read.ts）；parquet 与 csv 的列照 history 同一套 field_map、formats、constants 映射。
// 整个文件读进内存再按 [start, end) 切：没有流式、没有索引，GB 级的文件会慢也会占内存，这一版没有测，也没设上限（待测，PR 里列了测量票）。
// parquet 里的时间戳类型（Date）转成 ISO 8601（UTC，带 Z），配置的写法用 iso；整数的时间列照常用 epoch_*。

import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { parquetReadObjects } from 'hyparquet'
import { DataSourceError, type RecordRequest } from '@katanaview/market/wire/standard/source'
import { type RecordOf, type SchemaName } from '@katanaview/market/wire/standard/records'
import { UpstreamError } from '../http.ts'
import { parseCsv } from './csv-read.ts'
import type { CustomFileConfig, CustomSourceConfig } from './config.ts'
import { decodeDbn } from './dbn-read.ts'
import { contextOf } from './history.ts'
import { mapRecordRows, type ConfigurableSchema } from './records.ts'

const insideOf = (root: string, path: string) => {
  const rel = relative(root, path)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** 品种的文件在目录里的真实路径；换算之后（含符号链接）跑出目录就是不让读。 */
export async function filePathOf(dir: string, template: string, code: string): Promise<string> {
  if (!/^[A-Za-z0-9._-]+$/.test(code) || code === '.' || code === '..')
    throw new DataSourceError('unknown_instrument', `品种代码 ${code} 不能用在文件名里`)
  const relativePath = template.replaceAll('{code}', code)
  const missing = (error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code
    return new DataSourceError(
      'unavailable',
      code === 'ENOENT'
        ? `目录 ${dir} 里没有文件 ${relativePath}`
        : error instanceof Error
          ? error.message
          : String(error),
    )
  }
  let root: string
  try {
    root = await realpath(resolve(dir))
  } catch (error) {
    throw missing(error)
  }
  const wanted = resolve(root, relativePath)
  if (!insideOf(root, wanted)) throw new DataSourceError('unavailable', `文件路径跑出了目录 ${dir}`)
  let real: string
  try {
    real = await realpath(wanted)
  } catch (error) {
    throw missing(error)
  }
  if (!insideOf(root, real)) throw new DataSourceError('unavailable', `文件的真实位置跑出了目录 ${dir}`)
  return real
}

async function rowsOf(file: CustomFileConfig, path: string): Promise<unknown[]> {
  const bytes = await readFile(path)
  if (file.format === 'csv') return parseCsv(bytes.toString('utf8'), file.delimiter)
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const rows = (await parquetReadObjects({ file: buffer as ArrayBuffer })) as Array<Record<string, unknown>>
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value]),
    ),
  )
}

export async function requestFile<S extends SchemaName>(
  config: CustomSourceConfig,
  schema: ConfigurableSchema,
  file: CustomFileConfig,
  request: RecordRequest<S>,
): Promise<RecordOf<S>[]> {
  const context = contextOf(config, request.instrument)
  if (request.end <= request.start) throw new DataSourceError('bad_request', '终点不晚于起点')
  const path = await filePathOf(config.dir!, file.path, context.symbol)
  let records: RecordOf<SchemaName>[]
  try {
    records =
      file.format === 'dbn'
        ? decodeDbn(await readFile(path), schema, request.instrument)
        : mapRecordRows(schema, context, await rowsOf(file, path), {
            field_map: file.field_map,
            formats: file.formats,
            constants: file.constants,
          })
  } catch (error) {
    if (error instanceof UpstreamError) throw new DataSourceError('unavailable', error.message)
    if (error instanceof DataSourceError) throw error
    throw new DataSourceError('unavailable', error instanceof Error ? error.message : String(error))
  }
  const inWindow = records
    .map((record, index) => ({ record, index }))
    .filter(({ record }) => record.hd.ts_event >= request.start && record.hd.ts_event < request.end)
    .sort((a, b) =>
      a.record.hd.ts_event === b.record.hd.ts_event
        ? a.index - b.index
        : a.record.hd.ts_event < b.record.hd.ts_event
          ? -1
          : 1,
    )
    .map(({ record }) => record)
  return (request.limit === undefined ? inWindow : inWindow.slice(0, request.limit)) as RecordOf<S>[]
}

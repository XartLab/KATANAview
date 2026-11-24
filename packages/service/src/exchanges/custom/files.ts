// SPDX-License-Identifier: AGPL-3.0-only
// 本地文件作为用户源的历史（#2258 第 5 步）：配置顶层的 dir 是目录，records.<schema>.file.path 是它下面的相对路径模板（{code} 换成品种的代码）。
// 只读：只读这个目录下的文件，路径换算之后（含符号链接）必须还在目录里面，品种代码也只许字母数字与 . _ -（config.ts 校验过，这里再核一遍）。
// 每次读都按 file-access.ts 再判一遍 dir（保存之后目录、链接都可能变），解开链接后的文件还要扩展名对上格式、目录里那一段没有点开头的目录或文件。
// 检查与读取之间文件可能被换掉（换成指向目录外的链接）：先打开，再核对打开的就是现在路径解出来的那个文件（同一个设备号与文件号），读的是打开的句柄。
// 剩下的口子是硬链接：目录里一个指向目录外文件的硬链接，按路径怎么判都在目录里（建它要有目录的写权限，且在同一个卷上）。
// 格式：dbn（Databento 的二进制，dbn-read.ts）、parquet（hyparquet）、csv（csv-read.ts）；parquet 与 csv 的列照 history 同一套 field_map、formats、constants 映射。
// 整个文件读进内存再按 [start, end) 切：没有流式、没有索引，GB 级的文件会慢也会占内存。大小有临时上限（MAX_FILE_BYTES），合理值待测（#2261）。
// parquet 里的时间戳类型（Date）转成 ISO 8601（UTC，带 Z），配置的写法用 iso；整数的时间列照常用 epoch_*。

import { constants as bufferConstants } from 'node:buffer'
import { open, realpath, stat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { parquetReadObjects } from 'hyparquet'
import { DataSourceError, type RecordRequest } from '@katanaview/market/wire/standard/source'
import { type RecordOf, type SchemaName } from '@katanaview/market/wire/standard/records'
import { UpstreamError } from '../http.ts'
import { parseCsv } from './csv-read.ts'
import type { CustomFileConfig, CustomSourceConfig } from './config.ts'
import { decodeDbn } from './dbn-read.ts'
import {
  FILE_EXTENSIONS,
  hasFileExtension,
  hiddenPart,
  localDirPolicy,
  unsafeDir,
  within,
  type FileFormat,
} from './file-access.ts'
import { contextOf } from './history.ts'
import { mapRecordRows, type ConfigurableSchema } from './records.ts'

/**
 * 整读一个文件的临时上限（字节；待定，合理值待测 #2261）：csv 要整个解成一个字符串，V8 单个字符串最长 buffer.constants.MAX_STRING_LENGTH
 * （64 位上 2^29 - 24，约 512 MiB；UTF-8 的字节数不少于字符数，不超过它的文件一定解得成一个字符串）。先拿它当所有格式的上限，
 * 免得整读一个 GB 级的文件把服务撑爆。
 */
export const MAX_FILE_BYTES = bufferConstants.MAX_STRING_LENGTH

/** path 在 root 里面（不是 root 本身）。 */
const insideOf = (root: string, path: string) => relative(root, path) !== '' && within(root, path)

export type FilePaths = {
  /** dir 解开链接后的样子。 */
  root: string
  /** 模板换上代码后在 root 下的路径（没解链接）。 */
  wanted: string
  /** wanted 解开链接后的样子（检查过：在 root 里、扩展名对、没有点开头的一段）。 */
  real: string
}

/** 品种的文件在目录里的路径；dir 不能给、换算之后（含符号链接）跑出目录、扩展名不对、落在点开头的目录里，都不让读。 */
export async function filePathOf(
  dir: string,
  template: string,
  code: string,
  format: FileFormat,
  protectedDirs: readonly string[] = [],
): Promise<FilePaths> {
  if (!/^[A-Za-z0-9._-]+$/.test(code) || code === '.' || code === '..')
    throw new DataSourceError('unknown_instrument', `品种代码 ${code} 不能用在文件名里`)
  const reason = unsafeDir(dir, localDirPolicy(protectedDirs))
  if (reason) throw new DataSourceError('unavailable', `${dir} 不能用作本地文件源的目录（${reason}）`)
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
  const hidden = hiddenPart(relative(root, real))
  if (hidden !== null)
    throw new DataSourceError('unavailable', `${relativePath} 的真实位置在点开头的 ${hidden} 里，不读`)
  if (!hasFileExtension(real, format))
    throw new DataSourceError(
      'unavailable',
      `${relativePath} 的真实位置 ${relative(root, real)} 的扩展名不是 ${FILE_EXTENSIONS[format].join('、')}，不读`,
    )
  return { root, wanted, real }
}

/** 打开 real 读出来；打开之后核对打开的就是现在 wanted 解出来的那个文件，大小不超过 maxBytes。 */
export async function readVerified(paths: FilePaths, maxBytes: number = MAX_FILE_BYTES): Promise<Buffer> {
  const handle = await open(paths.real, 'r')
  try {
    const opened = await handle.stat({ bigint: true })
    const now = await realpath(paths.wanted).catch(() => null)
    const current = now === paths.real ? await stat(now, { bigint: true }).catch(() => null) : null
    if (!current || current.dev !== opened.dev || current.ino !== opened.ino)
      throw new DataSourceError('unavailable', `${relative(paths.root, paths.wanted)} 在检查之后变了，不读`)
    if (opened.size > BigInt(maxBytes))
      throw new DataSourceError(
        'unavailable',
        `${relative(paths.root, paths.wanted)} 有 ${opened.size} 字节，超过这一版整个读进来的上限 ${maxBytes} 字节（#2261）`,
      )
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

async function rowsOf(file: CustomFileConfig, bytes: Buffer): Promise<unknown[]> {
  if (file.format === 'csv') return parseCsv(bytes.toString('utf8'), file.delimiter)
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const rows = (await parquetReadObjects({ file: buffer as ArrayBuffer })) as Array<Record<string, unknown>>
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value]),
    ),
  )
}

export type FileReadOptions = {
  /** 不许当 dir 的目录（本服务的数据目录，file-access.ts）。 */
  protectedDirs?: readonly string[]
  /** 整读的上限（字节），不给是 MAX_FILE_BYTES。 */
  maxBytes?: number
}

export async function requestFile<S extends SchemaName>(
  config: CustomSourceConfig,
  schema: ConfigurableSchema,
  file: CustomFileConfig,
  request: RecordRequest<S>,
  options: FileReadOptions = {},
): Promise<RecordOf<S>[]> {
  const context = contextOf(config, request.instrument)
  if (request.end <= request.start) throw new DataSourceError('bad_request', '终点不晚于起点')
  const paths = await filePathOf(config.dir!, file.path, context.symbol, file.format, options.protectedDirs)
  let records: RecordOf<SchemaName>[]
  try {
    const bytes = await readVerified(paths, options.maxBytes)
    records =
      file.format === 'dbn'
        ? decodeDbn(bytes, schema, request.instrument)
        : mapRecordRows(schema, context, await rowsOf(file, bytes), {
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

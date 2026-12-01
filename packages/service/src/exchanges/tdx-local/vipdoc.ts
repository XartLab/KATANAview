// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信目录（vipdoc）的访问：校验用户填的路径、按记录读文件。只读；每次读都看文件现在的大小，所以通达信客户端写了新数据下一次就读得到
// （「按文件修改时间重读」：不留解析好的柱，没有要失效的缓存，只有目录扫描按文件的修改时间与大小记结果，见 directory.ts）。
// 文件是定长记录、按时间升序，所以用二分在文件里找区间，只读要的那一段：一个 10 年的 1 分钟文件有 240 万条（77 MB），一次翻页不该读整份。

import { open, readdir, stat, access, constants, type FileHandle } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { WireError } from '@katanaview/market/wire/protocol'
import { type Message } from '@katanaview/market/wire/message'
import { FormatError, RECORD_SIZE } from './format.ts'

/** 路径的问题：invalid 写得不对（空、不是绝对路径）、not_found 不存在或不是文件夹、permission 没权限、not_vipdoc 不像 vipdoc。 */
export type PathProblemCode = 'invalid' | 'not_found' | 'permission' | 'not_vipdoc'

export class PathProblem extends Error {
  readonly code: PathProblemCode
  readonly text: Message
  constructor(code: PathProblemCode, text: Message, detail: string) {
    super(detail)
    this.name = 'PathProblem'
    this.code = code
    this.text = text
  }
}

const VENUE_DIRS = ['sh', 'sz', 'bj'] as const
/** 路径最长 4096 字节（Linux PATH_MAX）；Windows 的 260 更短，这里只防请求体里塞进离谱的东西。 */
const MAX_PATH = 4096

/** 文件夹里有没有 sh|sz|bj/lday：vipdoc 的特征，三个交易所至少有一个。 */
async function hasDailyFolders(root: string): Promise<boolean> {
  for (const prefix of VENUE_DIRS) {
    try {
      if ((await stat(join(root, prefix, 'lday'))).isDirectory()) return true
    } catch {
      // 没有这个交易所的文件夹（没下载过）：看下一个
    }
  }
  return false
}

const isCode = (error: unknown, ...codes: string[]) =>
  typeof (error as NodeJS.ErrnoException)?.code === 'string' && codes.includes((error as NodeJS.ErrnoException).code!)

/**
 * 校验用户填的路径，返回 vipdoc 文件夹的绝对路径。填的是通达信安装目录（里面有 vipdoc）也认，往里走一层。
 * 存不存在、有没有权限、像不像 vipdoc 都在这里查，查不过抛 PathProblem 带原因，不回空。
 */
export async function resolveVipdoc(input: string): Promise<string> {
  const given = input.trim()
  if (given === '' || given.length > MAX_PATH || given.includes('\0') || !isAbsolute(given))
    throw new PathProblem(
      'invalid',
      /*i18n*/ { id: 'service.tdxLocal.pathInvalid', message: '请填 vipdoc 文件夹的完整路径（从盘符或 / 起）' },
      'path must be absolute',
    )
  let root = given
  try {
    if (!(await stat(root)).isDirectory())
      throw new PathProblem(
        'not_found',
        /*i18n*/ { id: 'service.tdxLocal.notFolder', message: '这个路径不是文件夹' },
        `${root} is not a directory`,
      )
    await access(root, constants.R_OK | constants.X_OK)
    if (!(await hasDailyFolders(root))) {
      const inner = join(root, 'vipdoc')
      if ((await stat(inner).catch(() => null))?.isDirectory()) root = inner
    }
  } catch (error) {
    if (error instanceof PathProblem) throw error
    if (isCode(error, 'ENOENT', 'ENOTDIR'))
      throw new PathProblem(
        'not_found',
        /*i18n*/ { id: 'service.tdxLocal.pathMissing', message: '这个路径不存在' },
        `${root} does not exist`,
      )
    if (isCode(error, 'EACCES', 'EPERM'))
      throw new PathProblem(
        'permission',
        /*i18n*/ { id: 'service.tdxLocal.noPermission', message: '没有权限读这个文件夹' },
        `${root} is not readable`,
      )
    throw error
  }
  if (!(await hasDailyFolders(root)))
    throw new PathProblem(
      'not_vipdoc',
      /*i18n*/ {
        id: 'service.tdxLocal.notVipdoc',
        message:
          '这个文件夹里没有 sh、sz、bj 下的 lday 文件夹，不像是通达信的 vipdoc；通达信要先做一次「盘后数据下载」',
      },
      `${root} has no sh|sz|bj/lday`,
    )
  return root
}

/** 一个文件夹里的文件名（只要名字；读不了抛带原因的 PathProblem）。 */
export async function listNames(folder: string): Promise<string[]> {
  try {
    return await readdir(folder)
  } catch (error) {
    if (isCode(error, 'ENOENT', 'ENOTDIR')) return []
    throw error
  }
}

/** 一个打开的记录文件：count 是记录条数，read(from, to) 读第 from 到 to − 1 条的原始字节。 */
export type Records = {
  readonly count: number
  read(from: number, to: number): Promise<Buffer>
}

/** 文件系统的错误换成给人看的原因（文件名写进去）。不是文件系统的错误原样抛。 */
export function fileError(error: unknown, file: string): unknown {
  if (error instanceof WireError) return error
  if (error instanceof FormatError)
    return new WireError('source_error', error.message, { code: 'error', text: error.message })
  if (isCode(error, 'ENOENT', 'ENOTDIR'))
    return new WireError(
      'not_found',
      `本地通达信目录里没有这个文件：${file}（通达信的「盘后数据下载」里要选上这个周期的数据）`,
    )
  if (isCode(error, 'EACCES', 'EPERM'))
    return new WireError('source_error', `没有权限读 ${file}`, {
      code: 'error',
      text: /*i18n*/ { id: 'service.tdxLocal.fileNoPermission', message: '没有权限读通达信的行情文件' },
    })
  return error
}

/** 打开一个记录文件跑 fn，跑完关掉。长度不是 32 的整数倍就是文件不完整（或客户端正在写），报出来，不读半条。 */
export async function withRecords<T>(path: string, fn: (records: Records) => Promise<T>): Promise<T> {
  let handle: FileHandle | null = null
  try {
    handle = await open(path, 'r')
    const { size } = await handle.stat()
    if (size % RECORD_SIZE !== 0)
      throw new FormatError(
        `${path}：文件长度 ${size} 不是 ${RECORD_SIZE} 的整数倍，文件可能不完整（通达信正在写入，或下载中断过），稍后再试或重新下载`,
      )
    const file = handle
    return await fn({
      count: size / RECORD_SIZE,
      async read(from, to) {
        const length = (to - from) * RECORD_SIZE
        const buffer = Buffer.alloc(length)
        let done = 0
        while (done < length) {
          const { bytesRead } = await file.read(buffer, done, length - done, from * RECORD_SIZE + done)
          if (bytesRead === 0) throw new FormatError(`${path}：读到一半文件变短了`)
          done += bytesRead
        }
        return buffer
      },
    })
  } catch (error) {
    throw fileError(error, path)
  } finally {
    await handle?.close()
  }
}

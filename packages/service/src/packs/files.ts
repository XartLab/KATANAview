// SPDX-License-Identifier: AGPL-3.0-only
// 读扩展包里的文件：只许包目录以内（#2057）。路径是相对的、不含 ..，解开符号链接后仍在包目录里；
// 开发时用 link: 装的包，目录本身是符号链接，所以比的是两边都解开后的真实路径。
import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { PackError, type PackFiles } from './types.ts'

/** 单个文件最大字节数：声明与帮助文档是几 KB 到几百 KB，WASM 指标脚本是几百字节（0036 实测 212 字节）；4 MiB 同 0036 的内存页上限，待测量票校准。 */
export const MAX_PACK_FILE_BYTES = 4 * 1024 * 1024

export function packFiles(packDir: string): PackFiles {
  async function read(path: string): Promise<Buffer> {
    if (path === '' || isAbsolute(path)) throw new PackError(`文件路径要写成相对包目录的路径：${path || '(空)'}`)
    const target = resolve(packDir, path)
    const inside = (candidate: string) => {
      const rel = relative(packDir, candidate)
      return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..')
    }
    if (!inside(target)) throw new PackError(`文件路径出了包目录：${path}`)
    let real: string
    try {
      real = await realpath(target)
    } catch {
      throw new PackError(`包里没有这个文件：${path}`)
    }
    if (!inside(real)) throw new PackError(`文件是指到包目录外的符号链接：${path}`)
    const bytes = await readFile(real)
    if (bytes.length > MAX_PACK_FILE_BYTES)
      throw new PackError(`文件太大（${bytes.length} 字节，上限 ${MAX_PACK_FILE_BYTES}）：${path}`)
    return bytes
  }
  return {
    readText: async (path) => (await read(path)).toString('utf8'),
    readBytes: async (path) => new Uint8Array(await read(path)),
  }
}

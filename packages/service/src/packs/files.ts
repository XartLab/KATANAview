// SPDX-License-Identifier: AGPL-3.0-only
// 读扩展包里的文件：只许包目录以内（#2057）。路径是相对的、不含 ..，解开符号链接后仍在包目录里；
// 开发时用 link: 装的包，目录本身是符号链接，所以比的是两边都解开后的真实路径。
// 先 stat 再读：不是普通文件或超过上限的，一个字节都不读（第三方来源，不能让一个大文件撑爆服务进程）。
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { LIMITS } from './limits.ts'
import { PackError, type PackFiles } from './types.ts'

export function packFiles(packDir: string): PackFiles {
  const inside = (candidate: string) => {
    const rel = relative(packDir, candidate)
    // 按路径段判断：包里名为「..help」的文件是合法的，「..」本身才是上一级。
    return rel !== '' && !isAbsolute(rel) && !rel.split(sep).includes('..')
  }
  async function locate(path: string): Promise<{ real: string; size: number }> {
    if (path === '' || isAbsolute(path)) throw new PackError(`文件路径要写成相对包目录的路径：${path || '(空)'}`)
    const target = resolve(packDir, path)
    if (!inside(target)) throw new PackError(`文件路径出了包目录：${path}`)
    let real: string
    try {
      real = await realpath(target)
    } catch {
      throw new PackError(`包里没有这个文件：${path}`)
    }
    if (!inside(real)) throw new PackError(`文件是指到包目录外的符号链接：${path}`)
    const info = await stat(real)
    if (!info.isFile()) throw new PackError(`不是普通文件：${path}`)
    if (info.size > LIMITS.fileBytes)
      throw new PackError(`文件太大（${info.size} 字节，上限 ${LIMITS.fileBytes}）：${path}`)
    return { real, size: info.size }
  }
  async function read(path: string): Promise<Buffer> {
    const { real, size } = await locate(path)
    const handle = await open(real, 'r')
    try {
      // 多读一个字节：stat 之后文件被换大了也不会超限。
      const buffer = Buffer.alloc(size + 1)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      if (bytesRead > size) throw new PackError(`文件在读的时候变大了：${path}`)
      return buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  }
  return {
    readText: async (path) => (await read(path)).toString('utf8'),
    readBytes: async (path) => new Uint8Array(await read(path)),
    resolve: async (path) => (await locate(path)).real,
    async hash(path) {
      const { real } = await locate(path)
      const digest = createHash('sha256')
      for await (const chunk of createReadStream(real)) digest.update(chunk as Buffer)
      return digest.digest('hex')
    },
  }
}

// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信的设置：vipdoc 的路径，存在服务数据目录下的 tdx-local.json（{"path": "..."}，用户填的路径校验过、解析成 vipdoc 文件夹之后存）。
// 没有数据目录（开发入口没设 KATANA_DATA_DIR）只存在内存里，重启就没了。读不了或格式不对的文件当没配，记日志，不拦服务启动。

import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export type TdxLocalSettings = {
  path(): string | null
  /** 读数据目录里的设置（启动时调一次）。 */
  load(): Promise<void>
  save(path: string): Promise<void>
  clear(): Promise<void>
}

export function createSettings(options: {
  dataDir?: string
  log?: (message: string, error?: unknown) => void
}): TdxLocalSettings {
  const file = options.dataDir ? join(options.dataDir, 'tdx-local.json') : null
  let path: string | null = null
  return {
    path: () => path,
    async load() {
      if (!file) return
      let text: string
      try {
        text = await readFile(file, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
        options.log?.('tdx-local.json could not be read', error)
        return
      }
      try {
        const value = (JSON.parse(text) as { path?: unknown } | null)?.path
        if (typeof value === 'string' && value !== '') path = value
        else options.log?.('tdx-local.json has no path')
      } catch (error) {
        options.log?.('tdx-local.json is not valid JSON', error)
      }
    },
    async save(next) {
      if (file) {
        await mkdir(options.dataDir!, { recursive: true })
        await writeFile(`${file}.tmp`, `${JSON.stringify({ path: next })}\n`)
        await rename(`${file}.tmp`, file)
      }
      path = next
    },
    async clear() {
      if (file) await rm(file, { force: true })
      path = null
    },
  }
}

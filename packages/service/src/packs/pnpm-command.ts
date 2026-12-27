// SPDX-License-Identifier: AGPL-3.0-only
// 不经 shell 起 pnpm。Windows 上用 npm 装的 pnpm 只有 .cmd 外壳，execFile 起不动（spawn pnpm ENOENT，#3168）；
// 打开 shell 会把用户给的安装来源交给 cmd 解释，所以改成找到外壳背后的 JS 入口，用 Node 跑。
// 桌面版的 process.execPath 是 Electron、网页版单文件的是程序自己，都不能当 Node 用，这时用 PATH 上的 node.exe。

import { existsSync } from 'node:fs'
import { win32 } from 'node:path'

/** npm 全局安装和 corepack 放 pnpm 入口的位置，相对外壳所在目录。 */
const ENTRIES = [
  'node_modules/pnpm/bin/pnpm.mjs',
  'node_modules/pnpm/bin/pnpm.cjs',
  'node_modules/corepack/dist/pnpm.js',
]

export type PnpmCommand = { command: string; args: string[] }

export function pnpmCommand(
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
  execPath: string = process.execPath,
): PnpmCommand {
  if (platform === 'win32') {
    const dirs = (env.Path ?? env.PATH ?? '').split(';').filter(Boolean)
    const node =
      win32.basename(execPath).toLowerCase() === 'node.exe'
        ? execPath
        : dirs.map((dir) => win32.join(dir, 'node.exe')).find(exists)
    for (const dir of dirs) {
      if (exists(win32.join(dir, 'pnpm.exe'))) break
      if (!exists(win32.join(dir, 'pnpm.cmd'))) continue
      const entry = ENTRIES.map((path) => win32.join(dir, path)).find(exists)
      if (entry && node) return { command: node, args: [entry, ...args] }
    }
  }
  return { command: 'pnpm', args: [...args] }
}

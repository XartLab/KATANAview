// SPDX-License-Identifier: AGPL-3.0-only
// 不经 shell 起 pnpm。Windows 上用 npm 装的 pnpm 只有 .cmd 外壳，execFile 起不动（spawn pnpm ENOENT，#3168）；
// 打开 shell 会把用户给的安装来源交给 cmd 解释，所以改成找到外壳背后的 JS 入口，用当前的 Node 跑。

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
): PnpmCommand {
  if (platform === 'win32') {
    for (const dir of (env.Path ?? env.PATH ?? '').split(';').filter(Boolean)) {
      if (exists(win32.join(dir, 'pnpm.exe'))) break
      if (!exists(win32.join(dir, 'pnpm.cmd'))) continue
      const entry = ENTRIES.map((path) => win32.join(dir, path)).find(exists)
      if (entry) return { command: process.execPath, args: [entry, ...args] }
    }
  }
  return { command: 'pnpm', args: [...args] }
}

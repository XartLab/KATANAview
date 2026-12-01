// SPDX-License-Identifier: AGPL-3.0-only
// 随应用发的内置扩展包放在哪（决策记录 0055，#2058）：一个目录，下面一个子目录一个包（跟装进数据目录的包同一种格式，走同一条装载路径）。
// 找的次序：环境变量 KATANA_BUILTIN_PACKS；源码里是 packages/service/builtin-packs；
// 打包后（桌面版 dist/service.cjs、网页版的可执行文件）是它旁边的 builtin-packs（桌面版的 scripts/build.mjs 与网页版的 scripts/package-web.mjs 负责拷过去）。
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const BUILTIN_PACKS_ENV = 'KATANA_BUILTIN_PACKS'

/** 源码所在的目录：ESM 用 import.meta.url；打成 CommonJS 后 import.meta 没有 url，用 __dirname。 */
function here(): string | null {
  try {
    if (typeof import.meta.url === 'string' && import.meta.url !== '') return dirname(fileURLToPath(import.meta.url))
  } catch {
    // 落到 __dirname
  }
  return typeof __dirname === 'string' ? __dirname : null
}

/** 内置包目录；一个候选都不存在返回 null（那就没有内置包，不报错：装载层照常起）。 */
export function builtinPacksDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env[BUILTIN_PACKS_ENV]?.trim()
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null
  const base = here()
  const candidates = [
    ...(base ? [join(base, '..', '..', 'builtin-packs'), join(base, 'builtin-packs')] : []),
    join(dirname(process.execPath), 'builtin-packs'),
  ]
  return candidates.find((path) => existsSync(path)) ?? null
}

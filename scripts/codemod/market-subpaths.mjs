// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm codemod:market-subpaths`（#2248）：把仓库里 `@katanaview/market` 根出口的引入，改成按模块的子路径
// （`@katanaview/market/with-derivatives`、`.../rules`、`.../wire/message`……，跟 packages/market/src/ 下的文件路径一一对应）。
// 为什么：根出口是一串 `export *`，引了它的 178 个文件都算依赖市场包下每一个文件（含经 with-derivatives 进来的 wire/crypto），
// 改一个文件 `vitest related` 就挑出几百个单测（#2233、#2248 的表）；并行的 PR 也更容易互相冲突。按模块引，依赖才只剩真正用到的那几个文件。
// 依赖规则 `no-market-barrel`（.dependency-cruiser.cjs）禁止再引根出口，它只留给仓库外的使用方（发布到 npm 的 `.`）。
// 别的 PR 合进来以后又带来了根出口的引入：在合并后的分支上跑一遍这个命令，再 `pnpm exec vp check --fix`，冲突的 import 行就解了。
//
// 做法与保留、不碰的写法见 barrel-subpaths.mjs（共用部分，wire-subpaths.mjs 也用它）。
// 根出口自己 `export … from '@katanaview/chart/datafeed'` 的那几个行情类型已挪到 src/datafeed.ts，所以它们也有自己的模块。
// 用法：node scripts/codemod/market-subpaths.mjs [--check]   --check 只列要改的文件，有就退出码 1，不写文件
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { exportedNames as exportedNamesOf, report, rewriteRepo } from './barrel-subpaths.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC_DIR = join(ROOT, 'packages/market/src')
const BARREL = '@katanaview/market'

/** 根出口对外导出的名字 → 声明它的模块（相对 packages/market/src、不带 .ts，如 `with-derivatives`、`wire/message`）。 */
export function marketNames(read = (path) => readFileSync(join(SRC_DIR, path), 'utf8')) {
  return exportedNamesOf('index.ts', read)
}

export function run({ check = false, root = ROOT } = {}) {
  return rewriteRepo({ barrel: BARREL, names: marketNames(), root, check })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  report(run({ check }), check)
}

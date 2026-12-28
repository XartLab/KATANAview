// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm codemod:wire-subpaths`（#2233）：把仓库里 `@katanaview/market/wire` 总出口的引入，改成按模块的子路径
// （`@katanaview/market/wire/dataset`、`.../cn/pools`……，跟 packages/market/src/wire/ 下的文件路径一一对应）。
// 为什么：总出口是几十个 `export *`，引了它的 294 个文件都算依赖 wire 下的每一个文件，改一个文件 `vitest related` 就挑出几乎所有单测（#2232 的表）；
// 并行的 PR 也更容易互相冲突。按模块引，依赖才只剩真正用到的那几个文件。依赖规则 `no-wire-barrel`（.dependency-cruiser.cjs）禁止再引总出口。
// 别的 PR 合进来以后又带来了总出口的引入：在合并后的分支上跑一遍这个命令，再 `pnpm exec vp check --fix`，冲突的 import 行就解了。
//
// 做法与保留、不碰的写法见 barrel-subpaths.mjs（共用部分，市场包根出口的 market-subpaths.mjs 也用它）。
// 这里不碰 `import * as wire from …`（要整个出口的名字表，例如 src/connections/sources/dataset-names.test.ts）。
// 用法：node scripts/codemod/wire-subpaths.mjs [--check]   --check 只列要改的文件，有就退出码 1，不写文件
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  exportedNames as exportedNamesOf,
  parseSpecifiers,
  report,
  rewriteRepo,
  rewriteSource as rewriteSourceOf,
} from './barrel-subpaths.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const WIRE_DIR = join(ROOT, 'packages/market/src/wire')
const BARREL = '@katanaview/market/wire'

export { parseSpecifiers }

/** wire 下某个文件对外导出的名字 → 声明它的模块（相对 wire 目录、不带 .ts，如 `cn/pools`）。 */
export function exportedNames(file, read = (path) => readFileSync(join(WIRE_DIR, path), 'utf8')) {
  return exportedNamesOf(file, read)
}

/** 改写一个文件的文本：总出口的 import / export-from 按名字所属模块拆成几行。names 是 exportedNames('index.ts') 的结果。 */
export function rewriteSource(text, names, file) {
  return rewriteSourceOf(text, names, BARREL, file)
}

export function run({ check = false, root = ROOT } = {}) {
  return rewriteRepo({ barrel: BARREL, names: exportedNames('index.ts'), root, check })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  report(run({ check }), check)
}

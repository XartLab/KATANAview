// SPDX-License-Identifier: AGPL-3.0-only
// 设计系统包的门禁（`pnpm lint:ds`，#1862）：
// 0. 文档站的属性表数据 gallery/props.generated.json 要是最新的（`docs-props.mjs --check`，#1902）：改了组件的 props 类型或 JSDoc 没重新生成就红。
// 1. packages/ui/design-system/ 要和代码对得上（`ds-build.mjs --check`：重新生成到内存里比对，不一样就红）。这一步不依赖外部工具，永远跑。
// 2. 覆盖表（ui-coverage.mjs --check，#1870）：设计稿每张卡有映射、落点存在、coverage.md 是最新的。
// 3. design-pipeline 的 `design-system check` 要 0 条：环境变量 DESIGN_PIPELINE 指向 design-pipeline 仓库（用法见 docs/contributing/testing.md）。
//    没设就跳过这一步并打印一行，CI 机上装好、设好变量后才是真门禁。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8' })

// 包里的 tokens.json 是 design/tokens.json 的原样副本（#1881）：包单独成仓库后没有 design/，脚本与测试读这份。不一致就红，修法 node scripts/sync-tokens.mjs。
if (readFileSync('design/tokens.json', 'utf8') !== readFileSync('packages/ui/src/tokens/tokens.json', 'utf8')) {
  console.error(
    'packages/ui/src/tokens/tokens.json 与 design/tokens.json 不一致：跑 node scripts/sync-tokens.mjs 重新生成并提交。',
  )
  process.exit(1)
}

const props = spawnSync(process.execPath, ['packages/ui/scripts/docs-props.mjs', '--check'], { stdio: 'inherit' })
if (props.status !== 0) process.exit(1)

const built = spawnSync(process.execPath, ['packages/ui/scripts/ds-build.mjs', '--check'], { stdio: 'inherit' })
if (built.status !== 0) process.exit(1)

// 设计稿覆盖表（#1870）：每张卡都有映射、落点真实存在、coverage.md 与映射一致。
const covered = spawnSync(process.execPath, ['scripts/ui-coverage.mjs', '--check'], { stdio: 'inherit' })
if (covered.status !== 0) process.exit(1)

const home = process.env.DESIGN_PIPELINE
if (!home) {
  console.log(
    '跳过 design-system check：没设环境变量 DESIGN_PIPELINE（指向 design-pipeline 仓库，见 docs/contributing/testing.md）',
  )
  process.exit(0)
}
const cli = join(home, 'skill/scripts/designer-pipeline.cjs')
if (!existsSync(cli)) {
  console.error(`DESIGN_PIPELINE=${home} 下没有 skill/scripts/designer-pipeline.cjs`)
  process.exit(1)
}
const checked = run(process.execPath, [cli, 'design-system', 'check', '--root', 'packages/ui', '--json'])
let result
try {
  result = JSON.parse(checked.stdout)
} catch {
  console.error(`design-system check 没有给出 JSON：\n${checked.stdout}${checked.stderr}`)
  process.exit(1)
}
if (result.status !== 'ready' || result.findings.length > 0) {
  console.error(`design-system check：${result.status}，${result.findings.length} 条`)
  for (const finding of result.findings) console.error(`  ${finding.file}：${finding.message}`)
  process.exit(1)
}
console.log('design-system check：ready，0 条')

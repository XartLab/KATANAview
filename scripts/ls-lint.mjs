// SPDX-License-Identifier: AGPL-3.0-only
// 文件命名检查（`pnpm lint:structure`）：跑 ls-lint，被 git 忽略的路径一律不查。
// 为什么包一层：ls-lint 读不了 .gitignore，ignore 里写 `**/dist` 这类全仓通配时，它启动就用 doublestar.Glob 把整个仓库
// （含 node_modules）走一遍来展开，一条走一遍。2026-12-08 本机实测 45–49 s，占 test:quick 约 2/3；包这一层后 0.3 s。
// 所以产物目录不写进 .ls-lint.yml，改由这里向 git 要被忽略的路径（--directory 遇到忽略目录直接剪枝，不往里走，实测 87 ms），
// 写成第二份只有 ignore 的配置传给 ls-lint（多个 -config 的 ignore 会合并）。
// .ls-lint.yml 的 ignore 不许以 `**` 开头，scripts/ls-lint.test.ts 守着。
// 用法：node scripts/ls-lint.mjs [ls-lint 的参数...]
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** `git ls-files -z --others --ignored --exclude-standard --directory` 的输出 → ls-lint 的 ignore 条目（去掉目录末尾的 /）。 */
export const gitIgnoredEntries = (stdout) =>
  stdout
    .split('\0')
    .filter(Boolean)
    .map((p) => p.replace(/\/$/, ''))

const main = () => {
  const git = spawnSync('git', ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (git.status !== 0) {
    console.error(`列被忽略的路径失败：${git.error?.message ?? git.stderr}`)
    process.exit(1)
  }
  const dir = mkdtempSync(join(tmpdir(), 'ls-lint-'))
  const extra = join(dir, 'ignored.yml')
  // YAML 是 JSON 的超集，路径里有空格、冒号也不用另外转义。
  writeFileSync(extra, JSON.stringify({ ignore: gitIgnoredEntries(git.stdout) }))
  const cli = fileURLToPath(import.meta.resolve('@ls-lint/ls-lint/bin/cli.js'))
  const r = spawnSync(process.execPath, [cli, '-config', '.ls-lint.yml', '-config', extra, ...process.argv.slice(2)], {
    stdio: 'inherit',
  })
  rmSync(dir, { recursive: true, force: true })
  if (r.error) console.error(`ls-lint 起不来：${r.error.message}`)
  process.exit(r.status ?? 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()

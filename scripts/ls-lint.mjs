// SPDX-License-Identifier: AGPL-3.0-only
// 文件命名检查（`pnpm lint:structure`）：跑 ls-lint，被 git 忽略的路径一律不查。
// 为什么包一层：ls-lint 读不了 .gitignore，ignore 里写 `**/dist` 这类通配时，它启动就用 doublestar.Glob 把通配覆盖的
// 整棵树（含 node_modules）走一遍来展开，一条走一遍。2026-12-08 本机实测 45–49 s，占 test:quick 约 2/3；包这一层后 0.3 s。
// 所以产物目录不写进 .ls-lint.yml，改由这里向 git 要被忽略的路径（--directory 遇到忽略目录直接剪枝，不往里走，实测 87 ms），
// 写成第二份只有 ignore 的配置传给 ls-lint（多个 -config 的 ignore 会合并）。
// .ls-lint.yml 的 ignore 不许写 `**`，scripts/ls-lint.test.ts 守着。
// 用法：node scripts/ls-lint.mjs [ls-lint 的参数...]
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// ls-lint 把含这几个字符的 ignore 条目当通配展开，反斜杠转义也不认（2026-12-08 实测 `out\{a\}` 照旧被查）。
const GLOB_CHARS = /[*{}]/

/**
 * `git ls-files -z --others --ignored --exclude-standard --directory` 的输出 → ls-lint 的 ignore 条目（去掉目录末尾的 /）。
 * 名字里带通配字符的写不进 ignore，单独列出来，由调用方告警。
 */
export const gitIgnoredEntries = (stdout) => {
  const paths = stdout
    .split('\0')
    .filter(Boolean)
    .map((p) => p.replace(/\/$/, ''))
  return { ignore: paths.filter((p) => !GLOB_CHARS.test(p)), unignorable: paths.filter((p) => GLOB_CHARS.test(p)) }
}

const main = () => {
  const git = spawnSync('git', ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (git.status !== 0) {
    console.error(`列被忽略的路径失败：${git.error?.message ?? git.stderr}`)
    process.exit(1)
  }
  const { ignore, unignorable } = gitIgnoredEntries(git.stdout)
  if (unignorable.length)
    console.error(
      `这些路径被 git 忽略，但名字里有 * { }，ls-lint 的 ignore 写不了，照旧会查：${unignorable.join('、')}。改名或删掉它们。`,
    )
  const dir = mkdtempSync(join(tmpdir(), 'ls-lint-'))
  let r
  try {
    const extra = join(dir, 'ignored.yml')
    // YAML 是 JSON 的超集，路径里有空格、冒号也不用另外转义。
    writeFileSync(extra, JSON.stringify({ ignore }))
    const cli = fileURLToPath(import.meta.resolve('@ls-lint/ls-lint/bin/cli.js'))
    r = spawnSync(process.execPath, [cli, '-config', '.ls-lint.yml', '-config', extra, ...process.argv.slice(2)], {
      stdio: 'inherit',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  if (r.error) console.error(`ls-lint 起不来：${r.error.message}`)
  process.exit(r.status ?? 1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()

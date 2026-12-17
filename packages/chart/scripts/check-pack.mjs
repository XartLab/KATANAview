// SPDX-License-Identifier: AGPL-3.0-only
// 打包检查（`pnpm pack:check`）：构建 → pnpm pack 出 tarball → 对 tarball 跑 publint --strict 和 attw --profile esm-only。
// 为什么对 tarball 跑：发布物跟仓库里的 package.json 不一样（publishConfig.exports 换成 dist、workspace:^ 换成真版本、files 白名单生效），
// 只有打好的包才看得出 exports 指向的文件在不在、类型找不找得到。pnpm 打包而不是 npm：attw 自带的 --pack 只会调 npm，换不了 workspace: 与 publishConfig。
// 规范与出处：docs/contributing/packages.md（KatanaConsole 仓库）。
// 用法：node scripts/check-pack.mjs [包目录，默认当前目录]
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const dir = resolve(process.argv[2] ?? '.')
// Windows 上 pnpm 是 .cmd 外壳，不经 shell 找不到（spawnSync pnpm ENOENT，#1896）；照 scripts/e2e.mjs 的写法。
const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32', ...options })

run('pnpm', ['exec', 'vp', 'pack'])

const out = mkdtempSync(join(tmpdir(), 'pack-check-'))
try {
  run('pnpm', ['pack', '--pack-destination', out], { stdio: ['ignore', 'ignore', 'inherit'] })
  const tarName = readdirSync(out).find((name) => name.endsWith('.tgz')) ?? ''
  const tarball = join(out, tarName)
  // 在 out 里用相对文件名读：Windows 上 PATH 里先找到的常是 Git 自带的 GNU tar，它把绝对路径里的「D:」当成远程主机（#1896）。
  // Windows 的 tar 按 CRLF 输出，切行的正则要连 \r 一起切掉。
  const files = execFileSync('tar', ['-tzf', tarName], { cwd: out, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split(/\r?\n/)
    .filter(Boolean)
    .map((file) => file.replace(/^package\//, ''))

  const problems = []
  for (const required of [
    'package.json',
    'LICENSE',
    'NOTICE',
    'README.md',
    'CHANGELOG.md',
    'dist/index.js',
    'dist/index.d.ts',
  ]) {
    if (!files.includes(required)) problems.push(`tarball 里缺 ${required}`)
  }
  for (const file of files.filter((name) => /\.test\.tsx?$/.test(name)))
    problems.push(`tarball 里有测试文件 ${file}（检查 package.json 的 files）`)
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  console.log(`tarball：${files.length} 个文件，${(statSync(tarball).size / 1024).toFixed(0)} KB`)

  run('pnpm', ['exec', 'publint', '--strict', tarball])
  run('pnpm', ['exec', 'attw', tarball, '--profile', 'esm-only'])
} finally {
  rmSync(out, { recursive: true, force: true })
}

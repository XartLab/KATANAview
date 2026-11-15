// SPDX-License-Identifier: AGPL-3.0-only
// 打包检查（`pnpm pack:check`）：构建 → pnpm pack 出 tarball → 对 tarball 跑 publint --strict 和 attw --profile esm-only。
// 为什么对 tarball 跑：发布物跟仓库里的 package.json 不一样（publishConfig.exports 换成 dist、workspace:^ 换成真版本、files 白名单生效），
// 只有打好的包才看得出 exports 指向的文件在不在、类型找不找得到。pnpm 打包而不是 npm：attw 自带的 --pack 只会调 npm，换不了 workspace: 与 publishConfig。
// 规范与出处：docs/contributing/packages.md（KatanaConsole 仓库）。
// 用法：node scripts/check-pack.mjs [包目录，默认当前目录]
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

const dir = resolve(process.argv[2] ?? '.')
const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32', ...options })

run('bun', ['x', 'vp', 'pack'])

const out = mkdtempSync(join(tmpdir(), 'pack-check-'))
try {
  // pnpm pack 会把 publishConfig 里的字段（exports、main、types……）写进包里的 package.json，bun pm pack 不会（2026-11-16 实测：
  // 包里 exports 仍指 src/）。这里照 pnpm 的做法改写一次，打完还原。access、registry、tag、provenance 只给发布命令用，不进包。
  const manifest = join(dir, 'package.json')
  const original = readFileSync(manifest, 'utf8')
  const { publishConfig = {}, ...rest } = JSON.parse(original)
  const { access: _a, registry: _r, tag: _t, provenance: _p, ...overrides } = publishConfig
  writeFileSync(
    manifest,
    `${JSON.stringify({ ...rest, ...overrides }, null, 2)}
`,
  )
  try {
    run('bun', ['pm', 'pack', '--destination', out], { stdio: ['ignore', 'ignore', 'inherit'] })
  } finally {
    writeFileSync(manifest, original)
  }
  const tarball = join(out, readdirSync(out).find((name) => name.endsWith('.tgz')) ?? '')
  // 在 tarball 所在目录按文件名读：GNU tar 会把盘符 `D:` 当成远端主机名（Windows 本机）。
  const files = execFileSync('tar', ['-tzf', basename(tarball)], {
    cwd: out,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\n')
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

  run('bun', ['x', 'publint', '--strict', tarball])
  run('bun', ['x', 'attw', tarball, '--profile', 'esm-only'])
} finally {
  rmSync(out, { recursive: true, force: true })
}

// SPDX-License-Identifier: AGPL-3.0-only
// 跑 specs/ 下的 TLA+ 规格：<名字>.ok.cfg 必须通过，<名字>.bad.cfg 必须找到反例（证明检查器看得见那个已知的坑）。
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = 'specs'
// Windows 的 .bin/tla 是 shell 脚本，直接用 Node 执行包声明的 CLI。
const TLA = join('node_modules', 'tla-ts', 'dist', 'cli.js')

export function configs(dir) {
  return readdirSync(dir)
    .filter((file) => /\.(ok|bad)\.cfg$/.test(file))
    .map((file) => ({
      file,
      expect: file.endsWith('.ok.cfg') ? 'ok' : 'bad',
      module: file.replace(/\.(ok|bad)\.cfg$/, ''),
    }))
}

export function run(dir, { module, file }) {
  const result = spawnSync(
    process.execPath,
    [TLA, '-noGenerateSpecTE', '-config', join(dir, file), join(dir, `${module}.tla`)],
    {
      encoding: 'utf8',
    },
  )
  const out = `${result.stdout}${result.stderr}`
  return { passed: /Model checking completed. No error has been found/.test(out), out }
}

if (import.meta.main) {
  let failed = 0
  for (const name of readdirSync(ROOT)) {
    const dir = join(ROOT, name)
    for (const config of configs(dir)) {
      const { passed, out } = run(dir, config)
      const good = config.expect === 'ok' ? passed : !passed && /Invariant .* is violated/.test(out)
      console.log(
        `${good ? '通过' : '失败'}  ${dir}/${config.file}（应该${config.expect === 'ok' ? '无错' : '找到反例'}）`,
      )
      if (!good) {
        failed += 1
        console.log(out.split('\n').slice(-30).join('\n'))
      }
    }
  }
  if (failed > 0) process.exit(1)
}

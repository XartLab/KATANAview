// SPDX-License-Identifier: AGPL-3.0-only
// 合并工具（#1346）共用的 git / shell 小封装。git 一律用 LC_ALL=C，输出格式不随本机语言变。
import { spawnSync } from 'node:child_process'

/** 跑 git，返回 { status, out, err }；失败默认抛错，allowFail 时交给调用方看 status。 */
export function git(cwd, args, { input, allowFail = false } = {}) {
  const r = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    input,
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C' },
  })
  if (r.error) throw r.error
  if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(' ')} 失败：${(r.stderr || r.stdout).trim()}`)
  return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' }
}

/** 跑 git，返回去掉首尾空白的标准输出。 */
export function gitOut(cwd, args) {
  return git(cwd, args).out.trim()
}

/** 用 sh -c 跑一条命令（环境变量里换进来的命令是一整串 shell）。stdio 默认直接接到当前终端。 */
export function sh(cwd, command, { env = {}, stdio = 'inherit' } = {}) {
  const r = spawnSync('sh', ['-c', command], { cwd, stdio, env: { ...process.env, ...env } })
  if (r.error) throw r.error
  return r.status ?? 1
}

// SPDX-License-Identifier: AGPL-3.0-only
// 扫仓库的测试要看工作区现在的样子：已跟踪加未跟踪（不含忽略的），去掉磁盘上已经没有的。
// 只看 `git ls-files` 时，没暂存的改名会列出旧路径、漏掉新路径，快检因此误报红（#3541）。
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export const worktreeFiles = (patterns = [], cwd = process.cwd()) =>
  execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...patterns], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter((file) => file !== '' && existsSync(resolve(cwd, file)))

// SPDX-License-Identifier: AGPL-3.0-only
// 装 git 钩子（#2234）：把本仓库的 core.hooksPath 指到随仓库带的 .githooks（目前一个：prepare-commit-msg，DCO 自动签名）。
// 随 `pnpm install` 的 prepare 跑；不在 git 仓库里（源码包、容器里没 .git）就什么都不做。
// core.hooksPath 写在仓库的 .git/config，所有 worktree 共用，相对路径按各自工作树根算。
// 已经指到别处（有人自己配了钩子）不覆盖，只提示一行。用法：node scripts/install-git-hooks.mjs
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const HOOKS_DIR = '.githooks'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  return { status: r.status ?? 1, out: (r.stdout ?? '').trim() }
}

/** 返回 'installed'（刚装上）、'already'（本来就是）、'foreign'（指到别处，没动）、'skipped'（不在仓库根的 git 工作树里）。 */
export function installGitHooks(root = ROOT, log = console.log) {
  const top = git(root, ['rev-parse', '--show-toplevel'])
  if (top.status !== 0 || realpathSync(top.out) !== realpathSync(root)) return 'skipped'
  const current = git(root, ['config', '--local', '--get', 'core.hooksPath'])
  if (current.status === 0 && current.out === HOOKS_DIR) return 'already'
  if (current.status === 0 && current.out !== '') {
    log(
      `core.hooksPath 已经是 ${current.out}，没改。要用本仓库的钩子（DCO 自动签名）：git config core.hooksPath ${HOOKS_DIR}`,
    )
    return 'foreign'
  }
  if (git(root, ['config', '--local', 'core.hooksPath', HOOKS_DIR]).status !== 0) return 'skipped'
  log(`已装 git 钩子：core.hooksPath = ${HOOKS_DIR}（提交没签 Signed-off-by 时自动补）。`)
  return 'installed'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) installGitHooks()

// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { catalog, inspect } from './decisions/catalog.mjs'
import { context } from './decisions/context.mjs'
import { mainRemoteRef, parseRemotes } from './quick-related.mjs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })

function changes(base, cwd) {
  const run = (...args) => git('-C', cwd ?? '.', ...args)
  const target = base || process.env.TEST_QUICK_BASE || mainRemoteRef(parseRemotes(git('remote', '-v')))
  const fork = run('merge-base', 'HEAD', target).trim()
  return [
    ...run('diff', '--no-renames', '--name-only', '-z', fork).split('\0'),
    ...run('ls-files', '--others', '--exclude-standard', '-z').split('\0'),
  ].filter(Boolean)
}

function issueText(id) {
  if (!/^\d+$/.test(id)) throw new Error('issue 编号必须是数字')
  // 只让 GitHub 原文参与匹配，不执行、不回显、不写进工作树或工厂提示。
  const json = execFileSync('gh', ['api', `repos/XartLab/KATANAview/issues/${id}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    // 检出不等慢网络。主会话仍按 AGENTS.md 读原票，显式 --issue 失败则返回非零。
    timeout: 3000,
  })
  const { title, body } = JSON.parse(json)
  return [title, body].join('\n')
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      check: { type: 'boolean' },
      start: { type: 'boolean' },
      stdin: { type: 'boolean' },
      issue: { type: 'string' },
      diff: { type: 'boolean' },
      base: { type: 'string' },
      worktree: { type: 'string' },
      file: { type: 'string', multiple: true },
      task: { type: 'string' },
    },
  })
  if (values.check) {
    const problems = inspect()
    if (problems.length) throw new Error(problems.join('\n'))
    console.log('两套 ADR、开发规范、关联测试入口与 KatanaUI 版本检查通过')
    return
  }
  const tasks = [...positionals, values.task]
  if (values.start) {
    const branch = git('branch', '--show-current').trim()
    const number = /^(?:agent|codex|feat|fix|chore|docs|test)\/(\d+)(?:-|$)/.exec(branch)?.[1]
    if (!number) return
    try {
      tasks.push(issueText(number))
    } catch {
      console.warn(`未取到 #${number}，只按分支名匹配。请用 pnpm decisions --issue ${number} 或传入任务。`)
      tasks.push(branch)
    }
  }
  if (values.issue !== undefined) tasks.push(issueText(values.issue))
  if (values.stdin) tasks.push(readFileSync(0, 'utf8'))
  const paths = [...(values.file ?? [])]
  if (values.diff || values.base || (!tasks.some(Boolean) && !paths.length))
    paths.push(...changes(values.base, values.worktree))
  const repo = catalog()
  if (repo.errors.length) throw new Error(repo.errors.join('\n'))
  console.log(context(repo, tasks.join('\n'), paths))
}

try {
  main()
} catch (error) {
  console.error('决定检查失败', error.message)
  process.exitCode = 1
}

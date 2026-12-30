// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { catalog, inspect } from './decisions/catalog.mjs'
import { context, referenceTask } from './decisions/context.mjs'
import { existing } from './decisions/existing.mjs'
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

// 长票的参考清单、历史评论常提到所有模块。先认标题和目标首段，显式 ADR 始终保留，改动再按路径补齐。
function scope(title, body) {
  const goal = body.split(/^## +(?:目标|要做什么|需求|问题)\s*$/m)[1] ?? body
  const paragraph = goal
    .replace(/^#+ .*\r?\n/gm, '')
    .trim()
    .split(/\r?\n\s*\r?\n/)[0]
  const refs = body.match(/(?:图表|应用|chart|app)?\s*ADR[ -]*\d{4}\b/gi) ?? []
  const anchors = body.match(/\b(?:J\d{2}|(?:src|packages)\/[\w./-]+\.(?:[cm]?[jt]sx?|rs|css))\b/g) ?? []
  return [title, paragraph, ...refs, ...anchors].join('\n')
}

function issueText(id, checkout = false) {
  if (!/^\d+$/.test(id)) throw new Error('issue 编号必须是数字')
  // 只让 GitHub 原文参与匹配，不执行、不回显、不写进工作树或工厂提示。
  const json = execFileSync('gh', ['api', `repos/XartLab/KATANAview/issues/${id}`], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GH_PROMPT_DISABLED: '1' },
    // #3070 本机读 #2167、#3070、#2031 为 721、663、688 ms。检出留最慢一次的四倍并向上取整到秒。
    ...(checkout ? { timeout: 3000 } : {}),
  })
  const { title, body } = JSON.parse(json)
  return scope(title, body ?? '')
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      check: { type: 'boolean' },
      guard: { type: 'boolean' },
      staged: { type: 'boolean' },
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
    if (!values.guard) return
  }
  if (values.guard || values.staged) {
    const { working, staged } = await import('./decisions/guard.mjs')
    const result = values.staged ? staged(values.worktree) : working(undefined, values.worktree)
    if (result.errors.length) throw new Error(result.errors.join('\n'))
    if (values.staged && result.paths.length) console.log(context(catalog(), '', result.paths))
    console.log('已检查代码归属与可静态判定的 ADR 边界，行为与交付仍需验证。')
    return
  }
  const manual = [...positionals, values.task].filter(Boolean).join('\n')
  const tasks = [manual]
  if (values.start) {
    const branch = git('-C', values.worktree ?? '.', 'branch', '--show-current').trim()
    const number = /^(?:agent|codex|feat|fix|chore|docs|test)\/(\d+)(?:-|$)/.exec(branch)?.[1]
    if (!number) tasks.push(branch)
    else {
      try {
        tasks.push(issueText(number, true))
      } catch {
        console.warn(`未取到 #${number}，只按分支名匹配。请用 pnpm decisions --issue ${number} 或传入任务。`)
        tasks.push(branch)
      }
    }
  }
  if (values.issue !== undefined) tasks.push(issueText(values.issue))
  if (values.stdin) {
    const input = readFileSync(0, 'utf8')
    const issue = input.match(/^# Issue #\d+: (.+)/)
    const body = input.split(/^## Body\s*$/m)[1]?.split(/^## Comments\s*$/m)[0]
    tasks.push(issue && body ? scope(issue[1], body.replace(/^> /gm, '')) : input)
  }
  const paths = [...(values.file ?? [])]
  if (values.start) paths.push(...changes('HEAD', values.worktree))
  else if (values.diff || values.base || (!tasks.some(Boolean) && !paths.length))
    paths.push(...changes(values.base, values.worktree))
  const repo = catalog()
  if (repo.errors.length) throw new Error(repo.errors.join('\n'))
  let related = paths
  if (paths.length) {
    try {
      const { working } = await import('./decisions/guard.mjs')
      const result = working(paths, values.worktree)
      related = result.paths
      if (result.errors.length) console.warn(result.errors.join('\n'))
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
      console.warn('未安装分析依赖，只查路径和流程。提交与门禁需要 pnpm install。')
    }
  }
  const task = tasks.join('\n')
  let referenceTree
  if (referenceTask(task)) {
    try {
      referenceTree = JSON.parse(
        readFileSync(resolve(values.worktree ?? '.', '.design-pipeline/reference-features/feature-tree.json'), 'utf8'),
      )
    } catch {
      // Optional local discovery output. A missing or corrupt tree must not stop other decisions.
    }
  }
  console.log(context(repo, task, related, referenceTree))
  const have = existing(tasks.filter(Boolean).join('\n'), values.worktree, undefined, manual)
  if (have) console.log(`\n${have}`)
}

try {
  await main()
} catch (error) {
  console.error('决定检查失败', error.message)
  process.exitCode = 1
}

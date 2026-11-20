// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify evidence <证据包目录 | 旅程名> [--pr <号>] [--dry-run | --push]：看一个证据包，拼出贴到 PR 上的评论。
//   默认（--dry-run）：只在本地打印这个包的概要、将要推送的路径（.github/pr-assets/<PR 号>/<包名>/…）与评论正文，什么也不推。
//   --push：把截图与 manifest 提交到当前分支的 .github/pr-assets/<PR 号>/<包名>/ 下、推上去，再用 gh 把评论贴到 PR 上。
//          没有 --pr 时不推。这条路径随这个 PR 先留着开关，没有在 PR 里实跑过（#2200 第一刀只做本地打印）。
// 截图默认不带账号：车道里没有登录态，截的是模拟行情下的页面。
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fmtSeconds, git, parseArgs, ROOT, VERIFY_DIR } from './common.mjs'
import { printSummary } from './drive.mjs'

/** 参数是目录就用目录；是旅程名就取 verify/ 下 `*-<旅程名>` 里最新的一个。 */
export function resolvePack(arg, root = VERIFY_DIR) {
  if (existsSync(join(resolve(arg), 'manifest.json'))) return resolve(arg)
  if (!existsSync(root)) return null
  const candidates = readdirSync(root)
    .filter((name) => name === arg || name.endsWith(`-${arg}`))
    .map((name) => join(root, name))
    .filter((dir) => existsSync(join(dir, 'manifest.json')))
    .sort((a, b) => statSync(join(b, 'manifest.json')).mtimeMs - statSync(join(a, 'manifest.json')).mtimeMs)
  return candidates[0] ?? null
}

/** 仓库的 owner/repo，取自 origin。 */
function repoSlug() {
  return /github\.com[:/]([^/]+\/[^/.]+)/.exec(git('remote', 'get-url', 'origin'))?.[1] ?? 'XartLab/KATANAview'
}

/** 评论正文：提交号、旅程、每步结果、截图（blob 的 ?raw=true 链接）、待办与异常计数。 */
export function commentBody({ manifest, pack, pr, branch, repo, fullCommit }) {
  const base = `https://github.com/${repo}/blob/${branch}/.github/pr-assets/${pr}/${pack}`
  const rows = manifest.steps.map(
    (step) =>
      `| ${step.n} | ${step.title} | ${step.ok ? '过' : '没过'}（${step.assertions.filter((a) => a.ok).length}/${step.assertions.length} 条断言） | ${fmtSeconds(step.ms)} | ${step.screenshot ? `[截图](${base}/${encodeURIComponent(step.screenshot)}?raw=true)` : '—'} |`,
  )
  const c = manifest.console
  return [
    `### 验证证据：${manifest.journey} @ ${manifest.commit}`,
    '',
    `提交 \`${fullCommit || manifest.commit}\`${manifest.dirty ? '（截图时工作区有未提交的改动）' : ''}；测试车道（时间固定、数据固定），旅程 ${manifest.status === 'passed' ? '通过' : '**没过**'}，用时 ${fmtSeconds(manifest.durationMs)}${manifest.overBudget ? '（**超过一分钟预算**）' : ''}。`,
    '',
    '| 步 | 做了什么 | 结果 | 用时 | 截图 |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
    ...manifest.todo.map((note) => `- 待办：${note}`),
    c
      ? `- 页面未捕获异常 ${c.pageErrors.length}，控制台错误 ${c.consoleErrors.length}，4xx/5xx 响应 ${c.network.length}（明细在 manifest.json）。`
      : '- 页面异常与网络错误：这条旅程没有采集。',
    '- 截图不带账号：车道里没有登录态。',
  ].join('\n')
}

export async function evidence(argv) {
  const { positional, flags } = parseArgs(argv)
  const [arg] = positional
  if (!arg) {
    console.error('用法：pnpm verify evidence <证据包目录 | 旅程名> [--pr <号>] [--dry-run | --push]')
    return 2
  }
  const dir = resolvePack(arg)
  if (!dir) {
    console.error(`找不到证据包「${arg}」（先 pnpm verify drive <旅程>；包在 ${VERIFY_DIR}）`)
    return 1
  }
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  console.log(`证据包 ${dir}`)
  printSummary(manifest)
  // 写 --pr 123 或 --pr=123 都行。
  const pr = flags.pr === true ? (positional[1] ?? null) : flags.pr ? String(flags.pr) : null
  if (!pr) {
    console.log('\n加 --pr <号> 看将要推到哪里、评论是什么样（默认只打印，不推）。')
    return 0
  }
  const pack = basename(dir)
  const files = readdirSync(dir).filter((name) => /\.(png|json|txt)$/.test(name))
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
  const target = `.github/pr-assets/${pr}/${pack}`
  const body = commentBody({ manifest, pack, pr, branch, repo: repoSlug(), fullCommit: git('rev-parse', 'HEAD') })
  console.log(`\n${flags.push ? '推送' : '（--dry-run）将要推送'}到分支 ${branch}：`)
  for (const name of files) console.log(`  ${target}/${name}`)
  console.log(`\n评论正文：\n${'-'.repeat(60)}\n${body}\n${'-'.repeat(60)}`)
  if (!flags.push) return 0

  // 真推：只动这个包的文件；暂存区里有别的东西就拒绝，免得夹带。
  if (git('diff', '--cached', '--name-only') !== '') {
    console.error('暂存区里已有别的改动，先提交或取消暂存再 --push')
    return 1
  }
  mkdirSync(join(ROOT, target), { recursive: true })
  for (const name of files) copyFileSync(join(dir, name), join(ROOT, target, name))
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' }).status === 0
  const trailer = process.env.VERIFY_COMMIT_TRAILER ? `\n\n${process.env.VERIFY_COMMIT_TRAILER}` : ''
  writeFileSync(join(dir, 'comment.md'), body)
  if (
    !run('git', ['add', '--', target]) ||
    !run('git', [
      'commit',
      '-s',
      '-m',
      `docs: PR #${pr} 的验证证据（${manifest.journey} @ ${manifest.commit}）${trailer}`,
    ]) ||
    !run('git', ['push', 'origin', `HEAD:${branch}`]) ||
    !run('gh', ['api', `repos/${repoSlug()}/issues/${pr}/comments`, '-F', `body=@${join(dir, 'comment.md')}`])
  ) {
    console.error('推送或贴评论失败，看上面的输出')
    return 1
  }
  console.log('已推送并贴了评论。')
  return 0
}

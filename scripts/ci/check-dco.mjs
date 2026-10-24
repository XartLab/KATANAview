// SPDX-License-Identifier: AGPL-3.0-only
// DCO 签署检查（CI 的 DCO 任务，CONTRIBUTING.md「Sign off your commits」）：base..head 之间每个提交的正文都要有 `Signed-off-by: 名字 <邮箱>`。
// 作者是机器人账号（名字以 `[bot]` 结尾，如 renovate[bot]、dependabot[bot]）的提交豁免。
// 用法：node scripts/ci/check-dco.mjs <base> <head>
// 退出码：0 全部签了（或没有提交）；1 有没签的；2 用法或 git 出错。
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const SIGNOFF = /^Signed-off-by: .+ <[^<>\s]+@[^<>\s]+>\s*$/m
const RECORD = '\x1e'
const FIELD = '\x1f'

export function isBotAuthor(name, email) {
  return name.endsWith('[bot]') || email.endsWith('[bot]@users.noreply.github.com')
}

export function hasSignoff(message) {
  return SIGNOFF.test(message)
}

// 输入是 `git log --format=%x1e%H%x1f%an%x1f%ae%x1f%B` 的输出。
export function parseLog(output) {
  return output
    .split(RECORD)
    .filter((record) => record.trim() !== '')
    .map((record) => {
      const [sha, authorName, authorEmail, ...rest] = record.split(FIELD)
      return { sha: sha.trim(), authorName, authorEmail, message: rest.join(FIELD) }
    })
}

export function unsignedCommits(commits) {
  return commits.filter((c) => !isBotAuthor(c.authorName, c.authorEmail) && !hasSignoff(c.message))
}

function main(argv) {
  const [base, head] = argv
  if (!base || !head) {
    console.error('用法：node scripts/ci/check-dco.mjs <base> <head>')
    return 2
  }
  let output
  try {
    output = execFileSync('git', ['log', `--format=${RECORD}%H${FIELD}%an${FIELD}%ae${FIELD}%B`, `${base}..${head}`], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
  } catch (error) {
    console.error(`读取提交失败（${base}..${head}）：${error.message}`)
    return 2
  }
  const commits = parseLog(output)
  if (commits.length === 0) {
    console.log(`没有要检查的提交（${base}..${head}）。`)
    return 0
  }
  const bad = unsignedCommits(commits)
  if (bad.length === 0) {
    console.log(`DCO 检查通过：${commits.length} 个提交都有 Signed-off-by。`)
    return 0
  }
  for (const c of bad) {
    console.error(`缺 Signed-off-by：${c.sha.slice(0, 10)} ${c.message.split('\n')[0]}`)
  }
  console.error('补签：git rebase --signoff <目标分支>，然后强推自己的分支。见 CONTRIBUTING.md。')
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}

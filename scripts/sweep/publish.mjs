// SPDX-License-Identifier: AGPL-3.0-only
// 每天的全量跑完以后：把收紧的基线提交到 autocheck-baseline 分支，把根因清单写进那张票（正文整个换掉，不追评论）。
// 只由 .github/workflows/autocheck.yml 在主线上调用。用法：node scripts/sweep/publish.mjs <报告目录> <运行链接>
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const BRANCH = 'autocheck-baseline'
const TITLE = '前端自动检查：根因清单（每天自动更新）'
const [dir, runUrl] = process.argv.slice(2)
const repo = process.env.GITHUB_REPOSITORY
const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input: input && JSON.stringify(input) })
const api = (path, input, method = 'POST') =>
  JSON.parse(
    input
      ? gh(['api', '-X', method, `repos/${repo}/${path}`, '--input', '-'], input)
      : gh(['api', `repos/${repo}/${path}`]),
  )

const parent = api(`git/ref/heads/${BRANCH}`).object.sha
const tree = api('git/trees', {
  tree: ['baseline.json', 'latest.json', 'inventory.json'].map((path) => ({
    path,
    mode: '100644',
    type: 'blob',
    content: readFileSync(join(dir, path), 'utf8'),
  })),
})
// 没测全的那次三份文件跟旧的一样，不提交，只更新票。
if (tree.sha !== api(`git/commits/${parent}`).tree.sha) {
  const commit = api('git/commits', { message: `chore: 收紧基线（${runUrl}）`, tree: tree.sha, parents: [parent] })
  // 不强推：这期间分支被别的运行改过就报错，由人看。
  api(`git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false }, 'PATCH')
}

const body = `领域: 测试

这张票由每天的全量检查自动改写，不要手工改正文。规则与误报登记的做法见 docs/contributing/testing.md「前端自动检查」。

最近一次：${runUrl}

${readFileSync(join(dir, 'report.md'), 'utf8')}

已知相关：#3739
`
// GitHub 的票正文上限是 65536 个字符。
const text = body.slice(0, 65_000)
const open = api('issues?state=open&labels=autocheck&per_page=1')
if (open.length) api(`issues/${open[0].number}`, { body: text }, 'PATCH')
else api('issues', { title: TITLE, body: text, labels: ['autocheck'] })

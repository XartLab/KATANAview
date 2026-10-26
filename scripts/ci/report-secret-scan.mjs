// SPDX-License-Identifier: AGPL-3.0-only
// 全分支密钥扫描的报告步骤（secret-scan.yml，#1226）：读 gitleaks 的 JSON 报告，有命中就开一个带 security 标签的 issue；
// 已有同标题的未关 issue 就更新它的正文，不重复开。issue 里只写规则、文件、行号、提交、分支，不写值：
// 报告本身由 `gitleaks git --redact` 生成，这里也只挑这几个字段，不输出 Match / Secret。
// 用法：node scripts/ci/report-secret-scan.mjs <gitleaks 的 JSON 报告路径>
// 环境变量：GITHUB_TOKEN（要 issues: write）、GITHUB_REPOSITORY、GITHUB_SERVER_URL、GITHUB_API_URL（都由 Actions 提供）。
// 不设 GITHUB_TOKEN 时只把 issue 正文打印出来（本地演练）。
// 退出码：0 没有命中，或已报出；2 用法、读取或 GitHub 接口出错。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const ISSUE_TITLE = '密钥扫描：全分支扫描发现疑似密钥'
export const LABEL = 'security'
const MAX_ROWS = 100

// 同一个提交里的命中并成一行；输入是 gitleaks JSON 报告解析后的数组，branchesOf 给出含这个提交的分支。
export function summarize(findings, branchesOf) {
  const byCommit = new Map()
  for (const f of findings) {
    const row = byCommit.get(f.Commit) ?? { commit: f.Commit, hits: [] }
    row.hits.push({ rule: f.RuleID, file: f.File, line: f.StartLine })
    byCommit.set(f.Commit, row)
  }
  return [...byCommit.values()].map((row) => ({ ...row, branches: branchesOf(row.commit) }))
}

export function renderBody(rows, { repoUrl, today }) {
  const lines = [
    `每日全分支扫描（\`.github/workflows/secret-scan.yml\`，${today}）在全部分支和标签的历史里发现 ${rows.reduce((n, r) => n + r.hits.length, 0)} 处疑似密钥。`,
    '',
    '推到 GitHub 的分支就算没合，里面的真密钥也已经泄露：先判断是不是真的。',
    '- 是真的：先去签发方作废并换新，再清理历史；光删分支不够。',
    '- 是公开的、不是凭据（例如网页里写死的公开令牌）：在 `.gitleaks.toml` 里按文件加放行，别放宽规则。',
    '',
    '本条不含密钥的值（gitleaks 用 `--redact`）。想看原文，在本地克隆里 `git show <提交>`。处理完这条会在下一次扫描里自己更新；全部清完后手动关掉。',
    '',
    '| 提交 | 分支 | 文件:行 | 规则 |',
    '| --- | --- | --- | --- |',
  ]
  let shown = 0
  for (const row of rows) {
    for (const hit of row.hits) {
      if (shown >= MAX_ROWS) break
      const branches =
        row.branches.length > 0 ? row.branches.map((b) => `\`${b}\``).join('、') : '（只在标签或已删除分支的历史里）'
      lines.push(
        `| [\`${row.commit.slice(0, 10)}\`](${repoUrl}/commit/${row.commit}) | ${branches} | \`${hit.file}:${hit.line}\` | \`${hit.rule}\` |`,
      )
      shown += 1
    }
  }
  const total = rows.reduce((n, r) => n + r.hits.length, 0)
  if (total > shown) lines.push('', `只列前 ${shown} 处，其余 ${total - shown} 处见工作流日志。`)
  return lines.join('\n')
}

function branchesContaining(commit) {
  try {
    const out = execFileSync('git', ['branch', '-r', '--contains', commit], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
    return out
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.includes(' -> '))
      .map((line) => line.replace(/^origin\//, ''))
  } catch {
    return []
  }
}

async function api(method, path, body) {
  const base = process.env.GITHUB_API_URL || 'https://api.github.com'
  const init = {
    method,
    headers: {
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
  }
  if (body) init.body = JSON.stringify(body)
  const res = await fetch(`${base}/repos/${process.env.GITHUB_REPOSITORY}${path}`, init)
  if (!res.ok && res.status !== 422) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`)
  return { status: res.status, data: res.status === 422 ? null : await res.json() }
}

async function main(argv) {
  const [reportPath] = argv
  if (!reportPath) {
    console.error('用法：node scripts/ci/report-secret-scan.mjs <gitleaks 的 JSON 报告路径>')
    return 2
  }
  let findings
  try {
    findings = JSON.parse(readFileSync(reportPath, 'utf8'))
  } catch (error) {
    console.error(`读不了报告 ${reportPath}：${error.message}`)
    return 2
  }
  if (!Array.isArray(findings) || findings.length === 0) {
    console.log('全分支扫描没有命中。')
    return 0
  }
  const repoUrl = `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${process.env.GITHUB_REPOSITORY || ''}`
  const body = renderBody(summarize(findings, branchesContaining), {
    repoUrl,
    today: new Date().toISOString().slice(0, 10),
  })
  if (!process.env.GITHUB_TOKEN) {
    console.log(body)
    return 0
  }
  try {
    // 标签已存在时接口回 422，不算错。
    await api('POST', '/labels', { name: LABEL, color: 'b60205', description: '安全相关（疑似泄露的密钥等）' })
    const open = await api('GET', `/issues?state=open&labels=${LABEL}&per_page=100`)
    const existing = open.data.find((issue) => !issue.pull_request && issue.title === ISSUE_TITLE)
    if (existing) {
      await api('PATCH', `/issues/${existing.number}`, { body })
      console.log(`已更新 issue #${existing.number}。`)
    } else {
      const created = await api('POST', '/issues', { title: ISSUE_TITLE, body, labels: [LABEL] })
      console.log(`已开 issue #${created.data.number}。`)
    }
  } catch (error) {
    console.error(`报告到 GitHub 失败：${error.message}`)
    return 2
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2))
}

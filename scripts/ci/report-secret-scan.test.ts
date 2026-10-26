// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { renderBody, summarize } from './report-secret-scan.mjs'

const SECRET = 'sk_live_ThisValueMustNeverAppearInTheIssue'
const findings = [
  {
    RuleID: 'stripe-access-token',
    File: 'cfg.ts',
    StartLine: 1,
    Commit: 'a'.repeat(40),
    Secret: SECRET,
    Match: SECRET,
  },
  { RuleID: 'generic-api-key', File: 'cfg.ts', StartLine: 2, Commit: 'a'.repeat(40), Secret: SECRET, Match: SECRET },
  { RuleID: 'generic-api-key', File: 'x.ts', StartLine: 9, Commit: 'b'.repeat(40), Secret: SECRET, Match: SECRET },
]

describe('全分支密钥扫描的 issue 正文', () => {
  const rows = summarize(findings, (commit) => (commit.startsWith('a') ? ['agent/629-a', 'main'] : []))
  const body = renderBody(rows, { repoUrl: 'https://github.com/o/r', today: '2026-10-27' })

  it('同一提交的命中并成一行，带上含它的分支', () => {
    expect(rows.map((r) => [r.commit.slice(0, 1), r.hits.length, r.branches])).toEqual([
      ['a', 2, ['agent/629-a', 'main']],
      ['b', 1, []],
    ])
  })

  it('列出分支、文件、行号、提交，不写出密钥的值', () => {
    expect(body).toContain('`agent/629-a`')
    expect(body).toContain('`cfg.ts:1`')
    expect(body).toContain('https://github.com/o/r/commit/' + 'a'.repeat(40))
    expect(body).toContain('3 处疑似密钥')
    expect(body).not.toContain(SECRET)
  })
})

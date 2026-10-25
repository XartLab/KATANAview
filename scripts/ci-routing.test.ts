// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// fork 来的 PR 不许上自托管 runner（#767）：凡是 pull_request 触发的 workflow，每个 runs-on 与装包源的表达式都得以
// 「是 fork 的 PR 就走托管 runner / npm 官方源」开头，后面才轮到仓库变量。照 GitHub 文档「Self-hosted runner security」：
// 公开仓库别让 fork 的 PR 在自托管 runner 上跑（2026-10-24 读）。
const FORK = "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository"
const dir = join(import.meta.dirname, '..', '.github', 'workflows')

const workflows = readdirSync(dir)
  .filter((name) => name.endsWith('.yml'))
  .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }))
  .filter(({ text }) => /^\s+pull_request(_target)?:/m.test(text))

describe('fork 的 PR 走托管 runner', () => {
  it('有 pull_request 触发的 workflow', () => {
    expect(workflows.map(({ name }) => name)).toContain('ci.yml')
  })

  for (const { name, text } of workflows) {
    it(`${name} 的 runs-on 先判 fork`, () => {
      const lines = text.split('\n').filter((line) => /^\s+runs-on:/.test(line))
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) {
        const value = line.replace(/^\s+runs-on:\s*/, '')
        if (value === 'ubuntu-latest') continue
        expect(value.startsWith(`\${{ ${FORK} && 'ubuntu-latest' || `), line).toBe(true)
      }
    })

    it(`${name} 的装包源先判 fork`, () => {
      for (const line of text.split('\n').filter((item) => /^\s+pnpm_config_registry:/.test(item))) {
        const value = line.replace(/^\s+pnpm_config_registry:\s*/, '')
        expect(value.startsWith(`\${{ ${FORK} && 'https://registry.npmjs.org' || `), line).toBe(true)
      }
    })
  }
})

// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// fork 来的 PR 不许上自托管 runner（#767）：凡是 pull_request 触发的 workflow，每个 runs-on 与装包源的表达式都得以
// 「是 fork 的 PR 就走托管 runner / npm 官方源」开头，后面才轮到仓库变量。照 GitHub 文档「Self-hosted runner security」：
// 公开仓库别让 fork 的 PR 在自托管 runner 上跑（2026-10-24 读）。
const FORK = "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository"
const dir = join(import.meta.dirname, '..', '.github', 'workflows')

// 维护者另一台机器上的 CI 服务（github-ci-fleet）会定时把每个 runs-on 包一层：开关 vars.CI_5070X_ENABLED 为 'true' 时，
// 本仓库的 push 与非 fork 的 PR 去它的 ARC 池，否则原样走里面我们自己的表达式。它会直推 main（2026-10-27 的 9e0109aa、
// 527ca8dd），撤了又会推回来；维护者定了服务保留、能用就行（2026-10-27）。所以只认这一种逐字的外层：它不放 fork 的 PR
// 上自托管 runner，开关关着时行为跟没包一样。下面的检查都对剥掉外层后的表达式做；别的写法照旧算违规。
const FLEET =
  /^\$\{\{ vars\.CI_5070X_ENABLED == 'true' && \(\(\(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\) && startsWith\(github\.ref, 'refs\/heads\/'\)\) \|\| \(github\.event_name == 'pull_request' && github\.event\.pull_request\.head\.repo\.full_name == github\.repository\)\) && '(?:ci-5070x-linux|ci-5070x-docker)' \|\| \((.*)\) \}\}$/

export function unwrapFleet(value: string): string {
  const inner = FLEET.exec(value)?.[1]
  return inner === undefined ? value : `\${{ ${inner} }}`
}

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
        const value = unwrapFleet(line.replace(/^\s+runs-on:\s*/, ''))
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

// 只按能力标签派活（docs/contributing/ci-runner.md「runner 路由」）：runs-on 里除了 fork 判断用的 'ubuntu-latest'，
// 不许再出现写死的 runner 或 ARC 池名字。写死一个名字，那台离线任务就只能排队，别的在线 runner 接不了（2026-10-26）。
describe('runs-on 不写死 runner 名字', () => {
  // arc-smoke.yml 本来就是对某一个 ARC 池的冒烟测试，按池名找它是对的。
  const all = readdirSync(dir)
    .filter((name) => name.endsWith('.yml') && name !== 'arc-smoke.yml')
    .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }))
  for (const { name, text } of all) {
    it(`${name} 的 runs-on 只读仓库变量`, () => {
      for (const line of text.split('\n').filter((item) => /^\s+runs-on:/.test(item))) {
        const value = unwrapFleet(line.replace(/^\s+runs-on:\s*/, ''))
        const literals = [...value.matchAll(/'([^']*)'/g)].map((match) => match[1])
        expect(
          literals.filter((value) => value !== 'ubuntu-latest' && value !== 'pull_request' && !value.startsWith('"')),
          line,
        ).toEqual([])
      }
    })
  }
})

describe('CI 服务包的外层', () => {
  const inner = `${FORK} && 'ubuntu-latest' || fromJSON(vars.RUNS_ON || '"ubuntu-latest"')`
  const wrapped =
    "${{ vars.CI_5070X_ENABLED == 'true' && (((github.event_name == 'push' || github.event_name == 'workflow_dispatch') && startsWith(github.ref, 'refs/heads/')) || (github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository)) && 'ci-5070x-linux' || (" +
    inner +
    ') }}'

  it('逐字的外层剥掉后是我们自己的表达式', () => {
    expect(unwrapFleet(wrapped)).toBe(`\${{ ${inner} }}`)
  })

  it('外层放宽了 fork 条件就不认', () => {
    expect(unwrapFleet(wrapped.replace('full_name == github.repository))', "full_name != ''))"))).toBe(
      wrapped.replace('full_name == github.repository))', "full_name != ''))"),
    )
  })

  it('不带外层的原样返回', () => {
    expect(unwrapFleet(`\${{ ${inner} }}`)).toBe(`\${{ ${inner} }}`)
  })
})

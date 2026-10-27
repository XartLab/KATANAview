// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

// fork 来的 PR 不许上自托管 runner（#767）：凡是 pull_request 触发的 workflow，每个 runs-on 与装包源的表达式都得以
// 「是 fork 的 PR 就走托管 runner / npm 官方源」开头，后面才轮到仓库变量。照 GitHub 文档「Self-hosted runner security」：
// 公开仓库别让 fork 的 PR 在自托管 runner 上跑（2026-10-24 读）。
const FORK = "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository"
const dir = join(import.meta.dirname, '..', '.github', 'workflows')

const workflows = readdirSync(dir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(join(dir, name), 'utf8') }))

const prWorkflows = workflows.filter(({ text }) => /^\s+pull_request(_target)?:/m.test(text))

describe('fork 的 PR 走托管 runner', () => {
  it('有 pull_request 触发的 workflow', () => {
    expect(prWorkflows.map(({ name }) => name)).toContain('ci.yml')
  })

  for (const { name, text } of prWorkflows) {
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

// 复用 service 已声明的 yaml，不新增测试依赖，也不执行 service 入口；依赖被移除时这里会明确失败。
const requireService = createRequire(new URL('../packages/service/package.json', import.meta.url))
const { parse } = requireService('yaml') as {
  parse(text: string): {
    jobs?: Record<string, { steps?: { uses?: string; with?: { dest?: unknown } }[] }>
  }
}

function pnpmSetupSteps(text: string) {
  return Object.entries(parse(text).jobs ?? {}).flatMap(([job, { steps }]) =>
    (steps ?? []).flatMap((step, index) =>
      step.uses?.startsWith('pnpm/action-setup@') ? [{ job, step: index + 1, dest: step.with?.dest }] : [],
    ),
  )
}

describe('pnpm 安装目录属于当前 job（#1348）', () => {
  for (const { name, text } of workflows) {
    for (const { job, step, dest } of pnpmSetupSteps(text)) {
      it(`${name}:${job} step ${step} 的 pnpm 安装到 runner.temp`, () => {
        expect(dest).toBe('${{ runner.temp }}/setup-pnpm')
      })
    }
  }

  it('实际扫描到了 pnpm/action-setup，不能空跑通过', () => {
    expect(workflows.flatMap(({ text }) => pnpmSetupSteps(text)).length).toBeGreaterThan(0)
  })

  it('支持具名 step、引号、注释以及 uses 前面的 with', () => {
    const text = `jobs:
  check:
    steps:
      - name: Setup pnpm
        with:
          dest: '\${{ runner.temp }}/setup-pnpm' # 每个 job 的临时目录
        uses: "pnpm/action-setup@v6"
`
    expect(pnpmSetupSteps(text)).toEqual([{ job: 'check', step: 1, dest: '${{ runner.temp }}/setup-pnpm' }])
  })

  it('缺失 with/dest 时不能借用相邻 action 或其他配置的 dest', () => {
    const text = `jobs:
  check:
    steps:
      - uses: pnpm/action-setup@v6
      - uses: another/action@v1
        with:
          dest: \${{ runner.temp }}/setup-pnpm
      - uses: pnpm/action-setup@v6
        env:
          dest: \${{ runner.temp }}/setup-pnpm
      - uses: pnpm/action-setup@v6
        with:
          version: 11.20.0
`
    expect(pnpmSetupSteps(text).map(({ dest }) => dest)).toEqual([undefined, undefined, undefined])
  })

  it('flow step、带引号的键和额外空格也会检查', () => {
    for (const steps of [
      '[{uses: pnpm/action-setup@v6}]',
      "\n      - 'uses': pnpm/action-setup@v6",
      '\n      -   uses: pnpm/action-setup@v6',
    ]) {
      expect(pnpmSetupSteps(`jobs:\n  check:\n    steps: ${steps}`)).toEqual([
        { job: 'check', step: 1, dest: undefined },
      ])
    }
  })

  it('支持行内 with 对象', () => {
    const text = `jobs:
  check:
    steps:
      - uses: pnpm/action-setup@v6
        with: {dest: "\${{ runner.temp }}/setup-pnpm"}
`
    expect(pnpmSetupSteps(text)).toEqual([{ job: 'check', step: 1, dest: '${{ runner.temp }}/setup-pnpm' }])
  })

  it('忽略 run 文本和其它 action，即使它们提到 pnpm 或 dest', () => {
    const text = `jobs:
  check:
    steps:
      - run: |
          cat <<'EOF'
          uses: pnpm/action-setup@v6
          EOF
      - uses: another/action@v1
        with: {dest: ~/setup-pnpm}
`
    expect(pnpmSetupSteps(text)).toEqual([])
  })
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
        const literals = [...line.matchAll(/'([^']*)'/g)].map((match) => match[1])
        expect(
          literals.filter((value) => value !== 'ubuntu-latest' && value !== 'pull_request' && !value.startsWith('"')),
          line,
        ).toEqual([])
      }
    })
  }
})

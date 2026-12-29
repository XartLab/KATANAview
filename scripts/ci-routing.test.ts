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

// 复用 service 已声明的 yaml，不新增测试依赖，也不执行 service 入口；依赖被移除时这里会明确失败。
const requireService = createRequire(new URL('../packages/service/package.json', import.meta.url))
// runner.temp 跨 job 复用；无权删除的容器残留可能留下。身份字段均可用于 steps.with，job-index 在非矩阵时回退 0。
// 来源：https://docs.github.com/en/actions/reference/workflows-and-actions/contexts（2026-10-27 读取）。
const PNPM_DEST =
  '${{ runner.temp }}/setup-pnpm-${{ github.repository_id }}-${{ github.run_id }}-' +
  '${{ github.run_attempt }}-${{ github.job }}-${{ strategy.job-index || 0 }}'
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
      it(`${name}:${job} step ${step} 的 pnpm 安装目录隔离仓库、run、attempt、job 与矩阵项`, () => {
        expect(dest).toBe(PNPM_DEST)
      })
    }
  }

  it('实际扫描到了 pnpm/action-setup，不能空跑通过', () => {
    expect(workflows.flatMap(({ text }) => pnpmSetupSteps(text)).length).toBeGreaterThan(0)
  })

  it('实际安装路径在仓库、run、重跑、不同 job 及矩阵分片之间不复用', () => {
    const base = { repository: '1406980236', run: '40479724199', attempt: '1', job: 'gate', index: undefined }
    const executions = [
      base,
      { ...base, repository: '1406980237' },
      { ...base, run: '40479724200' },
      { ...base, attempt: '2' },
      { ...base, job: 'browser-shard', index: 0 },
      { ...base, job: 'browser-shard', index: 1 },
    ]
    for (const { text } of workflows) {
      for (const { dest } of pnpmSetupSteps(text)) {
        // 只展开上面限定模板的已核实字段，不实现通用的 GitHub 表达式解释器。
        const paths = executions.map(({ repository, run, attempt, job, index }) =>
          String(dest)
            .replaceAll('${{ runner.temp }}', '/work/_temp')
            .replaceAll('${{ github.repository_id }}', repository)
            .replaceAll('${{ github.run_id }}', run)
            .replaceAll('${{ github.run_attempt }}', attempt)
            .replaceAll('${{ github.job }}', job)
            .replaceAll('${{ strategy.job-index || 0 }}', String(index ?? 0)),
        )
        expect(paths.every((path) => path.startsWith('/work/_temp/setup-pnpm-'))).toBe(true)
        expect(paths.some((path) => path.includes('${{'))).toBe(false)
        expect(new Set(paths).size).toBe(executions.length)
      }
    }
  })

  it('支持具名 step、引号、注释以及 uses 前面的 with', () => {
    const text = `jobs:
  check:
    steps:
      - name: Setup pnpm
        with:
          dest: '${PNPM_DEST}' # 每次执行独立
        uses: "pnpm/action-setup@v6"
`
    expect(pnpmSetupSteps(text)).toEqual([{ job: 'check', step: 1, dest: PNPM_DEST }])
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
        with: {dest: "${PNPM_DEST}"}
`
    expect(pnpmSetupSteps(text)).toEqual([{ job: 'check', step: 1, dest: PNPM_DEST }])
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
        const value = unwrapFleet(line.replace(/^\s+runs-on:\s*/, ''))
        const literals = [...value.matchAll(/'([^']*)'/g)].map((match) => match[1])
        expect(
          literals.filter(
            (value) =>
              value !== 'ubuntu-latest' && value !== 'pull_request' && value !== 'true' && !value.startsWith('"'),
          ),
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

// 轻量 job 不跟浏览器分片排同一个队（#2131 的排队实测：DCO 中位等 642 秒、汇总等 577 秒，自己只跑 30～90 秒）。
// 规则：fork 的 PR 照旧走托管 ubuntu-latest；其余读仓库变量 RUNS_ON_LIGHT（JSON，轻量 runner 的标签），
// 没设就跟别的 job 用同一个池；变量都没设时仍是 ubuntu-latest。runner 的名字不写在这里。
describe('轻量 job 读 RUNS_ON_LIGHT', () => {
  const ci = workflows.find(({ name }) => name === 'ci.yml')!.text
  const light = (vars: string) =>
    `\${{ ${FORK} && 'ubuntu-latest' || fromJSON(vars.RUNS_ON_LIGHT || ${vars} || '"ubuntu-latest"') }}`
  const expected: Record<string, string> = {
    dco: light('vars.RUNS_ON'),
    browser: light('vars.RUNS_ON_DOCKER || vars.RUNS_ON'),
  }

  function runsOn(job: string): string {
    const lines = ci.split('\n')
    const start = lines.findIndex((line) => line === `  ${job}:`)
    expect(start, `ci.yml 里没有 ${job} job`).toBeGreaterThan(-1)
    const end = lines.findIndex((line, i) => i > start && /^ {2}[\w-]+:\s*$/.test(line))
    const block = lines.slice(start, end === -1 ? undefined : end)
    const found = block.filter((line) => /^\s+runs-on:/.test(line))
    expect(found.length).toBe(1)
    return unwrapFleet(found[0]!.replace(/^\s+runs-on:\s*/, ''))
  }

  for (const job of Object.keys(expected)) {
    it(`${job} 的 runs-on 正好是约定的表达式`, () => {
      expect(runsOn(job)).toBe(expected[job])
    })

    it(`${job}：fork 的 PR 先落到 ubuntu-latest，RUNS_ON_LIGHT 排在后面`, () => {
      const value = runsOn(job)
      expect(value.startsWith(`\${{ ${FORK} && 'ubuntu-latest' || `)).toBe(true)
      expect(value.indexOf('vars.RUNS_ON_LIGHT')).toBeGreaterThan(value.indexOf(FORK) + FORK.length)
    })
  }

  it('分片与其它 job 不读 RUNS_ON_LIGHT（它们要容器，轻量 runner 不一定有）', () => {
    const lines = ci.split('\n').filter((line) => /^\s+runs-on:/.test(line) && line.includes('vars.RUNS_ON_LIGHT'))
    expect(lines.length).toBe(Object.keys(expected).length)
  })
})

// 汇总跟分片同进退：PR 没改界面时两个都跳过；引擎没编出来时分片跳过、汇总照跑并报红（#3463）。
describe('浏览器测试的汇总跟分片一个条件', () => {
  const ci = workflows.find(({ name }) => name === 'ci.yml')!.text.replaceAll('\r\n', '\n')
  const ifOf = (job: string) => ci.match(new RegExp(`\\n  ${job}:\\n[\\s\\S]*?\\n    if: (.*)`))?.[1]

  it('只差「native 成功」这一条', () => {
    const shard = ifOf('browser-shard')
    expect(shard).toContain("needs.dco.outputs.ui != 'false'")
    expect(shard).toContain("needs.native.result == 'success'")
    expect(ifOf('browser')).toBe(shard!.replace(" && needs.native.result == 'success'", ''))
  })
})

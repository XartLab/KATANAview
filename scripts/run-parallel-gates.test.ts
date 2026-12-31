// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { affectedPackages, loadWorkspaceGraph } from './ci/changed-scopes.mjs'
import { pnpmCommand } from './quick-related.mjs'
import {
  buildTasks,
  filterTscTargets,
  filterTsconfigTargets,
  parseCli,
  runPool,
  TSC_FILTER_TARGETS,
  TSCONFIG_TARGETS,
} from './run-parallel-gates.mjs'

const REPO = fileURLToPath(new URL('../', import.meta.url))

describe('run-parallel-gates', () => {
  it('matches every tsconfig target in package.json typecheck script', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    const tsrsConfigs = [...pkg.scripts.typecheck.matchAll(/tsrs -p (\S+)/g)].map((m) => m[1])
    expect(TSCONFIG_TARGETS.map(([, cfg]) => cfg)).toEqual(tsrsConfigs)
  })

  it('matches every workspace filter target in package.json typecheck:tsc script', () => {
    const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    const filters = [...pkg.scripts['typecheck:tsc'].matchAll(/pnpm --filter (\S+) typecheck/g)].map((m) => m[1])
    expect(TSC_FILTER_TARGETS.map(([, name]) => name)).toEqual(filters)
  })

  it('parses CLI flags and validates --concurrency', () => {
    expect(parseCli(['--group=lint', '--concurrency=4', '--fail-fast', '--changed', '--base=origin/dev'])).toEqual({
      group: 'lint',
      concurrency: 4,
      failFast: true,
      changed: true,
      base: 'origin/dev',
    })
    expect(() => parseCli(['--concurrency=0'])).toThrow(/Invalid --concurrency/)
    expect(() => parseCli(['--concurrency=abc'])).toThrow(/Invalid --concurrency/)
  })

  it('builds task descriptors for all supported groups and rejects unknown groups', () => {
    const pnpm = ['pnpm']
    expect(buildTasks('typecheck', pnpm)).toHaveLength(TSCONFIG_TARGETS.length)
    expect(buildTasks('typecheck-tsc', pnpm)).toHaveLength(TSC_FILTER_TARGETS.length + 1)
    expect(buildTasks('lint', pnpm).map((t) => t.name)).toContain('lint:structure')
    expect(buildTasks('dev', pnpm).map((t) => t.name)).toEqual(['lint:fast', 'typecheck:fast', 'test:quick'])
    expect(() => buildTasks('nope', pnpm)).toThrow(/Unknown --group=nope/)
  })

  it('filters typecheck targets by affected workspace scope', () => {
    const pnpm = ['pnpm']
    const chartScope = {
      all: false,
      packages: ['chart', 'desktop', 'market', 'service'],
      includeRoot: true,
      includeScripts: false,
    }
    expect(filterTsconfigTargets(TSCONFIG_TARGETS, chartScope).map(([name]) => name)).toEqual([
      'root',
      'chart',
      'market',
      'service',
      'desktop',
    ])
    expect(filterTscTargets(TSC_FILTER_TARGETS, chartScope).map(([name]) => name)).toEqual([
      'chart',
      'market',
      'service',
      'desktop',
    ])
    expect(buildTasks('typecheck', pnpm, chartScope).map((t) => t.name)).toEqual([
      'tsrs:root',
      'tsrs:chart',
      'tsrs:market',
      'tsrs:service',
      'tsrs:desktop',
    ])
    expect(
      buildTasks('typecheck', pnpm, { all: false, packages: [], includeRoot: false, includeScripts: false }),
    ).toEqual([])
    expect(
      buildTasks('typecheck', pnpm, { all: false, packages: [], includeRoot: false, includeScripts: true }).map(
        (t) => t.name,
      ),
    ).toEqual(['tsrs:order-lab'])
  })

  it('enforces affected-package typecheck and lint:dead on pull_request and routes FillNotice.tsx to tsrs:root', () => {
    const requireService = createRequire(new URL('../packages/service/package.json', import.meta.url))
    const { parse } = requireService('yaml') as {
      parse(text: string): {
        jobs?: Record<string, { steps?: { if?: string; run?: string }[] }>
      }
    }
    const ciWorkflow = parse(readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8'))
    const staticSteps = ciWorkflow.jobs?.['static-checks']?.steps ?? []

    const prTypecheckStep = staticSteps.find((step) =>
      step.run?.includes('pnpm typecheck:fast --changed --base="origin/${BASE_REF}"'),
    )
    expect(prTypecheckStep?.if).toContain("github.event_name == 'pull_request'")

    const deadSteps = staticSteps.filter((step) => step.run?.includes('pnpm lint:dead'))
    expect(deadSteps).toHaveLength(1)
    expect(deadSteps[0]?.if).toBeUndefined()

    const scope = affectedPackages(['src/panels/kit/order/FillNotice.tsx'], loadWorkspaceGraph(REPO))
    expect(scope).toEqual({
      all: false,
      packages: [],
      includeRoot: true,
      includeScripts: false,
    })
    const tasks = buildTasks('typecheck', ['pnpm'], scope)
    expect(tasks.map((t) => t.name)).toEqual(['tsrs:root'])
    expect(tasks[0]?.args).toEqual(['exec', 'tsrs', '-p', 'tsconfig.json'])
  })

  it(
    'fails tsrs on the PR #3736 FillNotice.tsx:68 union-narrowing bug and passes once save is checked first',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'tsrs-fillnotice-'))
      try {
        const cfgPath = join(dir, 'tsconfig.json')
        const samplePath = join(dir, 'sample.ts')
        writeFileSync(
          cfgPath,
          JSON.stringify(
            {
              compilerOptions: {
                target: 'ES2022',
                module: 'ESNext',
                moduleResolution: 'Bundler',
                strict: true,
                noUncheckedIndexedAccess: false,
                noFallthroughCasesInSwitch: true,
                erasableSyntaxOnly: true,
                skipLibCheck: true,
                noEmit: true,
              },
              include: ['sample.ts'],
            },
            null,
            2,
          ),
        )

        const pnpm = pnpmCommand(process.env, process.platform, process.execPath) ?? ['pnpm']
        const cmd = pnpm[0] ?? 'pnpm'
        const runTsrs = (source: string) => {
          writeFileSync(samplePath, source)
          return spawnSync(cmd, [...pnpm.slice(1), 'exec', 'tsrs', '-p', cfgPath], {
            cwd: REPO,
            encoding: 'utf8',
          })
        }

        const broken = [
          "type ApplyResult =",
          "  | { ok: true }",
          "  | { ok: false; kind: 'verify' | 'stale' }",
          "  | { ok: false; kind: 'save'; message: string }",
          'export function describeApplyFailure(result: ApplyResult): string | undefined {',
          '  if (result.ok) return',
          "  if (result.kind === 'verify') return 'verify'",
          "  if (result.kind === 'stale') return 'stale'",
          '  return result.message',
          '}',
          '',
        ].join('\n')
        const brokenResult = runTsrs(broken)
        expect(brokenResult.status).not.toBe(0)
        expect(`${brokenResult.stdout}\n${brokenResult.stderr}`).toMatch(
          /TS2339[\s\S]*Property 'message' does not exist/,
        )

        const fixed = [
          "type ApplyResult =",
          "  | { ok: true }",
          "  | { ok: false; kind: 'verify' | 'stale' }",
          "  | { ok: false; kind: 'save'; message: string }",
          'export function describeApplyFailure(result: ApplyResult): string | undefined {',
          '  if (result.ok) return',
          "  if (result.kind === 'save') return result.message",
          "  if (result.kind === 'verify') return 'verify'",
          "  return 'stale'",
          '}',
          '',
        ].join('\n')
        const fixedResult = runTsrs(fixed)
        expect(fixedResult.status).toBe(0)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
    30_000,
  )

  it('runs a bounded pool and respects --fail-fast', async () => {
    const okTask = (name: string) => ({ cmd: process.execPath, args: ['-e', 'process.exit(0)'], name })
    const failTask = (name: string) => ({ cmd: process.execPath, args: ['-e', 'process.exit(1)'], name })

    const allOk = await runPool([okTask('a'), okTask('b'), okTask('c')], 2, false)
    expect(allOk).toHaveLength(3)
    expect(allOk.every((r) => r.ok)).toBe(true)

    const stopped = await runPool([failTask('first'), okTask('second'), okTask('third')], 1, true)
    expect(stopped).toHaveLength(1)
    expect(stopped[0]?.ok).toBe(false)
  })
})

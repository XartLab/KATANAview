// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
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

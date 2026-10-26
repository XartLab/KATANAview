// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Evaluator, Lexer, Parser, data } from '@actions/expressions'
import { parse } from 'yaml'
import { describe, expect, it } from 'vite-plus/test'

type Environment = Record<string, string>
type Workflow = {
  on: string | string[] | Record<string, unknown>
  env?: Environment
  jobs: Record<
    string,
    { 'runs-on'?: string | string[]; uses?: string; env?: Environment; steps?: { env?: Environment }[] }
  >
}

// 验证真实 workflow 的结果，而不是表达式的排版。外 fork 不得使用本机 runner 或受限装包源；
// 坏 JSON 必须被 fork 分支短路，不能靠测试捕获异常后返回安全默认值。
const dir = join(import.meta.dirname, '..', '.github', 'workflows')
const workflows = readdirSync(dir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, workflow: parse(readFileSync(join(dir, name), 'utf8')) as Workflow }))

const variableCases = [
  { name: 'hostile labels', RUNS_ON: '["self-hosted","katana"]', RUNS_ON_DOCKER: '["self-hosted","docker"]' },
  { name: 'invalid Linux JSON', RUNS_ON: '{invalid', RUNS_ON_DOCKER: '["self-hosted","docker"]' },
  { name: 'invalid Docker JSON', RUNS_ON: '["self-hosted","katana"]', RUNS_ON_DOCKER: '{invalid' },
  { name: 'invalid JSON in both', RUNS_ON: '{invalid', RUNS_ON_DOCKER: '{invalid' },
  { name: 'unset labels', RUNS_ON: '', RUNS_ON_DOCKER: '' },
]

function evaluate(value: unknown, context: unknown): unknown {
  if (typeof value !== 'string') {
    if (!Array.isArray(value) || value.some((label) => typeof label !== 'string')) {
      throw new Error('Unsupported runs-on value')
    }
    return value
  }
  if (!value.includes('${{')) return value
  if (!value.startsWith('${{') || !value.endsWith('}}')) throw new Error('Unsupported interpolated value')
  const tokens = new Lexer(value.slice(3, -2).trim()).lex().tokens
  const expression = new Parser(tokens, ['github', 'vars', 'matrix'], []).parse()
  const evaluated = new Evaluator(expression, JSON.parse(JSON.stringify(context), data.reviver)).evaluate()
  return JSON.parse(JSON.stringify(evaluated, data.replacer))
}

for (const { name, workflow } of workflows) {
  const events =
    typeof workflow.on === 'string'
      ? [workflow.on]
      : Array.isArray(workflow.on)
        ? workflow.on
        : Object.keys(workflow.on)
  for (const event of events.filter((value) => value === 'pull_request' || value === 'pull_request_target')) {
    describe(`${name}: ${event} fork safety`, () => {
      for (const head of ['outside/console', 'XartLab/other', undefined]) {
        for (const enabled of ['true', 'false', '']) {
          for (const variables of variableCases) {
            it(`head=${head ?? 'missing'}, enabled=${enabled || 'unset'}, ${variables.name}`, () => {
              const context = {
                github: {
                  repository: 'XartLab/KatanaConsole',
                  event_name: event,
                  event: { pull_request: { head: { repo: head ? { full_name: head } : {} } } },
                },
                vars: { ...variables, CI_5070X_ENABLED: enabled },
                matrix: { shardIndex: 1, shardTotal: 4 },
              }
              for (const [jobName, job] of Object.entries(workflow.jobs)) {
                if (job.uses) throw new Error(`Reusable workflow requires a fork-safety review: ${jobName}`)
                expect(evaluate(job['runs-on'], context), `${jobName}: runs-on`).toBe('ubuntu-latest')
                const jobEnvironment = { ...workflow.env, ...job.env }
                for (const environment of [
                  jobEnvironment,
                  ...(job.steps ?? []).map((step) => ({ ...jobEnvironment, ...step.env })),
                ]) {
                  const registry = environment.pnpm_config_registry
                  if (registry !== undefined) {
                    expect(evaluate(registry, context), `${jobName}: pnpm registry`).toBe('https://registry.npmjs.org')
                  }
                }
              }
            })
          }
        }
      }
    })
  }
}

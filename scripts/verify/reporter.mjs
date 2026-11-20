// SPDX-License-Identifier: AGPL-3.0-only
// pnpm verify drive 的 Playwright 报告器：把一次旅程写成证据包里的 manifest.json——
// 提交、旅程、每一步（动作的名字、过没过、用时、截图）与这一步里的每条断言（名字、过没过）、看到的数（facts）、待办、控制台与网络错误、总用时与是否超过一分钟。
// 断言的名字来自旅程里 expect(定位, '说明') 的说明（没写说明的退回 Playwright 自己的名字）。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BUDGET_MS = 60_000
// 去掉终端颜色码（ESC [ … m）；用 RegExp 构造，免得正则字面量里出现控制字符。
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const plain = (text) => String(text ?? '').replace(ANSI, '')
const firstLine = (error) =>
  (
    plain(error?.message ?? error)
      .split('\n')
      .find((line) => line.trim()) ?? ''
  ).replace(/^Error: /, '')

export default class VerifyReporter {
  steps = []
  tests = []

  onBegin(config) {
    this.playwright = config.version
    this.startedAt = new Date()
  }

  onStepEnd(test, result, step) {
    this.steps.push(step)
  }

  onTestEnd(test, result) {
    const attachments = (name) =>
      result.attachments
        .filter((a) => a.name === name && a.body)
        .map((a) => {
          try {
            return JSON.parse(a.body.toString('utf8'))
          } catch {
            return null
          }
        })
        .filter(Boolean)
    const top = (step) => {
      let at = step
      while (at.parent) at = at.parent
      return at
    }
    const journeySteps = this.steps.filter((step) => step.category === 'test.step' && !step.parent)
    const shots = attachments('step-shot')
    const facts = {}
    for (const { name, value } of attachments('fact')) facts[name] = value
    this.tests.push({
      title: test.title,
      file: test.location.file,
      status: result.status,
      durationMs: result.duration,
      steps: journeySteps.map((step, index) => ({
        n: index + 1,
        title: step.title,
        ok: !step.error,
        ms: Math.round(step.duration),
        screenshot: shots.find((shot) => shot.title === step.title)?.file ?? null,
        assertions: this.steps
          // expect.poll 在 Playwright 里是两层（外层与每次重试），只记外层。
          .filter(
            (other) =>
              other.category === 'expect' && other.parent && other.parent.category !== 'expect' && top(other) === step,
          )
          .map((other) => ({
            title: plain(other.title),
            ok: !other.error,
            ms: Math.round(other.duration),
            ...(other.error ? { error: firstLine(other.error) } : {}),
          })),
        ...(step.error ? { error: firstLine(step.error) } : {}),
      })),
      error: result.error ? firstLine(result.error) : null,
      facts,
      todo: test.annotations.filter((a) => a.type === 'todo').map((a) => a.description),
      // 只有用 verify-kit 夹具的旅程收页面异常；冒烟集里的 jNN 没有，记 null，不假装是 0。
      diagnostics: attachments('diagnostics')[0] ?? null,
    })
    this.steps = []
  }

  onEnd(result) {
    const out = process.env.VERIFY_OUT
    if (!out) return
    const durationMs = this.tests.reduce((sum, t) => sum + t.durationMs, 0)
    const merge = (key) => this.tests.flatMap((t) => t.diagnostics?.[key] ?? [])
    const collected = this.tests.some((t) => t.diagnostics)
    const manifest = {
      journey: process.env.VERIFY_JOURNEY,
      commit: process.env.VERIFY_COMMIT,
      dirty: process.env.VERIFY_DIRTY === '1',
      startedAt: this.startedAt?.toISOString(),
      status: result.status === 'passed' && this.tests.length > 0 ? 'passed' : 'failed',
      durationMs,
      budgetMs: BUDGET_MS,
      overBudget: durationMs > BUDGET_MS,
      env: { mode: 'lane', port: process.env.E2E_PORT, playwright: this.playwright, project: 'dpr-1', locale: 'zh-CN' },
      terminal: 'terminal.txt',
      tests: this.tests.map(({ title, file, status, durationMs: ms, error }) => ({
        title,
        file,
        status,
        durationMs: ms,
        error,
      })),
      steps: this.tests.flatMap((t) => t.steps),
      facts: Object.assign({}, ...this.tests.map((t) => t.facts)),
      todo: this.tests.flatMap((t) => t.todo),
      console: collected
        ? { pageErrors: merge('pageErrors'), consoleErrors: merge('consoleErrors'), network: merge('network') }
        : null,
    }
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  }
}

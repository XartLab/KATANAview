// SPDX-License-Identifier: AGPL-3.0-only
// 给 scripts/test-unit.mjs 用的报告器：记下整场的结局、没归到用例的异常、每个文件每条用例的结果。
// vitest 自带的 json 报告里没有没归到用例的异常，只看它会把这种红漏掉。
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export default class UnitReporter {
  onTestRunEnd(modules, unhandledErrors, reason) {
    const out = process.env.KV_UNIT_REPORT
    if (!out) return
    const files = modules.map((module) => {
      const suites = [...module.children.allSuites()].filter((suite) => suite.errors().length > 0)
      return {
        file: module.moduleId,
        project: module.project.name,
        failed: module.state() === 'failed' || module.errors().length > 0,
        // 用例之外挂的：空串是整个文件（加载、文件级钩子），否则是那一组的名字
        brokenSuites: [...(module.errors().length > 0 ? [''] : []), ...suites.map((suite) => suite.fullName)],
        tests: [...module.children.allTests()].map((test) => ({ name: test.fullName, state: test.result().state })),
      }
    })
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, JSON.stringify({ reason, unhandled: unhandledErrors.length, files }))
  }
}

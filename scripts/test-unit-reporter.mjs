// SPDX-License-Identifier: AGPL-3.0-only
// 给 scripts/test-unit.mjs 用的报告器：记下整场的结局、没归到用例的异常、每个文件每条用例的结果。
// vitest 自带的 json 报告里没有没归到用例的异常，只看它会把这种红漏掉。
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** 从最外层分组到自己的名字。拼成一个字符串会把「g 组里的 x」和顶层的「g > x」混成一条，所以存 JSON 数组。 */
function pathOf(entity) {
  const names = []
  for (let at = entity; at.type === 'suite' || at.type === 'test'; at = at.parent) names.unshift(at.name)
  return names
}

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
        // 用例之外挂的：空路径是整个文件（加载、文件级钩子），否则是那一组的路径
        brokenSuites: [...(module.errors().length > 0 ? [[]] : []), ...suites.map(pathOf)],
        tests: [...module.children.allTests()].map((test) => ({ path: pathOf(test), state: test.result().state })),
      }
    })
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, JSON.stringify({ reason, unhandled: unhandledErrors.length, files }))
  }
}

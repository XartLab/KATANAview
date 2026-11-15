// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  auditCapabilities,
  auditHistory,
  auditLive,
  type ConformanceRig,
  type ConformanceSubject,
} from './test-audit.ts'
import type { Violation } from './test-invariants.ts'

// 数据接口一致性套件（决策记录 0044）：任何数据源（内置、本地通达信、YAML 自定义源、以后的插件）要接入，就要过同一套。
// 用法：给一个「源的工厂」（create 造一个源，每个测试一个新的）和要问的窗口（cases），defineConformanceSuite 注册全部测试。
// 去问源、检查记录的逻辑在 test-audit.ts（不引测试框架，体检命令也用它）；这里只是把它们注册成测试。

const render = (violations: Violation[]) =>
  violations.slice(0, 12).map((v) => `${v.rule}${v.index === undefined ? '' : `[${v.index}]`}：${v.message}`)

/** 注册一个源的全部一致性测试。 */
export function defineConformanceSuite(subject: ConformanceSubject): void {
  const rigs: ConformanceRig[] = []
  const make = async () => {
    const rig = await subject.create()
    rigs.push(rig)
    return rig
  }
  afterEach(async () => {
    for (const rig of rigs.splice(0)) await rig.dispose?.()
  })
  describe(`数据接口一致性：${subject.name}`, () => {
    it('能力声明：格式、方法、用例覆盖，没声明的被拒绝，错误报对', async () => {
      expect(render(await auditCapabilities(await make(), subject))).toEqual([])
    })
    for (const c of subject.history)
      it(`历史 ${c.schema} ${c.instrument}`, async () => {
        expect(render(await auditHistory(await make(), c))).toEqual([])
      })
    for (const c of subject.live ?? [])
      it(`实时 ${c.schema} ${c.instrument}`, async () => {
        expect(render(await auditLive(await make(), c))).toEqual([])
      })
  })
}

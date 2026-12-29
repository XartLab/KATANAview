// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { UNTRANSLATED } from '../../i18n/test-untranslated'
import { datasetName } from './dataset-names'

type Named = { id: string; name: string }
const isDataset = (value: unknown): value is Named =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Named).id === 'string' &&
  (value as Named).id.startsWith('cn.')
// 逐个文件收，不经包的出口：没从出口再导出的数据集（今昨对比）原来就漏过了这道检查，中文界面里露出英文名（#3124）。
const files = import.meta.glob<Record<string, unknown>>('../../../packages/market/src/wire/cn/*.ts', { eager: true })
const builtIn = Object.entries(files)
  .filter(([path]) => !path.endsWith('.test.ts'))
  .flatMap(([, module]) => Object.values(module))
  .filter(isDataset)

describe('内置 A 股数据集的界面名（#1453）', () => {
  beforeAll(() => activateLocale('zh-CN'))
  afterAll(() => activateLocale('zh-CN'))

  it('中文界面里每个内置数据集都写中文，不露出服务报的英文名', () => {
    expect(builtIn.length).toBeGreaterThanOrEqual(15)
    for (const spec of builtIn) expect(datasetName(i18n, spec.id, spec.name), spec.id).toMatch(/[一-鿿]/)
  })

  it('英文界面里译过的正是服务报的英文名，没译的显示中文（先做中文）；没登记的数据集用服务报的名字，再没有就是编号', async () => {
    const chinese = new Map(builtIn.map((spec) => [spec.id, datasetName(i18n, spec.id, 'x')]))
    await activateLocale('en')
    for (const spec of builtIn) {
      const name = chinese.get(spec.id)!
      expect(datasetName(i18n, spec.id, 'x'), spec.id).toBe(UNTRANSLATED.has(name) ? name : spec.name)
    }
    expect(datasetName(i18n, 'custom.foo', 'Foo')).toBe('Foo')
    expect(datasetName(i18n, 'custom.foo')).toBe('custom.foo')
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { parseScript } from './definition'
import { compileScript, runScript } from './engine'
import { BOLLINGER_SCRIPT, RSI_SCRIPT } from './golden-scripts'
import { BAR_FIELDS } from './protocol'

beforeAll(() => activateLocale('zh-CN'))

function pack(closes: number[]): Float64Array {
  const out = new Float64Array(closes.length * BAR_FIELDS)
  closes.forEach((close, index) => out.set([index * 60_000, close, close, close, close, 1], index * BAR_FIELDS))
  return out
}

async function run(script: object, closes: number[], inputs: number[]) {
  const check = parseScript(JSON.stringify(script))
  if (!check.ok) throw new Error(check.problems.join('; '))
  const compiled = await compileScript(check.definition.source)
  if (!compiled.ok) throw new Error(compiled.error)
  return runScript(compiled.module, pack(closes), check.definition.outputs.length, Float64Array.from(inputs))
}

describe('金样例脚本', () => {
  it('布林带：中轨是简单均线，上下轨对称地离中轨倍数个标准差；不够一个周期的那几根是空', async () => {
    const [upper, basis, lower] = await run(BOLLINGER_SCRIPT, [1, 3, 1, 3], [2, 1])
    expect(Number.isNaN(upper[0])).toBe(true)
    expect(Array.from(basis.slice(1))).toEqual([2, 2, 2])
    // 1、3 的总体标准差是 1。
    expect(Array.from(upper.slice(1))).toEqual([3, 3, 3])
    expect(Array.from(lower.slice(1))).toEqual([1, 1, 1])
  })

  it('RSI：一路上涨是 100，涨跌各半是 50；头 length 根是空', async () => {
    const [rising] = await run(RSI_SCRIPT, [1, 2, 3, 4, 5], [2, 30, 70])
    expect(Number.isNaN(rising[0]) && Number.isNaN(rising[1])).toBe(true)
    expect(Array.from(rising.slice(2))).toEqual([100, 100, 100])
    const [flat] = await run(RSI_SCRIPT, [1, 2, 1], [2, 30, 70])
    expect(flat[2]).toBe(50)
  })
})

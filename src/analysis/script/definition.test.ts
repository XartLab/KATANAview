// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { parseScript, readWords, type DefinitionWord } from './definition'

const ok = {
  title: 'EMA 21',
  outputs: [{ title: 'EMA', kind: 'line', color: '#e85a12' }],
  source: 'export function onBar(): void {}',
}

beforeAll(() => activateLocale('zh-CN'))

describe('指标脚本的声明', () => {
  it('合规的声明：overlay 默认叠在主图上', () => {
    expect(parseScript(JSON.stringify(ok))).toEqual({ ok: true, definition: { ...ok, overlay: true, inputs: [] } })
  })

  it('逐项说出不合规的地方', () => {
    const check = parseScript(
      JSON.stringify({ title: '', outputs: [{ title: 'x', kind: 'pie', color: 'red' }], source: '' }),
    )
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.problems).toHaveLength(4)
  })

  it('参数照 Pine 的 input：int、float 不给 min、max 时不限，step 有默认；bool、enum 原样', () => {
    const check = parseScript(
      JSON.stringify({
        ...ok,
        inputs: [
          { key: 'length', title: '长度', type: 'int', default: 20, min: 1, max: 500 },
          { key: 'k', title: '倍数', type: 'float', default: 2 },
          { key: 'fill', title: '填充', type: 'bool', default: true },
          { key: 'ma', title: '均线', type: 'enum', default: 'EMA', options: ['SMA', 'EMA'] },
        ],
      }),
    )
    expect(check.ok && check.definition.inputs).toEqual([
      { key: 'length', title: '长度', type: 'int', default: 20, min: 1, max: 500, step: 1 },
      { key: 'k', title: '倍数', type: 'float', default: 2, min: -1e9, max: 1e9, step: 0.1 },
      { key: 'fill', title: '填充', type: 'bool', default: true },
      { key: 'ma', title: '均线', type: 'enum', default: 'EMA', options: ['SMA', 'EMA'] },
    ])
  })

  it('参数不合规的逐项说：键重复或占了颜色的名字、默认值越界、选项里没有默认值', () => {
    const problems = (inputs: unknown[]) => {
      const check = parseScript(JSON.stringify({ ...ok, inputs }))
      return check.ok ? [] : check.problems
    }
    expect(problems([{ key: 'color_0', title: 'c', type: 'int', default: 1 }])).toHaveLength(1)
    expect(
      problems([
        { key: 'a', title: 'a', type: 'int', default: 1 },
        { key: 'a', title: 'b', type: 'int', default: 1 },
      ]),
    ).toHaveLength(1)
    expect(problems([{ key: 'n', title: 'n', type: 'int', default: 1.5 }])).toHaveLength(1)
    expect(problems([{ key: 'n', title: 'n', type: 'int', default: 9, min: 1, max: 5 }])).toHaveLength(1)
    expect(problems([{ key: 'm', title: 'm', type: 'enum', default: 'X', options: ['A', 'B'] }])).toHaveLength(1)
    expect(problems([{ key: 'm', title: 'm', type: 'text', default: 'X' }])).toHaveLength(1)
  })

  it('不是 JSON、太长都不收', () => {
    expect(parseScript('{').ok).toBe(false)
    expect(parseScript(' '.repeat(40_000)).ok).toBe(false)
  })

  it('切到英文时原因写英文', async () => {
    await activateLocale('en')
    const check = parseScript('[]')
    expect(check).toEqual({ ok: false, problems: ['The definition must be an object'] })
    await activateLocale('zh-CN')
  })
})

describe('声明的词表', () => {
  it('顶层词能读到整份原始定义（要引用别的字段的词靠它），并按表的顺序报错', () => {
    const peek: DefinitionWord = {
      name: 'peek',
      note: '测试用',
      read: (raw, record) =>
        Array.isArray(record.outputs) && raw === record.outputs.length
          ? { value: raw, problems: [] }
          : { problems: ['peek 要等于 outputs 的个数'] },
    }
    expect(readWords([peek], { peek: 2, outputs: [{}, {}] })).toEqual({ read: { peek: 2 }, problems: [] })
    expect(readWords([peek], { peek: 1, outputs: [{}, {}] }).problems).toEqual(['peek 要等于 outputs 的个数'])
  })
})

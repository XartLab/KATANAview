// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { boundKeys, checkDefinition } from './definition'

const NAMES = ['Column', 'Text', 'Readout']
const ok = {
  title: '测试',
  components: [
    { id: 'root', component: 'Column', children: ['a', 'b'] },
    { id: 'a', component: 'Text', text: '标题' },
    {
      id: 'b',
      component: 'Readout',
      label: '最新价',
      value: { call: 'quote', args: { symbol: { path: '/symbol' }, field: 'last' } },
    },
  ],
  dataModel: { interval: 'H1' },
}

const problems = (value: unknown) => {
  const result = checkDefinition(value, NAMES)
  return result.ok ? [] : result.problems
}

describe('分析组件定义的校验', () => {
  it('合规的定义通过', () => {
    expect(checkDefinition(ok, NAMES)).toEqual({ ok: true, definition: ok })
  })

  it('目录外的组件不进渲染', () => {
    expect(
      problems({ ...ok, components: [...ok.components.slice(0, 2), { id: 'b', component: 'Image', url: 'x' }] }),
    ).toEqual(['组件 b 的类型不在目录里：Image'])
  })

  it('没有根、引用了不存在的子组件、id 重复', () => {
    expect(problems({ title: 't', components: [{ id: 'x', component: 'Text', text: '' }] })).toEqual([
      '没有根组件（id 为 root 的那个）',
    ])
    expect(problems({ ...ok, components: [ok.components[0], ok.components[1]] })).toEqual([
      '组件 root 引用了不存在的子组件：b',
    ])
    expect(problems({ ...ok, components: [...ok.components, { id: 'a', component: 'Text', text: '' }] })).toEqual([
      '组件 id 重复：a',
    ])
  })

  it('有网址的拒绝（包括协议相对的和数据模型里的），50//50 这种不算', () => {
    const withUrl = (text: string) => ({
      ...ok,
      components: [ok.components[0], { id: 'a', component: 'Text', text }, ok.components[2]],
    })
    expect(problems(withUrl('看 https://example.com'))).toEqual([
      '定义里有网址：分析组件不取外部地址，数据只走平台函数',
    ])
    expect(problems(withUrl('![x](//evil.example/?q=1)'))).toHaveLength(1)
    expect(problems({ ...ok, dataModel: { note: 'http://a' } })).toHaveLength(1)
    expect(problems(withUrl('多空 50//50'))).toEqual([])
  })

  it('分组列表、分段条的行与进度条的数要来自平台函数；筛选药丸要绑到数据模型的路径（#443）', () => {
    const check = (component: Record<string, unknown>) =>
      checkDefinition({ title: 't', components: [{ id: 'root', ...component }] })
    expect(check({ component: 'GroupedList', groupBy: 'tier', rows: [] })).toEqual({
      ok: false,
      problems: ['组件 root 的 rows 要来自平台函数（{ "call": … }），不能写死或绑到数据模型'],
    })
    expect(check({ component: 'Gauge', label: 'x', value: 0.5 }).ok).toBe(false)
    expect(
      check({ component: 'SegmentBar', rows: { call: 'query', args: { dataset: 'cn.sentiment' } }, segments: [] }).ok,
    ).toBe(true)
    expect(check({ component: 'FilterPills', label: 'x', value: ['a'] })).toEqual({
      ok: false,
      problems: ['组件 root 的 value 要绑到数据模型的路径（{ "path": "/…" }），别的组件按它筛'],
    })
    expect(check({ component: 'FilterPills', label: 'x', value: { path: '/status' } }).ok).toBe(true)
  })

  it('缺标题、不是对象、没有组件', () => {
    expect(problems(null)).toEqual(['定义要是一个对象：{ title, components, dataModel }'])
    expect(problems({ components: ok.components })).toEqual(['缺标题（title）'])
    expect(problems({ title: 't', components: [] })).toEqual(['没有组件（components）'])
    expect(problems({ ...ok, dataModel: [] })).toEqual(['dataModel 要是一个对象'])
  })
})

describe('定义绑到哪些顶层数据', () => {
  it('从 { path } 绑定里收集', () => {
    expect([...boundKeys(ok)]).toEqual(['symbol'])
    expect([
      ...boundKeys({
        title: 't',
        components: [
          { id: 'root', component: 'Text', text: { path: '/a/b' } },
          { id: 'x', component: 'Text', text: { path: 'rel' } },
        ],
      }),
    ]).toEqual(['a'])
  })
})

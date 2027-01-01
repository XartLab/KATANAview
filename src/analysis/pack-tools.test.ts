// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { packsStore, type PacksState, type PacksView } from '../connections/service/packs'
import {
  buildPackTools,
  isPackToolKey,
  localizePackStrings,
  missingToolProblem,
  packToolKey,
  packTools,
  parsePackToolKey,
} from './pack-tools'

const entry = (id: string, extra: Partial<PacksView['packs'][number]> = {}): PacksView['packs'][number] => ({
  id,
  version: '1.0.0',
  state: 'active',
  builtin: false,
  name: id,
  markets: [],
  permissions: { network: [], runner: [] },
  contributes: {},
  error: null,
  needsConfirmation: null,
  disabledAt: null,
  ...extra,
})
const ready = (
  packs: PacksView['packs'][number][],
  tools: { id: string; pack: string; data: unknown }[],
): PacksState => ({
  status: 'ready',
  view: { revision: 1, installable: true, packs, items: { tools } },
})
const good = { title: 'pack.demo.title', components: [{ id: 'root', component: 'Column', children: [] }] }

describe('扩展工具的键', () => {
  it('ext:<包>:<工具>，往返一致，别的写法不认', () => {
    const key = packToolKey('demo', 'one')
    expect(key).toBe('ext:demo:one')
    expect(parsePackToolKey(key)).toEqual({ pack: 'demo', id: 'one' })
    expect(isPackToolKey('my-tool')).toBe(false)
    expect(isPackToolKey('ext:Demo:one')).toBe(false)
  })
})

describe('buildPackTools', () => {
  it('合格的进目录（带来源），定义里 pack.<包>. 开头的字换成当前语言的文案', () => {
    const tools = buildPackTools(
      ready([entry('demo')], [{ id: 'one', pack: 'demo', data: { id: 'one', definition: good } }]),
      (id) => (id === 'pack.demo.title' ? '演示' : id),
    )
    expect(tools).toHaveLength(1)
    expect(tools[0]).toMatchObject({
      key: 'ext:demo:one',
      name: '演示',
      source: { pack: 'demo', version: '1.0.0', builtin: false },
    })
    expect(tools[0]!.definition).not.toBeNull()
  })

  it('写死数据或带外部地址的定义过不了深校验：不进目录，带原因（决策记录 0039）', () => {
    const hardcoded = {
      title: 't',
      components: [
        { id: 'root', component: 'Column', children: ['s'] },
        { id: 's', component: 'Sparkline', values: [1, 2, 3] },
      ],
    }
    const withUrl = {
      title: 't',
      components: [
        { id: 'root', component: 'Column', children: ['s'] },
        { id: 's', component: 'Table', rows: { url: 'https://example.com/x.json' } },
      ],
    }
    const tools = buildPackTools(
      ready(
        [entry('demo')],
        [
          { id: 'a', pack: 'demo', data: { id: 'a', definition: hardcoded } },
          { id: 'b', pack: 'demo', data: { id: 'b', definition: withUrl } },
          { id: 'c', pack: 'demo', data: { id: 'c' } },
        ],
      ),
    )
    expect(tools.map((tool) => tool.definition)).toEqual([null, null, null])
    for (const tool of tools) expect(tool.problems.length).toBeGreaterThan(0)
  })

  it('还没取到清单或服务不可用：没有扩展工具', () => {
    expect(buildPackTools({ status: 'loading', view: null })).toEqual([])
    expect(buildPackTools({ status: 'unavailable', view: null })).toEqual([])
  })
})

describe('localizePackStrings', () => {
  it('只换 pack.<包>. 开头的字符串，别的原样', () => {
    const out = localizePackStrings({ a: 'pack.demo.x', b: ['pack.other.x', 'plain'] }, 'demo', () => '译')
    expect(out).toEqual({ a: '译', b: ['pack.other.x', 'plain'] })
  })
})

describe('missingToolProblem：格子上写的原因', () => {
  const key = 'ext:demo:one'
  it('包不在了：扩展已卸载', () => {
    const problem = missingToolProblem(key, ready([], []))
    expect(problem?.message).toContain('扩展已卸载')
    expect(problem?.values).toMatchObject({ 0: 'demo' })
  })
  it('包装载失败、包还在但没有这个工具、服务没连上，各写各的；没取到清单先不下结论', () => {
    expect(missingToolProblem(key, ready([entry('demo', { state: 'failed', error: 'x' })], []))?.message).toContain(
      '装载失败',
    )
    expect(missingToolProblem(key, ready([entry('demo')], []))?.message).toContain('不再提供')
    expect(missingToolProblem(key, { status: 'unavailable', view: null })?.message).toContain('本机服务')
    expect(missingToolProblem(key, { status: 'loading', view: null })).toBeNull()
  })
})

it('仅运行器进度变动保留工具引用，改定义或卸载时刷新', () => {
  const get = vi.spyOn(packsStore, 'get')
  const show = (revision: number, title: string) => {
    const state = ready([entry('demo')], [{ id: 'one', pack: 'demo', data: { definition: { ...good, title } } }])
    if (state.status !== 'ready') throw Error()
    get.mockReturnValue({ ...state, view: { ...state.view, revision } })
    return packTools()
  }
  try {
    const first = show(101, '行情')
    expect(first[0]?.definition).toBeTruthy()
    expect(show(102, '行情')).toBe(first)
    expect(show(103, '成交')[0]?.name).toBe('成交')
    get.mockReturnValue(ready([], []))
    expect(packTools()).toHaveLength(0)
  } finally {
    get.mockRestore()
  }
})

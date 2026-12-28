// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { MORE_WIDTH, fitTools, foldTools, overflowEntries, separatorIds } from './toolbar-fit'
import type { MenuEntry, PanelContext, ToolSpec } from '../types'

const tool = (id: string, patch: Partial<ToolSpec> = {}): ToolSpec => ({
  id,
  label: id,
  side: 'left',
  render: () => null,
  menu: () => ({ type: 'item', label: id, onSelect: () => {} }),
  ...patch,
})
const width = (tool: ToolSpec) => (tool.id.startsWith('zero') ? 0 : 30)

describe('工具条放不下时收哪些', () => {
  it('放得下就一个不收', () => {
    expect(foldTools([tool('a'), tool('b')], width, 60).size).toBe(0)
  })

  it('按常用程度收：fold 数大的先进 ⋮，不看位置', () => {
    const tools = [
      tool('often', { fold: 1 }),
      tool('rare', { fold: 8 }),
      tool('mid', { fold: 4 }),
      tool('tail', { fold: 1 }),
    ]
    // 四个 30 宽放进 90：收一个，收最不常用的那个，虽然它不在尾巴上。
    expect([...foldTools(tools, width, 90)]).toEqual(['rare'])
    // 放进 60：再收一个，下一个不常用的是 mid。
    expect([...foldTools(tools, width, 60)]).toEqual(['rare', 'mid'])
  })

  it('同一档的靠后的先收；没写 fold 的面板仍是右组尾、右组头、左组尾……从尾巴往前收', () => {
    const tools = [tool('l1'), tool('l2'), tool('r1', { side: 'right' }), tool('r2', { side: 'right' })]
    expect([...foldTools(tools, width, 60)]).toEqual(['r2', 'r1'])
    expect([...foldTools(tools, width, 30)]).toEqual(['r2', 'r1', 'l2'])
  })

  it('keep 的（品种、联动组）不收，收光了还放不下也不收它们', () => {
    const tools = [tool('symbol', { keep: true, fold: 9 }), tool('a')]
    expect([...foldTools(tools, width, 0)]).toEqual(['a'])
  })

  it('没有内容的工具（宽度 0，还没有数据的行情块）不占位也不用收；数据来了才占宽、才可能被收', () => {
    const tools = [tool('a', { fold: 1 }), tool('zeroStats', { fold: 9 })]
    expect(foldTools(tools, width, 30).size).toBe(0)
    const withData = [tool('a', { fold: 1 }), tool('stats', { fold: 9 })]
    expect([...foldTools(withData, width, 30)]).toEqual(['stats'])
  })
})

describe('fitTools：「»」那一格只在真有东西收起时才扣', () => {
  const items = () => [{ type: 'item' as const, label: 'x', onSelect: () => {} }]
  const three = () => [
    tool('a', { menu: undefined, menuItems: items }),
    tool('b', { menu: undefined, menuItems: items }),
    tool('c', { menu: undefined, menuItems: items }),
  ]
  it('宽度刚好放得下、没有工具被收起：不多扣一格（有 menuItems 的工具不该提前折）', () => {
    expect(fitTools(three(), () => 20, 60 + MORE_WIDTH).size).toBe(0)
  })
  it('少 1 像素就放不下：收起来以后「»」那一格也要扣，所以收两个', () => {
    const folded = fitTools(three(), () => 20, 60 + MORE_WIDTH - 1)
    expect(folded.size).toBe(2)
  })
  it('收起来的工具在 ⋮ 里没有项（只读的信息块）：不扣「»」', () => {
    const tools = ['a', 'b', 'c'].map((id) => tool(id, { menu: undefined }))
    expect(fitTools(tools, () => 20, 40 + MORE_WIDTH).size).toBe(1)
    expect(fitTools(tools, () => 20, 60 + MORE_WIDTH - 1).size).toBe(1)
  })
})

describe('分隔线', () => {
  const tools = [
    tool('g', { cluster: 'symbol' }),
    tool('s', { cluster: 'symbol' }),
    tool('tf', { cluster: 'chart' }),
    tool('ct', { cluster: 'chart' }),
    tool('ind', { cluster: 'analyze' }),
  ]

  it('分组变了的那个工具前面画一道，组内不画，第一个不画', () => {
    expect([...separatorIds(tools, new Set())]).toEqual(['tf', 'ind'])
  })

  it('被收起的不参与：分组的头一个收了，分隔线跟着顶上来的那个', () => {
    expect([...separatorIds(tools, new Set(['tf']))]).toEqual(['ct', 'ind'])
    // 整个分组都收了，前后两组之间仍只有一道。
    expect([...separatorIds(tools, new Set(['tf', 'ct']))]).toEqual(['ind'])
  })

  it('没写分组的面板（磁带、自选……）不画分隔线', () => {
    expect(separatorIds([tool('a'), tool('b'), tool('c')], new Set()).size).toBe(0)
    // 只有一边写了也不画：不能凭空断定那是两组。
    expect(separatorIds([tool('a', { cluster: 'x' }), tool('b')], new Set()).size).toBe(0)
  })
})

describe('⋮ 里的项', () => {
  const ctx = {} as PanelContext
  const labelOf = (entry: MenuEntry) => (entry.type === 'separator' ? '—' : entry.label)

  it('按显示顺序排，分组变了画一条分隔线', () => {
    const entries = overflowEntries(ctx, [
      tool('a', { cluster: 'x' }),
      tool('b', { cluster: 'x' }),
      tool('c', { cluster: 'y' }),
    ])
    expect(entries.map(labelOf)).toEqual(['a', 'b', '—', 'c'])
  })

  it('只读的信息块（没有 menu）不进 ⋮：放不下就隐藏', () => {
    const info = tool('stats', { cluster: 'quote', menu: undefined })
    expect(overflowEntries(ctx, [info])).toEqual([])
    const entries = overflowEntries(ctx, [tool('a', { cluster: 'x' }), info, tool('c', { cluster: 'y' })])
    expect(entries.map(labelOf)).toEqual(['a', '—', 'c'])
  })

  it('menuItems 的几项平铺进 ⋮，不套二级菜单（#1832）', () => {
    const flat = tool('undoRedo', {
      cluster: 'y',
      menu: undefined,
      menuItems: () => [
        { type: 'item', label: '撤销', onSelect: () => {} },
        { type: 'item', label: '重做', onSelect: () => {} },
      ],
    })
    expect(overflowEntries(ctx, [tool('a', { cluster: 'x' }), flat]).map(labelOf)).toEqual(['a', '—', '撤销', '重做'])
  })
})

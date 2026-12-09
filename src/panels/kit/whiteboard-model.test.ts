// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  applyWhiteboard,
  isBoard,
  nextSlot,
  nodeElement,
  nodeLink,
  nodeOf,
  summarizeBoard,
  type Board,
} from './whiteboard-model'

const context = { by: 'script:a', at: '2026-11-15T00:00:00Z', newId: () => 'pr-1' }
const rect = (id: string, extra: object = {}) => ({
  id,
  type: 'rectangle',
  x: 1.4,
  y: 2,
  width: 10,
  height: 5,
  ...extra,
})

describe('白板模型', () => {
  it('propose 只进建议，不动正式元素；accept 才合并并带走 remove', () => {
    const start: Board = { elements: [rect('a'), rect('b')], proposals: [] }
    const proposed = applyWhiteboard(start, { op: 'propose', mermaid: 'graph TD; A-->B', remove: ['a'] }, context)
    if (!proposed.ok) throw new Error(proposed.message)
    expect(proposed.board.elements).toEqual(start.elements)
    expect(proposed.board.proposals).toHaveLength(1)
    const accepted = applyWhiteboard(
      proposed.board,
      { op: 'accept', id: 'pr-1', elements: [rect('n', { link: 'http://x' })] },
      context,
    )
    if (!accepted.ok) throw new Error(accepted.message)
    expect(accepted.board.elements.map((e) => e.id)).toEqual(['b', 'n'])
    expect(accepted.board.elements[1]).not.toHaveProperty('link')
    expect(accepted.board.proposals).toEqual([])
  })

  it('reject 删掉建议，正式元素不变', () => {
    const proposed = applyWhiteboard(undefined, { op: 'propose', elements: [rect('x')] }, context)
    if (!proposed.ok) throw new Error(proposed.message)
    const rejected = applyWhiteboard(proposed.board, { op: 'reject', id: 'pr-1' }, context)
    expect(rejected).toMatchObject({ ok: true, board: { elements: [], proposals: [] } })
  })

  it('拒收：空建议、不认的类型、删不存在的元素、带内容的建议没给转好的元素', () => {
    expect(applyWhiteboard(undefined, { op: 'propose' }, context).ok).toBe(false)
    expect(applyWhiteboard(undefined, { op: 'propose', elements: [{ id: 'i', type: 'image' }] }, context).ok).toBe(
      false,
    )
    expect(applyWhiteboard(undefined, { op: 'propose', remove: ['nope'] }, context).ok).toBe(false)
    const proposed = applyWhiteboard(undefined, { op: 'propose', mermaid: 'graph TD; A-->B' }, context)
    if (!proposed.ok) throw new Error(proposed.message)
    expect(applyWhiteboard(proposed.board, { op: 'accept', id: 'pr-1' }, context).ok).toBe(false)
  })

  it('存档校验：重复 id、图片、超大都不认', () => {
    expect(isBoard({ elements: [rect('a'), rect('a')], proposals: [] })).toBe(false)
    expect(isBoard({ elements: [{ id: 'i', type: 'image' }], proposals: [] })).toBe(false)
    expect(isBoard({ elements: [rect('a', { text: 'x'.repeat(1_100_000) })], proposals: [] })).toBe(false)
    expect(isBoard({ elements: [rect('a')], proposals: [] })).toBe(true)
  })

  it('read 的精简内容：文字并进形状，箭头带两端，建议单列', () => {
    const board: Board = {
      elements: [
        rect('a'),
        { id: 't', type: 'text', text: '入场', containerId: 'a', x: 0, y: 0 },
        { id: 'b', type: 'ellipse', x: 50, y: 0 },
        { id: 'l', type: 'arrow', startBinding: { elementId: 'a' }, endBinding: { elementId: 'b' } },
      ],
      proposals: [{ id: 'pr-1', by: 'script:a', at: 'now', mermaid: 'graph TD; A-->B' }],
    }
    const summary = summarizeBoard(board)
    expect(summary.elements.map((e) => e.id)).toEqual(['a', 'b', 'l'])
    expect(summary.elements[0]).toMatchObject({ text: '入场', x: 1 })
    expect(summary.elements[2]).toMatchObject({ from: 'a', to: 'b' })
    expect(summary.proposals[0]).toMatchObject({ id: 'pr-1', accepted: false, mermaid: 'graph TD; A-->B' })
  })

  it('数值要是有限数且在范围内：字号 1e7、坐标 NaN、过长的点列都拒收', () => {
    const base = { id: 't', type: 'text', text: 'x', x: 0, y: 0 }
    expect(applyWhiteboard(undefined, { op: 'propose', elements: [{ ...base, fontSize: 1e7 }] }, context).ok).toBe(
      false,
    )
    expect(applyWhiteboard(undefined, { op: 'propose', elements: [{ ...base, x: Number.NaN }] }, context).ok).toBe(
      false,
    )
    expect(applyWhiteboard(undefined, { op: 'propose', elements: [{ ...base, width: 1e9 }] }, context).ok).toBe(false)
    expect(applyWhiteboard(undefined, { op: 'propose', elements: [{ ...base, label: 'x' }] }, context).ok).toBe(false)
    expect(applyWhiteboard(undefined, { op: 'propose', elements: [{ ...base, fontSize: 20 }] }, context).ok).toBe(true)
    const points = Array.from({ length: 20_001 }, () => [0, 0])
    expect(isBoard({ elements: [{ id: 'f', type: 'freedraw', points }], proposals: [] })).toBe(false)
  })

  it('angle、opacity、scale 与嵌套的 label/start/end 里的数值同样检查范围', () => {
    const base = { id: 't', type: 'rectangle', x: 0, y: 0 }
    const ok = (extra: object) =>
      applyWhiteboard(undefined, { op: 'propose', elements: [{ ...base, ...extra }] }, context).ok
    expect(ok({ angle: 1, opacity: 50, scale: [1, 1] })).toBe(true)
    expect(ok({ angle: 1e9 })).toBe(false)
    expect(ok({ angle: Number.NaN })).toBe(false)
    expect(ok({ opacity: 101 })).toBe(false)
    expect(ok({ opacity: -1e3 })).toBe(false)
    expect(ok({ scale: [1e6, 1] })).toBe(false)
    expect(ok({ scale: 3 })).toBe(false)
    expect(ok({ label: { text: 'a', fontSize: 1e7 } })).toBe(false)
    expect(ok({ start: { x: Number.NaN } })).toBe(false)
    expect(ok({ end: { width: 1e9 } })).toBe(false)
    expect(ok({ start: { x: 1, y: 2 }, end: { x: 3 }, label: { text: 'a', fontSize: 20 } })).toBe(true)
  })

  it('set 里有不合规元素（如图片）整份被拒，存档不动', () => {
    const start: Board = { elements: [rect('a')], proposals: [] }
    const result = applyWhiteboard(start, { op: 'set', elements: [rect('a'), { id: 'i', type: 'image' }] }, context)
    expect(result.ok).toBe(false)
  })
})

describe('白板节点（#2402）', () => {
  const ctx = { by: 'cli:claude', at: '2026-11-27T09:00:00Z', newId: () => 'p1' }
  const card = nodeElement({ kind: 'card', definition: '{"title":"x","components":[]}', title: '估值带' }, 'n1', {
    x: 0,
    y: 0,
  })
  const conclusionSkeleton = {
    id: 'c1',
    type: 'embeddable',
    x: 10,
    y: 10,
    width: 360,
    height: 160,
    customData: {
      katana: { kind: 'conclusion', text: '跌破 12 作废', sources: ['kref:bar/okx/BTC/1h/1'], by: '伪造', at: '1999' },
      other: 'drop me',
    },
  }

  it('卡片节点能 append 进正式元素，链接与内容原样留下', () => {
    const result = applyWhiteboard(undefined, { op: 'append', elements: [card] }, ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(nodeOf(result.board.elements[0]!)).toEqual({
      kind: 'card',
      definition: '{"title":"x","components":[]}',
      title: '估值带',
    })
    expect(result.board.elements[0]!.link).toBe(nodeLink('card'))
    expect(isBoard(result.board)).toBe(true)
  })

  it('Agent 交的结论骨架可以不写链接：补上链接，谁与什么时候由建议写，别的 customData 键丢掉', () => {
    const result = applyWhiteboard(undefined, { op: 'propose', elements: [conclusionSkeleton] }, ctx)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const element = result.board.proposals[0]!.elements![0]!
    expect(element.link).toBe(nodeLink('conclusion'))
    expect(element.customData).toEqual({
      katana: {
        kind: 'conclusion',
        text: '跌破 12 作废',
        sources: ['kref:bar/okx/BTC/1h/1'],
        by: 'cli:claude',
        at: '2026-11-27T09:00:00Z',
      },
    })
  })

  it('依据不是 kref:、链接指别处、内容多出键的节点都不收', () => {
    const bad = (katana: unknown, link?: string) => ({ ...conclusionSkeleton, link, customData: { katana } })
    const base = { kind: 'conclusion', text: 'x', sources: ['kref:a'], by: 'a', at: 'b' }
    expect(
      applyWhiteboard(undefined, { op: 'propose', elements: [bad({ ...base, sources: ['https://evil'] })] }, ctx).ok,
    ).toBe(false)
    expect(applyWhiteboard(undefined, { op: 'propose', elements: [bad(base, 'https://youtube.com/x')] }, ctx).ok).toBe(
      false,
    )
    expect(applyWhiteboard(undefined, { op: 'propose', elements: [bad({ ...base, script: 'x' })] }, ctx).ok).toBe(false)
    expect(isBoard({ elements: [{ ...card, link: 'https://example.com' }], proposals: [] })).toBe(false)
  })

  it('普通元素上的链接与 customData 仍被剥掉', () => {
    const rect = {
      id: 'r',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      link: 'https://evil',
      customData: { a: 1 },
    }
    const result = applyWhiteboard(undefined, { op: 'append', elements: [rect] }, ctx)
    expect(result.ok && result.board.elements[0]).toEqual({
      id: 'r',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    })
  })

  it('新节点落在现有内容右边', () => {
    expect(nextSlot(undefined)).toEqual({ x: 0, y: 0 })
    expect(nextSlot({ elements: [card], proposals: [] })).toEqual({ x: 520, y: 0 })
  })
})

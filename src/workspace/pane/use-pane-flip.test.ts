// SPDX-License-Identifier: AGPL-3.0-only
import type { AnimationPlaybackControls } from 'motion/react'
import type * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { WorkspaceLayout } from '../model'
import type { Box } from './pane-motion'
import { usePaneFlip } from './use-pane-flip'

type RecordedAnim = {
  element: HTMLElement
  keyframes: Record<string, number[]>
  cancel: ReturnType<typeof vi.fn>
  finish: () => void
}

const anims: RecordedAnim[] = []
const refs: { current: unknown }[] = []
let refCursor = 0

vi.mock('react', async (original) => ({
  ...(await original<typeof React>()),
  useRef: (initial: unknown) => {
    const index = refCursor++
    if (!(index in refs)) refs[index] = { current: initial }
    return refs[index]
  },
  useLayoutEffect: (effect: () => void) => effect(),
  useEffect: () => {},
}))

vi.mock('motion/react', () => ({
  animate: (element: HTMLElement, keyframes: Record<string, number[]>) => {
    let resolveFinish!: () => void
    const done = new Promise<void>((resolve) => {
      resolveFinish = resolve
    })
    const cancel = vi.fn()
    anims.push({ element, keyframes, cancel, finish: resolveFinish })
    return {
      cancel,
      then: (onFulfilled?: () => void) => done.then(onFulfilled),
    } as unknown as AnimationPlaybackControls
  },
}))

const computed = new Map<HTMLElement, { transform: string; opacity: string }>()

type FakeSlot = {
  dataset: { paneId: string }
  style: { transform: string; transformOrigin: string; opacity: string }
  rect: Box
  getBoundingClientRect: () => Box
}

function makeSlot(paneId: string, rect: Box): FakeSlot {
  const slot: FakeSlot = {
    dataset: { paneId },
    style: { transform: '', transformOrigin: '', opacity: '' },
    rect,
    getBoundingClientRect: () => slot.rect,
  }
  return slot
}

function layoutWith(maximizedPaneId: string | null): WorkspaceLayout {
  return {
    tree: {
      kind: 'split',
      axis: 'row',
      ratio: 0.5,
      defaultRatio: 0.5,
      children: [
        { kind: 'pane', instanceId: 'p2' },
        { kind: 'pane', instanceId: 'p1' },
      ],
    },
    panes: [
      { id: 'p2', widgets: [], activeWidgetIndex: 0 },
      { id: 'p1', widgets: [], activeWidgetIndex: 0 },
    ],
    focusedPaneId: 'p1',
    maximizedPaneId,
  }
}

beforeEach(() => {
  anims.length = 0
  refs.length = 0
  refCursor = 0
  computed.clear()
  const styleOf = (element: HTMLElement) => computed.get(element) ?? { transform: 'none', opacity: '1' }
  vi.stubGlobal('getComputedStyle', styleOf)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('usePaneFlip 最大化与还原中途打断', () => {
  it('最大化放到一半时立刻还原：从打断瞬间的视觉位置缩回，不先跳到满屏', () => {
    const p1 = makeSlot('p1', { left: 400, top: 0, width: 400, height: 600 })
    const p2 = makeSlot('p2', { left: 0, top: 0, width: 400, height: 600 })
    const host = { querySelectorAll: () => [p2, p1] } as unknown as HTMLElement
    const root = { current: host }
    const render = (layout: WorkspaceLayout) => {
      refCursor = 0
      usePaneFlip(root, layout, 'ws-1')
    }

    // 1. 初始排稳
    render(layoutWith(null))
    expect(anims).toHaveLength(0)

    // 2. 最大化 p1：DOM 已提交为满屏 (0,0,800,600)，p2 隐藏为 0×0
    p1.rect = { left: 0, top: 0, width: 800, height: 600 }
    p2.rect = { left: 0, top: 0, width: 0, height: 0 }
    render(layoutWith('p1'))
    expect(anims).toHaveLength(1)
    expect(anims[0]!.keyframes).toEqual({ x: [400, 0], y: [0, 0], scaleX: [0.5, 1], scaleY: [1, 1] })

    // 3. 最大化放到一半（视觉在 left=200, width=600）时立刻还原：DOM 回到分屏布局
    computed.set(p1 as unknown as HTMLElement, { transform: 'matrix(0.75, 0, 0, 1, 200, 0)', opacity: '1' })
    p1.rect = { left: 400, top: 0, width: 400, height: 600 }
    p2.rect = { left: 0, top: 0, width: 400, height: 600 }
    render(layoutWith(null))

    expect(anims[0]!.cancel).toHaveBeenCalledTimes(1)
    const p1Restore = anims.slice(1).find((item) => item.element === (p1 as unknown as HTMLElement))
    // 若未取打断瞬间的视觉位置，会错误地从满屏 (x=-400, scaleX=2) 闪跳。
    expect(p1Restore?.keyframes).toEqual({ x: [-200, 0], y: [0, 0], scaleX: [1.5, 1], scaleY: [1, 1] })

    // 4. 兄弟格子 p2 刚淡入到一半（scale=0.99, opacity=0.4）时直接最大化 p2：位置、缩放与透明度连续衔接
    computed.set(p2 as unknown as HTMLElement, { transform: 'matrix(0.99, 0, 0, 0.99, 0, 0)', opacity: '0.4' })
    p1.rect = { left: 0, top: 0, width: 0, height: 0 }
    p2.rect = { left: 0, top: 0, width: 800, height: 600 }
    const countBefore = anims.length
    render(layoutWith('p2'))

    const p2Max = anims.slice(countBefore).find((item) => item.element === (p2 as unknown as HTMLElement))
    expect(p2Max?.keyframes).toEqual({ x: [2, 0], y: [3, 0], scaleX: [0.495, 1], scaleY: [0.99, 1], opacity: [0.4, 1] })
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import type { AnimationPlaybackControls } from 'motion/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { readSwitchMotion, runWorkspaceSwitch, visualBoxFromTransform } from './pane-motion'

type RecordedCall = {
  element: HTMLElement
  keyframes: Record<string, number[]>
  cancel: ReturnType<typeof vi.fn>
  finish: () => void
}

const calls: RecordedCall[] = []

vi.mock('motion/react', () => ({
  animate: (element: HTMLElement, keyframes: Record<string, number[]>) => {
    let resolveFinish!: () => void
    const done = new Promise<void>((resolve) => {
      resolveFinish = resolve
    })
    const cancel = vi.fn()
    calls.push({ element, keyframes, cancel, finish: resolveFinish })
    return {
      cancel,
      then: (onFulfilled?: () => void) => done.then(onFulfilled),
    } as unknown as AnimationPlaybackControls
  },
}))

const computed = new Map<HTMLElement, { transform: string; opacity: string }>()

function makeCanvas(): HTMLElement {
  return { style: { transform: '', opacity: '' } } as unknown as HTMLElement
}

beforeEach(() => {
  calls.length = 0
  computed.clear()
  const styleOf = (element: HTMLElement) => computed.get(element) ?? { transform: 'none', opacity: '1' }
  vi.stubGlobal('getComputedStyle', styleOf)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('visualBoxFromTransform', () => {
  it('按 top-left 原点从排好后的布局框与 matrix 还原打断瞬间的可见位置', () => {
    const settled = { left: 0, top: 0, width: 800, height: 600 }
    expect(visualBoxFromTransform(settled, 'matrix(0.75, 0, 0, 1, 200, 0)', 'top-left')).toEqual({
      left: 200,
      top: 0,
      width: 600,
      height: 600,
    })
  })

  it('按 center 原点还原兄弟格子淡入缩放时的可见位置与尺寸', () => {
    const settled = { left: 0, top: 0, width: 400, height: 600 }
    expect(visualBoxFromTransform(settled, 'matrix(0.99, 0, 0, 0.99, 0, 0)', 'center')).toEqual({
      left: 2,
      top: 3,
      width: 396,
      height: 594,
    })
  })

  it('支持 matrix3d 且 transform 为 none 时原样返回', () => {
    const settled = { left: 10, top: 20, width: 400, height: 300 }
    const matrix3d = 'matrix3d(0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1, 0, 40, 60, 0, 1)'
    expect(visualBoxFromTransform(settled, matrix3d, 'top-left')).toEqual({
      left: 50,
      top: 80,
      width: 200,
      height: 150,
    })
    expect(visualBoxFromTransform(settled, 'none', 'top-left')).toEqual(settled)
  })
})

describe('runWorkspaceSwitch', () => {
  it('连续切工作区时取消旧动画，并从当前位移与透明度接着滑而不是重跳起点', async () => {
    const canvas = makeCanvas()
    const active: { current: AnimationPlaybackControls | null } = { current: null }

    runWorkspaceSwitch(canvas, 1, active)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.keyframes).toEqual({ x: [24, 0], opacity: [0.6, 1] })

    // 第一次切屏放到一半时立刻再切：不能回到 +24px / 0.6，也不被旧收尾回调清掉样式。
    computed.set(canvas, { transform: 'matrix(1, 0, 0, 1, 11, 0)', opacity: '0.82' })
    canvas.style.transform = 'translateX(11px)'
    canvas.style.opacity = '0.82'
    runWorkspaceSwitch(canvas, 1, active)

    expect(calls[0]!.cancel).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(2)
    expect(calls[1]!.keyframes).toEqual({ x: [11, 0], opacity: [0.82, 1] })

    calls[0]!.finish()
    await Promise.resolve()
    expect(canvas.style.transform).toBe('translateX(11px)')
    expect(canvas.style.opacity).toBe('0.82')

    calls[1]!.finish()
    await Promise.resolve()
    expect(canvas.style.transform).toBe('')
    expect(canvas.style.opacity).toBe('')
    expect(active.current).toBeNull()
  })

  it('跨挂载点切换时接续上一次卸载前留下的位移与透明度', () => {
    const oldCanvas = makeCanvas()
    computed.set(oldCanvas, { transform: 'matrix(1, 0, 0, 1, -14, 0)', opacity: '0.78' })
    const carried = readSwitchMotion(oldCanvas)
    expect(carried).toEqual({ x: -14, opacity: 0.78 })

    const nextCanvas = makeCanvas()
    const active: { current: AnimationPlaybackControls | null } = { current: null }
    runWorkspaceSwitch(nextCanvas, 2, active, carried)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.keyframes).toEqual({ x: [-14, 0], opacity: [0.78, 1] })
  })

  it('已落稳后的新切屏按跨度计算起点并限制在 48 px 内', () => {
    const canvas = makeCanvas()
    const active: { current: AnimationPlaybackControls | null } = { current: null }
    runWorkspaceSwitch(canvas, -6, active)
    expect(calls[0]!.keyframes).toEqual({ x: [-48, 0], opacity: [0.6, 1] })
  })
})

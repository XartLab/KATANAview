// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { WheelMode } from '../model/types'
import { wheelAction, WheelResidue, type WheelInput } from './wheel'

const event = (patch: Partial<WheelInput>): WheelInput => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  ...patch,
})
const context = (
  patch: Partial<{ ctrlHeld: boolean; windows: boolean; now: number; residue: WheelResidue; mode: WheelMode }> = {},
) => ({
  ctrlHeld: false,
  windows: false,
  page: 800,
  now: 0,
  residue: new WheelResidue(),
  ...patch,
})

describe('滚轮与触控板（照 OpenMarket）', () => {
  it('横向为主（竖向不到 5px）是触控板横滑：平移', () => {
    expect(wheelAction(event({ deltaX: 20, deltaY: 4 }), context())).toEqual({ kind: 'pan', dx: 20 })
    expect(wheelAction(event({ deltaX: 20, deltaY: 6 }), context()).kind).toBe('zoom')
  })

  it('鼠标滚轮：往下滚缩小；Windows 上乘 3；单次封顶 10%；行模式按 16px 一行', () => {
    expect(wheelAction(event({ deltaY: 100 }), context()).kind).toBe('zoom')
    expect(wheelAction(event({ deltaY: 100 }), context())).toEqual({ kind: 'zoom', factor: Math.exp(-0.02) })
    expect(wheelAction(event({ deltaY: 100 }), context({ windows: true }))).toEqual({
      kind: 'zoom',
      factor: Math.exp(-0.06),
    })
    expect(wheelAction(event({ deltaY: -3000 }), context({ windows: true }))).toEqual({
      kind: 'zoom',
      factor: Math.exp(0.1),
    })
    expect(wheelAction(event({ deltaY: 3, deltaMode: 1 }), context())).toEqual({
      kind: 'zoom',
      factor: Math.exp(-48 * 2e-4),
    })
  })

  it('特别大的增量压成 200 + ln', () => {
    const action = wheelAction(event({ deltaY: 1000 }), context())
    expect(action).toEqual({ kind: 'zoom', factor: Math.exp(-(200 + Math.log(1000)) * 2e-4) })
  })

  it('触控板捏合（带 Ctrl 但没按 Ctrl 键）：更灵敏、不封顶；真按着 Ctrl 滚轮按普通滚轮算', () => {
    expect(wheelAction(event({ deltaY: -4, ctrlKey: true }), context())).toEqual({
      kind: 'zoom',
      factor: Math.exp(100 * 0.001),
    })
    expect(wheelAction(event({ deltaY: -4, ctrlKey: true }), context({ ctrlHeld: true }))).toEqual({
      kind: 'zoom',
      factor: Math.exp(4 * 2e-4),
    })
  })

  it('亚像素尾巴先攒着，攒够 1 才动；隔 150ms 重攒', () => {
    const residue = new WheelResidue()
    expect(wheelAction(event({ deltaX: 0.4 }), context({ residue, now: 0 }))).toEqual({ kind: 'none' })
    expect(wheelAction(event({ deltaX: 0.4 }), context({ residue, now: 10 }))).toEqual({ kind: 'none' })
    expect(wheelAction(event({ deltaX: 0.4 }), context({ residue, now: 20 }))).toEqual({
      kind: 'pan',
      dx: expect.closeTo(1.2),
    })
    expect(wheelAction(event({ deltaX: 0.6 }), context({ residue, now: 30 }))).toEqual({ kind: 'none' })
    expect(wheelAction(event({ deltaX: 0.6 }), context({ residue, now: 400 }))).toEqual({ kind: 'none' })
  })

  it('滚轮模式 scroll：鼠标滚轮平移（往下去更新的），按住 Ctrl 才缩放，捏合仍缩放', () => {
    const scroll = { mode: 'scroll' as const }
    expect(wheelAction(event({ deltaY: 100 }), context(scroll))).toEqual({ kind: 'pan', dx: 100 })
    expect(wheelAction(event({ deltaY: -100 }), context(scroll))).toEqual({ kind: 'pan', dx: -100 })
    expect(wheelAction(event({ deltaY: -100, ctrlKey: true }), context({ ...scroll, ctrlHeld: true })).kind).toBe(
      'zoom',
    )
    expect(wheelAction(event({ deltaY: -100, ctrlKey: true }), context(scroll)).kind).toBe('zoom')
    // 默认模式不变
    expect(wheelAction(event({ deltaY: 100 }), context()).kind).toBe('zoom')
  })
})

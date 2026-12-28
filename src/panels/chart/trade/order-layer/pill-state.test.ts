// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { COMMITTING_OPACITY, IDLE, pillLook, pillStep, type PillEvent, type PillState } from './pill-state'

const run = (events: PillEvent[], from: PillState = IDLE) => events.reduce(pillStep, from)
const dragTo = (price: number, confirm: boolean): PillEvent[] => [
  { type: 'dragStart', price: 100 },
  { type: 'dragMove', price: 101 },
  { type: 'dragMove', price },
  { type: 'drop', price, confirm },
]

describe('委托药丸的状态（照 TradingView 新版拖委托改价）', () => {
  it('悬停进出：空闲 ↔ 悬停', () => {
    expect(run([{ type: 'hover', on: true }])).toEqual({ kind: 'hover' })
    expect(
      run([
        { type: 'hover', on: true },
        { type: 'hover', on: false },
      ]),
    ).toEqual(IDLE)
  })

  it('拖着：记住起点，跟手报到的价', () => {
    const state = run([
      { type: 'hover', on: true },
      { type: 'dragStart', price: 100 },
      { type: 'dragMove', price: 102.5 },
    ])
    expect(state).toEqual({ kind: 'dragging', from: 100, price: 102.5 })
    expect(pillLook(state)).toMatchObject({ price: 102.5, hold: true, buttons: [] })
  })

  it('要确认：松手进待定，⟲ 与 ✓ 两颗圆钮、外框虚线、价按住不被台账顶回去', () => {
    const state = run(dragTo(103, true))
    expect(state).toEqual({ kind: 'pending', from: 100, price: 103 })
    const look = pillLook(state)
    expect(look.buttons.map((button) => button.key)).toEqual(['revert', 'confirm'])
    expect(look).toMatchObject({ price: 103, dashed: true, hold: true, opacity: 1 })
  })

  it('待定 → ✓ 提交中（半透明）→ 成了回空闲，不给撤销', () => {
    const committing = run([...dragTo(103, true), { type: 'confirm' }])
    expect(committing).toEqual({ kind: 'committing', from: 100, price: 103, undo: false })
    expect(pillLook(committing).opacity).toBe(COMMITTING_OPACITY)
    expect(pillStep(committing, { type: 'result', ok: true })).toEqual(IDLE)
  })

  it('待定 → ⟲ 放回：回空闲，不发单', () => {
    expect(run([...dragTo(103, true), { type: 'revert' }])).toEqual(IDLE)
  })

  it('不用确认：松手直接提交中，成了留 ⟲ 撤销；撤销是把价改回原来的', () => {
    const committing = run(dragTo(97, false))
    expect(committing).toEqual({ kind: 'committing', from: 100, price: 97, undo: true })
    const undoable = pillStep(committing, { type: 'result', ok: true })
    expect(undoable).toEqual({ kind: 'undoable', from: 100, price: 97 })
    expect(pillLook(undoable).buttons.map((button) => button.key)).toEqual(['revert'])
    expect(pillLook(undoable).hold).toBe(false)
    const back = pillStep(undoable, { type: 'revert' })
    expect(back).toEqual({ kind: 'committing', from: 97, price: 100, undo: false })
    expect(pillStep(undoable, { type: 'settle' })).toEqual(IDLE)
  })

  it('没成：失败，沿弹簧滑回原价，滑到了回空闲', () => {
    const failed = run([...dragTo(103, false), { type: 'result', ok: false }])
    expect(failed).toEqual({ kind: 'failed', from: 100, price: 103 })
    expect(pillLook(failed)).toMatchObject({ price: 100, glide: true, hold: false })
    expect(pillStep(failed, { type: 'settle' })).toEqual(IDLE)
  })

  it('放回原价、Esc 取消都不算改单', () => {
    expect(
      run([
        { type: 'dragStart', price: 100 },
        { type: 'drop', price: 100, confirm: true },
      ]),
    ).toEqual(IDLE)
    expect(run([{ type: 'dragStart', price: 100 }, { type: 'dragMove', price: 104 }, { type: 'dragCancel' }])).toEqual(
      IDLE,
    )
  })

  it('待定时再拖：起点还是最早的价（✓、⟲ 都对着它）', () => {
    const again = run(
      [
        { type: 'dragStart', price: 103 },
        { type: 'drop', price: 106, confirm: true },
      ],
      {
        kind: 'pending',
        from: 100,
        price: 103,
      },
    )
    expect(again).toEqual({ kind: 'pending', from: 100, price: 106 })
  })

  it('提交中不认别的操作（不发第二次）', () => {
    const committing: PillState = { kind: 'committing', from: 100, price: 103, undo: false }
    for (const event of [{ type: 'confirm' }, { type: 'revert' }, { type: 'dragStart', price: 103 }] as PillEvent[])
      expect(pillStep(committing, event)).toBe(committing)
  })
})

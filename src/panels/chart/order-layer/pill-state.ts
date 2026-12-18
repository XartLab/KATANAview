// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLineButton } from '@katanaview/chart'

// 图上一颗委托药丸的状态（照 TradingView 2026-12 版拖委托改价，用户 2026-12-18 的截图 13–15）：
// 空闲 → 悬停（露握把、⊖）→ 拖着（1:1 跟手）→ 松手：要确认的进「待定」（⟲ 放回、✓ 确认，外框虚线，下单面板跟着进改单模式），
// 不要确认的直接「提交中」（半透明）；成了回到空闲（不用确认的先留几秒 ⟲ 撤销），没成进「失败」沿弹簧滑回原价再回空闲。
// 这里只有纯的状态转移与「这个状态画成什么样」，发单、计时、画线在 TradeOverlay。

export type PillState =
  | { kind: 'idle' }
  | { kind: 'hover' }
  | { kind: 'dragging'; from: number; price: number }
  | { kind: 'pending'; from: number; price: number }
  /** undo：成了以后给不给几秒撤销（不用确认时给；撤销本身那一笔不给）。 */
  | { kind: 'committing'; from: number; price: number; undo: boolean }
  | { kind: 'failed'; from: number; price: number }
  /** 刚改成了、还能撤销（不用确认时的 ⟲）：撤销就是把价改回 from。 */
  | { kind: 'undoable'; from: number; price: number }

export type PillEvent =
  | { type: 'hover'; on: boolean }
  | { type: 'dragStart'; price: number }
  | { type: 'dragMove'; price: number }
  /** 松手：confirm 是按确认门槛要不要先确认。 */
  | { type: 'drop'; price: number; confirm: boolean }
  | { type: 'dragCancel' }
  | { type: 'confirm' }
  | { type: 'revert' }
  | { type: 'result'; ok: boolean }
  /** 失败滑回到了、撤销的时间过了、台账里这张单没了。 */
  | { type: 'settle' }

export const IDLE: PillState = { kind: 'idle' }

export function pillStep(state: PillState, event: PillEvent): PillState {
  switch (event.type) {
    case 'hover':
      if (state.kind === 'idle' && event.on) return { kind: 'hover' }
      if (state.kind === 'hover' && !event.on) return IDLE
      return state
    case 'dragStart':
      // 待定、撤销窗口里再拖：从原价重新起算（放回、确认都对着最早的那个价）
      if (state.kind === 'idle' || state.kind === 'hover' || state.kind === 'failed')
        return { kind: 'dragging', from: event.price, price: event.price }
      if (state.kind === 'pending') return { kind: 'dragging', from: state.from, price: event.price }
      if (state.kind === 'undoable') return { kind: 'dragging', from: state.price, price: event.price }
      return state
    case 'dragMove':
      return state.kind === 'dragging' ? { ...state, price: event.price } : state
    case 'drop':
      if (state.kind !== 'dragging') return state
      if (event.price === state.from) return IDLE
      return event.confirm
        ? { kind: 'pending', from: state.from, price: event.price }
        : { kind: 'committing', from: state.from, price: event.price, undo: true }
    case 'dragCancel':
      return state.kind === 'dragging' ? IDLE : state
    case 'confirm':
      return state.kind === 'pending'
        ? { kind: 'committing', from: state.from, price: state.price, undo: false }
        : state
    case 'revert':
      if (state.kind === 'pending') return IDLE
      // 撤销：把价改回去，这一笔本身不再给撤销
      if (state.kind === 'undoable') return { kind: 'committing', from: state.price, price: state.from, undo: false }
      return state
    case 'result':
      if (state.kind !== 'committing') return state
      if (!event.ok) return { kind: 'failed', from: state.from, price: state.price }
      return state.undo ? { kind: 'undoable', from: state.from, price: state.price } : IDLE
    case 'settle':
      return state.kind === 'failed' || state.kind === 'undoable' ? IDLE : state
  }
}

/** 这个状态下线要画成什么样：价（null 是跟台账）、圆钮、外框虚线、不透明度、要不要滑过去，台账更新时线的价要不要按住不动。 */
export type PillLook = {
  price: number | null
  buttons: PriceLineButton[]
  dashed: boolean
  opacity: number
  glide: boolean
  hold: boolean
}

/** 提交中（命令在途）的不透明度：看得出还没定。 */
export const COMMITTING_OPACITY = 0.55

export function pillLook(state: PillState): PillLook {
  const plain: PillLook = { price: null, buttons: [], dashed: false, opacity: 1, glide: false, hold: false }
  switch (state.kind) {
    case 'idle':
    case 'hover':
      return plain
    case 'dragging':
      return { ...plain, price: state.price, hold: true }
    case 'pending':
      return {
        ...plain,
        price: state.price,
        hold: true,
        dashed: true,
        buttons: [
          { key: 'revert', icon: 'revert' },
          { key: 'confirm', icon: 'confirm' },
        ],
      }
    case 'committing':
      return { ...plain, price: state.price, hold: true, opacity: COMMITTING_OPACITY }
    case 'failed':
      return { ...plain, price: state.from, glide: true }
    case 'undoable':
      return { ...plain, buttons: [{ key: 'revert', icon: 'revert' }] }
  }
}

/** 撤销留多久：照 Gmail 撤销发送的默认 5 秒（support.google.com/mail/answer/2819488，2026-12-18 未读到原文：待核对），多给 1 秒。 */
export const UNDO_MS = 6000

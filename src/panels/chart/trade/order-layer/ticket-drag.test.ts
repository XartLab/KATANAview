// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../../i18n/i18n'
import type { TicketDraftProps } from './order-layer-contract'
import { draftExitText, ticketDrag, ticketDraggable } from './ticket-drag'

beforeAll(() => activateLocale('zh-CN'))

const draft: NonNullable<TicketDraftProps['draft']> = {
  price: '100',
  qty: '',
  title: '限价',
  field: 'price',
  takeProfit: null,
  stopLoss: null,
}

describe('票据草稿从价格推断方向', () => {
  it('第一次拖出任一条腿都能定多空，跳数只按价差和最小变动单位算', () => {
    expect(ticketDrag(draft, 'takeProfit', 101, 0.5)).toEqual({ ok: true, body: '多 · +2 跳' })
    expect(ticketDrag(draft, 'takeProfit', 99, 0.5)).toEqual({ ok: true, body: '空 · +2 跳' })
    expect(ticketDrag(draft, 'stopLoss', 101, 0.5)).toEqual({ ok: true, body: '空 · −2 跳' })
    expect(ticketDrag(draft, 'stopLoss', 99, 0.5)).toEqual({ ok: true, body: '多 · −2 跳' })
    expect(ticketDrag(draft, 'stopLoss', 100, 0.5)).toEqual({ ok: false, body: '不能等于入场价' })
  })

  it('第二条与现有另一条必须分居入场价两侧，重拖单独一条仍可改方向', () => {
    const short = { ...draft, takeProfit: '95' }
    expect(ticketDrag(short, 'stopLoss', 98, 1)).toEqual({ ok: false, body: '要高于入场价' })
    expect(ticketDrag(short, 'stopLoss', 101, 1).ok).toBe(true)
    expect(ticketDrag(short, 'takeProfit', 105, 1).ok).toBe(true)
    expect(ticketDrag({ ...short, stopLoss: '101' }, 'takeProfit', 102, 1)).toEqual({ ok: false, body: '要低于入场价' })
    expect(ticketDrag({ ...draft, stopLoss: '90' }, 'takeProfit', 91, 1).ok).toBe(false)
    expect(ticketDrag({ ...draft, stopLoss: '100' }, 'takeProfit', 105, 1).ok).toBe(false)
  })

  it('移动入场价不能碰到或越过任何已有的腿', () => {
    const long = { ...draft, takeProfit: '110', stopLoss: '95' }
    expect(ticketDrag(long, 'price', 96, 1).ok).toBe(true)
    expect(ticketDrag(long, 'price', 94, 1).ok).toBe(false)
    expect(ticketDrag(long, 'price', 110, 1).ok).toBe(false)
    expect(ticketDrag({ ...draft, takeProfit: '95' }, 'stopPrice', 94, 1).ok).toBe(false)
    expect(ticketDrag({ ...draft, stopLoss: '105' }, 'price', 106, 1).ok).toBe(false)
  })

  it('没有可用的最小价位只显示，不给拖动入口', () => {
    for (const step of [0, -1, NaN, Infinity]) {
      expect(ticketDraggable(step)).toBe(false)
      expect(ticketDrag(draft, 'stopLoss', 101, step).ok).toBe(false)
    }
    expect(ticketDraggable(0.01)).toBe(true)
  })
})

it('图上按委托数量计算双边扣费后的估算，并在拖动时显示跳数和百分比', () => {
  const order = { ...draft, qty: '2', paper: { currency: 'USDT', lotSize: 1, fees: { open: 0.001, close: 0.001 } } }
  expect(draftExitText(order, 'takeProfit', 110, 0.5, true)).toContain('19.58 USDT')
  expect(draftExitText(order, 'stopLoss', 95, 0.5, true)).toContain('10.39 USDT')
  expect(draftExitText(order, 'takeProfit', 110, 0.5, true)).toContain('20 跳')
  expect(draftExitText(order, 'takeProfit', 110, 0.5, true)).toContain('%')
  expect(draftExitText({ ...order, stopLoss: '95' }, 'takeProfit', 91, 0.5, false)).toContain('⚠')
})

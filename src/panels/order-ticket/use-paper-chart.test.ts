// SPDX-License-Identifier: AGPL-3.0-only
import { activateLocale } from '../../i18n/i18n'
import { beforeAll, expect, it } from 'vite-plus/test'
import { exitConflict, onCloseMarket, readPaperFields } from './use-paper-chart'

beforeAll(() => activateLocale('zh-CN'))

const labels = {
  sizingModes: { cost: '成本', quantity: '数量', risk: '风险' },
  exitUnits: { price: '价格', change: '涨跌幅', pnl: '盈亏额', roe: '收益率' },
}

// 模拟原组件局部字段。0.8.0 Switch 渲染为 role="switch" 且 data-slot="switch"。
function ticket(amount: string, unit: string, exits: boolean | null, market = false, tp = '价格', sl = '价格') {
  const controls = new Map<string, unknown>([
    ['input[data-slot="ticket-amount"]', { value: amount, getAttribute: () => unit }],
    ['input[data-slot="ticket-price"]', market ? null : { value: '100' }],
    ['[data-slot="order-ticket"] button[role="switch"]', exits === null ? null : { getAttribute: () => String(exits) }],
    ['input[data-slot="ticket-take-profit"]', { value: '108' }],
    ['input[data-slot="ticket-stop-loss"]', { value: '95' }],
    ['[data-slot="ticket-tp-unit"]', { textContent: tp }],
    ['[data-slot="ticket-sl-unit"]', { textContent: sl }],
  ])
  return { querySelector: (selector: string) => controls.get(selector) ?? null } as HTMLElement
}

it('只有平仓页的市价单算「行情断开也能提交」：开仓页、限价平仓都不算', () => {
  expect(onCloseMarket(ticket('0.01', '数量', null, true))).toBe(true)
  expect(onCloseMarket(ticket('0.01', '数量', null, false))).toBe(false)
  expect(onCloseMarket(ticket('0.01', '数量', false, true))).toBe(false)
})

it('限价、数量与两条价格保护腿按票据原值投影', () => {
  expect(readPaperFields(ticket('0.01', '数量', true), labels)).toMatchObject({
    market: false,
    qty: '0.01',
    takeProfit: '108',
    stopLoss: '95',
  })
})

it('不把成本或风险当数量，不把涨跌幅、收益率、盈亏额当价格，另一腿仍可用', () => {
  expect(readPaperFields(ticket('300', '成本', true, true, '涨跌幅'), labels)).toMatchObject({
    market: true,
    qty: '',
    takeProfit: null,
    stopLoss: '95',
  })
  expect(readPaperFields(ticket('500', '风险', true, false, '收益率', '盈亏额'), labels)).toMatchObject({
    qty: '',
    takeProfit: null,
    stopLoss: null,
  })
})

it('收起保护时忽略动画中的旧值，平仓和隐藏的票据不投影', () => {
  expect(readPaperFields(ticket('1', '数量', false), labels)).toMatchObject({
    exits: false,
    takeProfit: null,
    stopLoss: null,
  })
  expect(readPaperFields(ticket('1', '数量', null), labels)).toBeNull()
  const hidden = ticket('1', '数量', true)
  hidden.hidden = true
  expect(readPaperFields(hidden, labels)).toBeNull()
})

it('开仓草稿允许拖动到任意正价，越界时不能提交，分居两侧时恢复', () => {
  expect(exitConflict('100', '90', '95')).toBeTruthy()
  expect(exitConflict('100', '110', '105')).toBeTruthy()
  expect(exitConflict('100', '100', null)).toBeTruthy()
  expect(exitConflict('100', '90', '105')).toBeNull()
  expect(exitConflict('100', '110', '95')).toBeNull()
})

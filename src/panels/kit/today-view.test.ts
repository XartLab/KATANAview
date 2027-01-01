// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from 'vite-plus/test'
import { openJournal } from './today-view'

it('打开交易日志时翻到要看的那一页，放不下就不动别的面板', () => {
  const panelAction = vi.fn(() => ({ ok: true as const }))
  openJournal({ showPanel: () => ({ ok: true, id: 'j' }), panelAction }, 'executions')
  expect(panelAction).toHaveBeenCalledWith('j', { type: 'set', key: 'page', value: 'executions' })
  openJournal({ showPanel: () => ({ ok: false, message: '满了' }), panelAction }, 'trips')
  expect(panelAction).toHaveBeenCalledTimes(1)
})

it('打开交易日志带定位目标时按账户、品种和成交焦点写入筛选并清掉旧条件', () => {
  const panelAction = vi.fn(() => ({ ok: true as const }))
  openJournal({ showPanel: () => ({ ok: true, id: 'j' }), panelAction }, 'trips', {
    account: 'acc-1',
    instrument: 'BTCUSDT.BINANCE',
    focus: 'fill:t-9',
  })
  expect(panelAction.mock.calls).toEqual([
    ['j', { type: 'set', key: 'page', value: 'trips' }],
    ['j', { type: 'set', key: 'account', value: 'acc-1' }],
    ['j', { type: 'set', key: 'source', value: '' }],
    ['j', { type: 'set', key: 'period', value: 'all' }],
    ['j', { type: 'set', key: 'from', value: '' }],
    ['j', { type: 'set', key: 'to', value: '' }],
    ['j', { type: 'set', key: 'instrument', value: 'BTCUSDT.BINANCE' }],
    ['j', { type: 'set', key: 'playbook', value: '' }],
    ['j', { type: 'set', key: 'fills', value: 'all' }],
    ['j', { type: 'set', key: 'trip', value: '' }],
    ['j', { type: 'set', key: 'focus', value: 'fill:t-9' }],
  ])
})

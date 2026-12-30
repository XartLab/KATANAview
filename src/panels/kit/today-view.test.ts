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

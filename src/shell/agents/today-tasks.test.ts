// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { buildHandover } from './handover-model'
import { todayTasks } from './today-tasks'
import type { MonitorEvent } from '../../connections/service/monitor'

beforeAll(() => activateLocale('zh-CN'))
const link = (at: number, code: string): MonitorEvent => ({
  id: String(at),
  at,
  code,
  needsAction: code === 'link.down',
  resolvedAt: null,
  tier: 'notice',
  subject: 'engine',
  detail: '',
})
function tasks(events: MonitorEvent[]) {
  const handover = buildHandover({
    pending: { state: 'ok', value: [{ id: 'p', summary: 'confirm' }] },
    instances: { state: 'ok', value: [] },
    accounts: [],
    inbox: { state: 'ok', value: { entries: [], unreadCount: 0 } },
    today: true,
  })
  return todayTasks(
    { handover, events, instances: [] },
    true,
    [
      { id: 'a', auto: true, bucket: 'error', name: 'A', text: 'offline', tone: 'danger', detail: '' },
      { id: 'b', auto: false, bucket: 'off', name: 'B', text: 'off', tone: 'off', detail: '' },
    ],
    [],
    new Map(),
    [],
    [],
  )
}
it('顶栏故障排在待确认前，恢复只留一条记录，手动关闭不计故障', () => {
  const rows = tasks([link(2, 'link.up'), link(1, 'link.down')])
  expect(rows.map((r) => r.target)).toEqual(['connections', 'pending', 'inbox'])
  expect(rows[0].connection).toBe('a')
  expect(rows[2].recovered).toBe(true)
})
it('恢复后再次断开，按事件时间重新列为待处理', () => {
  const rows = tasks([link(1, 'link.down'), link(3, 'link.down'), link(2, 'link.up')])
  expect(rows.map((r) => r.target)).toEqual(['connections', 'connections', 'pending'])
  expect(rows[1].recovered).toBe(false)
})
it('对账和策略超限在待确认之前，去对应的处理面板', () => {
  const handover = buildHandover({
    today: true,
    checks: [{ id: 'a', text: 'A', detail: 'mismatch' }],
    pending: { state: 'ok', value: [{ id: 'p', summary: 'confirm' }] },
    inbox: { state: 'ok', value: { entries: [], unreadCount: 0 } },
    accounts: [],
    instances: { state: 'ok', value: [] },
  })
  const rows = todayTasks(
    {
      handover,
      events: [],
      instances: [
        {
          id: 'trend',
          catalogId: 'trend',
          account: 'A',
          symbols: ['SIM1'],
          sync: { state: 'synced' },
          state: 'running',
          position: null,
          health: null,
          budget: { riskPaused: true, drawdownStop: '10', drawdown: '11', drawdownUsed: 1.1 },
        },
      ],
    },
    true,
    [],
    [],
    new Map(),
    [],
    [],
  )
  expect(rows.map((r) => r.target)).toEqual(['accounts', 'runCenter', 'pending'])
  expect(rows[1].detail).toContain('SIM1')
})

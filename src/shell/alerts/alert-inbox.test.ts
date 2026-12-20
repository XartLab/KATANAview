// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import type { AlertTrigger } from '@katanaview/alerts'
import { describe, expect, it } from 'vite-plus/test'
import type { InboxInput } from '../../connections/agent/inbox'
import { alertInbox, publishAlerts } from './alert-inbox'

const trigger: AlertTrigger = {
  id: 't1',
  alert: 'a1',
  symbol: 'okx:BTC-USDT',
  condition: 'above',
  price: 100,
  upper: null,
  window: null,
  at: 5,
  last: 101,
}

describe('价格告警进收件箱', () => {
  it('一次触发一条：key 是触发记录的 id，时间是触发的时刻，正文带成交价与备注', () => {
    const input = alertInbox(trigger, '看突破')
    expect(input).toMatchObject({ source: 'alerts', key: 't1', ts: 5, origin: { kind: 'manual' } })
    expect(input.body).toContain('101')
    expect(input.body).toContain('看突破')
    expect(input.body.startsWith(`# ${input.title}`)).toBe(true)
  })

  it('每条触发各发一条，备注按告警 id 找', () => {
    const sent: InboxInput[] = []
    const controller = { store: { state: { prefs: { alerts: { alerts: [{ id: 'a1', note: 'N' }] } } } } } as never
    publishAlerts(controller, [trigger, { ...trigger, id: 't2', alert: 'gone' }], async (input) => {
      sent.push(input)
      return true
    })
    expect(sent.map((input) => input.key)).toEqual(['t1', 't2'])
    expect(sent[0]!.body).toContain('N')
  })
})

// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertTrigger } from '@katanaview/alerts'
import { afterEach, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { alertMirror, initialAlertMirror } from '../../connections/service/alerts-mirror'
import { alertNotices } from './alert-notify'

beforeAll(() => activateLocale('zh-CN'))

const item = (id: string, count?: number): AlertTrigger => ({
  id,
  alert: id,
  symbol: 'X.SIM',
  condition: 'above',
  price: 70,
  upper: null,
  window: null,
  at: 0,
  last: 100,
  watch: {
    label: `RSI ${id}`,
    interval: 'M5',
    timing: 'close',
    bar: 0,
    value: 71,
    bound: 70,
    ...(count ? { missed: { count, from: 0, to: 0, partial: false } } : {}),
  },
})

describe('触发时说什么', () => {
  it('一条一句：标题是看的哪条线、什么条件，正文写哪个周期、收盘后还是实时', () => {
    expect(alertNotices([item('14')]).map(({ title }) => title)).toEqual(['X RSI 14 上穿 70'])
    expect(alertNotices([item('14')])[0]!.text).toContain('5m 收盘后')
  })

  it('没看着时错过的几条合成一句，写清几条；只有一条时写发生过几次', () => {
    const [now, missed, ...rest] = alertNotices([item('1', 3), item('2'), item('3', 1)])
    expect(rest).toEqual([])
    expect(now!.item.id).toBe('2')
    expect(missed!.title).toContain('2 条提醒')
    expect(missed!.text).toContain('RSI 1')
    expect(missed!.text).toContain('RSI 3')
    expect(alertNotices([item('1', 3)])[0]!.text).toContain('3 次')
  })
})

describe('备注占位符渲染（CAP-05）', () => {
  afterEach(() => {
    alertMirror.store.setState(() => initialAlertMirror())
  })

  it('页内与系统通知文案展开提醒备注中的 {{ticker}}/{{interval}}/{{plot_0}}/{{open}} 占位符', () => {
    alertMirror.store.setState((prev) => ({
      ...prev,
      book: {
        ...prev.book,
        alerts: [
          {
            id: '14',
            symbol: 'BTCUSDT.OKX',
            condition: 'above',
            price: 70,
            upper: null,
            window: null,
            repeat: 'every',
            expiresAt: null,
            note: '{{ticker}} {{interval}} RSI={{plot_0}} O={{open}}',
            status: 'active',
            createdAt: 0,
            armedAt: 0,
            triggeredAt: null,
          },
        ],
      },
    }))
    const trig: AlertTrigger = {
      ...item('14'),
      symbol: 'BTCUSDT.OKX',
      watch: {
        ...item('14').watch!,
        ohlcv: { open: 98.5, high: 101, low: 98, close: 100, volume: 12 },
      },
    }
    expect(alertNotices([trig])[0]!.text).toContain('BTCUSDT M5 RSI=71 O=98.5')
  })

  it('JSON Webhook 模板、纯空白备注与错过汇总不把原始载荷拼进页内与系统通知', () => {
    alertMirror.store.setState((prev) => ({
      ...prev,
      book: {
        ...prev.book,
        alerts: [
          {
            id: '15',
            symbol: 'BTCUSDT.OKX',
            condition: 'above',
            price: 70,
            upper: null,
            window: null,
            repeat: 'every',
            expiresAt: null,
            note: '{"action":"buy","ticker":"{{ticker}}"}',
            status: 'active',
            createdAt: 0,
            armedAt: 0,
            triggeredAt: null,
          },
        ],
      },
    }))
    const text = alertNotices([item('15')])[0]!.text
    expect(text).not.toContain('{"action"')
    const missedTextOut = alertNotices([item('15', 2)])[0]!.text
    expect(missedTextOut).not.toContain('{"action"')
  })
})

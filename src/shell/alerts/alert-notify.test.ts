// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertTrigger } from '@katanaview/alerts'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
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

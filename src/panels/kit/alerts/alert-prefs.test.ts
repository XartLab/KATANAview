// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_ALERT_PREFS, decodeAlertPrefs } from './alert-prefs'

describe('提醒的显示与通知设置', () => {
  it('没存过是默认：自动收起、不发系统通知、线跟主题色、只画生效的；颜色只认 #rrggbb', () => {
    expect(decodeAlertPrefs(null)).toEqual(DEFAULT_ALERT_PREFS)
    expect(decodeAlertPrefs({ autoHide: false, desktop: true, lineColor: '#AABBCC', onlyActive: false })).toEqual({
      ...DEFAULT_ALERT_PREFS,
      autoHide: false,
      desktop: true,
      lineColor: '#aabbcc',
      onlyActive: false,
    })
    expect(decodeAlertPrefs({ lineColor: 'red', desktop: 'yes' })).toEqual(DEFAULT_ALERT_PREFS)
  })

  it('提示的时长、条数夹进范围并取整，位置只认四个角', () => {
    expect(decodeAlertPrefs({ toastSeconds: 1, toastMax: 20, toastPosition: 'top-left' })).toMatchObject({
      toastSeconds: 3,
      toastMax: 10,
      toastPosition: 'top-left',
    })
    expect(decodeAlertPrefs({ toastSeconds: 7.4, toastMax: 0, toastPosition: 'middle' })).toMatchObject({
      toastSeconds: 7,
      toastMax: 1,
      toastPosition: 'bottom-right',
    })
    expect(decodeAlertPrefs({ toastSeconds: '5', toastMax: Number.NaN })).toMatchObject({
      toastSeconds: 10,
      toastMax: 4,
    })
  })
})

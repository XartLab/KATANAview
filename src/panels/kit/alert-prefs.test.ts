// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_ALERT_PREFS, decodeAlertPrefs } from './alert-prefs'

describe('告警的显示与通知设置', () => {
  it('没存过是默认：自动收起、不发系统通知、线跟主题色、只画生效的；颜色只认 #rrggbb', () => {
    expect(decodeAlertPrefs(null)).toEqual(DEFAULT_ALERT_PREFS)
    expect(decodeAlertPrefs({ autoHide: false, desktop: true, lineColor: '#AABBCC', onlyActive: false })).toEqual({
      autoHide: false,
      desktop: true,
      lineColor: '#aabbcc',
      onlyActive: false,
    })
    expect(decodeAlertPrefs({ lineColor: 'red', desktop: 'yes' })).toEqual(DEFAULT_ALERT_PREFS)
  })
})
